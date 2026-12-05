# Protokol Sinkronisasi Offline LokalCBT

Dokumen ini mendefinisikan kontrak sinkronisasi antara SPA siswa (`/ujian/`) dan server Hono (`apps/server`) untuk menjamin nol kehilangan jawaban (zero answer loss) meskipun jaringan sekolah terputus selama ujian.

## 1. Prinsip Inti
1. **Server adalah sumber kebenaran** untuk kunci jawaban, skor, dan batas waktu (`deadlineAt`). Kunci jawaban (`answer_key_json`), `scoring_json`, rubrik, toleransi numerik, dan daftar jawaban benar tidak pernah dikirim ke browser siswa.
2. **Tulis lokal dulu, kirim asinkron.** Setiap perubahan jawaban atau tanda ragu-ragu disimpan di IndexedDB (`Dexie`: tabel `answers`, `outbox`, `meta`) dalam satu transaksi readwrite sebelum dikirim ke server.
3. **Outbox tidak pernah dihapus sebelum `ack` server.** Item outbox dengan `seq` hanya dihapus ketika server mengembalikan `ackSeq[questionId] >= seq` setelah transaksi SQLite berhasil di-commit.
4. **Last-writer-wins berbasis `client_seq` monoton.** Urutan per attempt dijaga naik terus (`localSeq` di IndexedDB); server mengabaikan update dengan `client_seq <= answers.client_seq` saat ini.

## 2. Pengunduhan Paket Soal (`GET /api/attempts/:id/package`)
- Setelah `POST /api/student/sessions/:id/start` memvalidasi token, status sesi, status peserta, dan blokir multi-perangkat, klien mengunduh paket soal dari `GET /api/attempts/:id/package`.
- Paket berisi: `attemptId`, `serverNow`, `startedAt`, `deadlineAt`, `student`, `exam`, `items` (proyeksi aman tanpa kunci), `stimuli`, `media`, `answers` (jawaban yang sudah tersimpan di server bila resume), dan `packageHash`.
- Klien mengunduh seluruh file di `media` ke Cache Storage (`lcbt-media-v1`) sebelum membuka layar soal agar gambar/audio tetap tampil saat offline.
- Saat resume (refresh/ganti perangkat), klien menggabungkan `pkg.answers` dengan `answers` lokal di IndexedDB dengan memilih `seq` tertinggi per `questionId`.

## 3. Outbox & BatchWriter (`POST /api/attempts/:id/answers`)
### Sisi Klien (`apps/exam/src/offline/sync.ts`)
- Setiap jawaban baru: inkremen `localSeq` + tulis `answers` + tambah ke `outbox` dalam satu transaksi Dexie.
- Pengiriman outbox:
  - Dibatched setiap **2 detik** saat online, dengan *coalescing* per `questionId` (hanya mengirim `seq` tertinggi).
  - Flush segera saat event `online`.
  - Flush saat `visibilitychange -> hidden` menggunakan `fetch(..., { keepalive: true })` (dibatasi < 56 KB).
  - Saat gagal/offline: retry dengan *exponential backoff* **1 dtk, 2 dtk, 4 dtk, 8 dtk, maks 15 dtk** dengan jitter ±20%.
- Indikator status koneksi:
  - **Hijau (`synced`)**: online dan outbox kosong.
  - **Kuning (`pending`)**: online dengan item outbox atau submit tertunda.
  - **Merah (`offline`)**: perangkat offline atau permintaan terakhir gagal; jawaban aman di penyimpanan lokal.

### Sisi Server (`apps/server/src/lib/batch-writer.ts`)
- Jawaban tidak pernah ditulis satu per satu ke SQLite per request. Semua masuk ke `BatchWriter` di memori.
- Flush terjadi setiap **250 ms** atau ketika antrean mencapai **500 item** (mana lebih dulu), dalam **satu transaksi SQLite** (`BEGIN IMMEDIATE ... COMMIT`).
- Upsert SQLite:
  ```sql
  ON CONFLICT(attempt_id, question_id) DO UPDATE SET
    value_json = excluded.value_json,
    flagged = excluded.flagged,
    client_seq = excluded.client_seq,
    client_ts = excluded.client_ts,
    server_ts = excluded.server_ts
  WHERE excluded.client_seq > answers.client_seq
  ```
- Promise `enqueueAnswers()` baru di-resolve (dan respons HTTP `200 { ackSeq, serverNow, deadlineAt, status }` dikirim) **setelah transaksi SQLite di-commit**. Jika transaksi gagal, semua promise ditolak dan klien tidak menerima `ack`.
- `ackSeq[questionId]` mengembalikan nilai `client_seq` tertinggi yang tersimpan di DB (termasuk saat request duplikat atau `seq` usang).
- Pembaruan non-kritis (`last_seen_at` peserta, `attempt_events`) di-flush terpisah setiap ~5 detik.

## 4. Timer & Deteksi Loncatan Jam (`apps/exam/src/offline/timer.ts`)
- Setiap respons server (`/package`, `/answers`, `/heartbeat`) menyertakan `serverNow` dan `deadlineAt`.
- Klien menghitung offset `serverNow - Date.now()` dan menyimpan **5 sampel terakhir**; `clockOffset` menggunakan **median** untuk meredam outlier latensi jaringan.
- Estimasi waktu server saat ini: `Date.now() + clockOffset`.
- Jika jam perangkat melompat > **30 detik** dibanding delta `performance.now()` sejak sampel terakhir, klien beralih ke jam monoton `lastSample.serverNow + (performance.now() - lastSample.perfNow)`.
- Heartbeat `POST /api/attempts/:id/heartbeat` berjalan setiap **15 detik** untuk menyinkronkan `deadlineAt` terbaru (misalnya perpanjangan waktu dari pengawas) dan status attempt (`in_progress`, `blocked`, `force_submitted`, `submitted`).

## 5. Pengumpulan Idempoten & Masa Tenggang (`POST /api/attempts/:id/submit`)
- Klien mengirim `{ reason: "student" | "timeout", finalSeqs: Record<questionId, seq> }`.
- Server menjalankan `flushAnswersNow()` terlebih dahulu, lalu memverifikasi setiap entri `finalSeqs` terhadap `answers` di SQLite.
- Jika ada soal yang belum mencapai `client_seq >= finalSeqs[qId]`, server membalas **`202 Accepted`** dengan `{ status: "pending", missing: [...] }`. Klien mengantrekan ulang jawaban yang hilang dan mencoba submit kembali.
- Jika semua `finalSeqs` sudah tersimpan, server menandai `attempts.submitted_at`, `submit_reason`, dan `session_participants.status = "submitted"`, lalu memanggil hook `onAttemptSubmitted(attemptId)`. Permintaan submit ulang bersifat **idempoten** (`200 OK`).
- **Masa tenggang pasca-submit (60 detik):** `POST /api/attempts/:id/answers` tetap menerima batch jawaban yang sempat tertunda sampai 60 detik setelah `submitted_at` (setelahnya dibalas `409`).
- **Auto-submit offline:** Saat timer mencapai `00:00` ketika offline, klien mengunci layar, menyimpan `pendingSubmit` di IndexedDB, dan menampilkan pesan "Menunggu koneksi untuk mengirim". Begitu online, `SyncEngine` menguras outbox lalu mengirim submit otomatis.
- **Pembersihan data lokal:** Setelah server mengonfirmasi submit (`200`), klien menghapus paket soal, jawaban, outbox, dan metadata attempt dari IndexedDB.

## 6. Sweeper Server (`apps/server/src/modules/attempt/sweeper.ts`)
- Berjalan setiap **30 detik** di server produksi.
- Menutup otomatis attempt yang belum disubmit apabila `now > deadlineAt + 120_000` (grace 120 detik) atau sesi ujian sudah berstatus `closed`, dengan `submitReason = "server_close"`.

## 7. Service Worker (`/ujian/sw.js`)
- Dibangkitkan saat build Vite (`apps/exam/vite.config.ts`) dengan daftar precache aset inti `/ujian/` (mengecualikan chunk/font KaTeX agar precache ringan).
- **Navigasi & aset `/ujian/*`**: *cache-first* dengan fallback ke `/ujian/index.html` sehingga reload saat offline tetap memuat SPA ujian.
- **`/media/*`**: *cache-first* (`lcbt-media-v1`) untuk gambar/audio soal.
- **`/api/*`**: *network-only* — tidak pernah di-cache oleh Service Worker.
