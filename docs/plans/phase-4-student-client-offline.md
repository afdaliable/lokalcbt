# Fase 4 — Client ujian siswa offline-first (INTI PRODUK)

**Prasyarat:** Fase 3 (sesi, token, `lib/package.ts`, `Clock`, PRNG). **Prinsip tertinggi:** tidak ada jawaban siswa yang boleh hilang; server = sumber kebenaran untuk kunci, nilai, batas waktu. Tulis juga `docs/SYNC-PROTOCOL.md` dari bagian protokol di bawah (kerangkanya sudah ada).

Pecah kerja jadi 4 sub-tahap, masing-masing dengan commit & test sendiri: **4a** server attempt API + BatchWriter + sweeper; **4b** SPA siswa (login → ujian); **4c** offline (SW, Dexie, outbox, timer); **4d** E2E + angka kinerja.

## 4a — Server (`apps/server/src/modules/attempt/`, `lib/batch-writer.ts`)

### Endpoint siswa
- `GET /api/student/sessions` — sesi `open` milik siswa (join `session_participants`), dengan `name, examName, duration, itemCount, status peserta`.
- `POST /api/student/sessions/:id/start` `{token, deviceId}` → `{attemptId}`:
  1. peserta ada & tidak `blocked`; sesi `open`; token valid via `validateSessionToken` (jika `requireToken`);
  2. **login ganda:** jika `login_sessions` aktif milik siswa dengan `device_id` lain masih hidup dan pengaturan `blockMultiDevice` (default **aktif**) → `409 PERANGKAT_LAIN` "Akun sedang dipakai di perangkat lain, minta pengawas untuk reset login". Perangkat yang sama (deviceId sama) boleh melanjutkan. Simpan `device_id` di `login_sessions` saat login (`/auth/login` sudah menerima `deviceId`) dan perbarui `session_participants.last_ip/device_label/login_count`;
  3. buat `attempt` bila belum ada (`participant_id UNIQUE` → idempoten): `seed` acak kuat (`crypto`), `item_order_json` & `option_order_json` dari fungsi murni fase 3, `started_at=now`, `deadline_at = now + (duration + extra_minutes)·60_000` **tetapi tidak melebihi `session.endsAt + grace`** (putuskan & catat di ADR; default: dibatasi `endsAt`), status peserta `in_progress`;
  4. jika attempt sudah ada & belum submit → kembalikan yang sama (lanjut ujian). Jika sudah submit → `409 SUDAH_SELESAI`.
- `GET /api/attempts/:id/package` — bentuk di bawah. **Hanya pemilik attempt** (siswa lain → 403; admin/guru boleh untuk debug? tidak — tolak, pengawas pakai endpoint monitor).
- `POST /api/attempts/:id/answers`, `/heartbeat`, `/events`, `/submit` — spesifikasi di bawah.
- `GET /api/student/results` — placeholder daftar kosong sampai fase 6.

### Paket soal (§8.1)
```json
{ "attemptId": "...", "serverNow": 1733200000000, "deadlineAt": 1733205400000,
  "exam": { "name": "...", "instructionsMd": "...", "allowReview": true, "minMinutesBeforeSubmit": 0 },
  "items": [ { "questionId": "...", "number": 1, "type": "mcq", "stemMd": "...",
               "stimulusId": null, "options": [ /* sudah diacak */ ], "points": 1 } ],
  "stimuli": [ ... ], "media": [ { "id": "...", "url": "/media/<sha256>", "size": 12345 } ],
  "answers": [ { "questionId": "...", "value": ..., "flagged": false, "seq": 12 } ],
  "packageHash": "sha256..." }
```
- **Tidak ada `answer_key_json`, `scoring_json`, rubrik, `numeric_tolerance` dalam respons.** Wajib test: serialisasi respons lalu cari semua string kunci di data soal (`correct`, `pairs`, `accepted`, `rubric_md`, nilai kunci sebenarnya) → tidak ketemu. Perluas ke E2E (skenario 5).
- `options` mengikuti `option_order_json`; urutan `items` mengikuti `item_order_json`; `number` = posisi 1-based. `media` = semua `media:<id>` yang dirujuk soal/opsi/stimulus (unik). `answers` = jawaban tersimpan (untuk melanjutkan). `packageHash` = sha256 isi `items+stimuli+exam` (client membandingkan saat melanjutkan agar tahu paket berubah).
- Cache memori per ujian untuk bagian yang sama antar siswa (isi soal); hanya urutan yang dihitung per siswa.

### Sinkron jawaban (§8.2) — `POST /api/attempts/:id/answers`
Body: `{ "deviceId": "...", "items": [ { "questionId", "value", "flagged", "seq", "clientTs" } ] }`
Respons: `{ "ackSeq": { "<questionId>": 13 }, "serverNow": ..., "deadlineAt": ..., "status": "in_progress" }`
- **Aturan server (idempoten, last-writer-wins berbasis `seq`):** upsert hanya jika `seq` masuk **>** `client_seq` tersimpan; jika ≤, abaikan tetapi **tetap** sertakan seq tersimpan di `ackSeq` (supaya client bisa menghapus outbox).
- Tolak `409` bila attempt sudah submit **dan** `clientTs > deadlineAt + 60_000` (masa tenggang 60 detik). Di dalam masa tenggang, terima.
- `value` divalidasi per tipe soal (zod dibuat dari tipe) — nilai tak valid → 400 untuk item itu tanpa menggagalkan item lain (balas daftar `rejected`).
- **BatchWriter (§5.1):** semua tulisan jawaban masuk antrean memori, di-flush dalam **satu transaksi** setiap **250 ms atau 500 item** (mana dulu). Handler `await` promise flush yang memuat item itu; **`ack` hanya dikirim setelah flush sukses** (ack = sudah di disk). Heartbeat/log perilaku boleh flush tiap 2 detik. Flush gagal → reject semua promise di batch (client mencoba ulang; jangan telan error). Satu-satunya jalur tulis `answers`. Test: ack tidak terkirim sebelum commit (suntik writer palsu yang gagal), batas 500 item, batas 250 ms (fake timer), urutan seq acak/duplikat/terlambat.

### Heartbeat (§8.3) — `POST /api/attempts/:id/heartbeat`
Tiap 15 detik (boleh digabung ke request answers). Respons: `serverNow`, `deadlineAt` (berubah jika pengawas tambah waktu), `status` (`in_progress | blocked | force_submitted | submitted`), `message?` dari pengawas. Memperbarui `session_participants.last_seen_at` (lewat jalur flush tidak kritis). Client: `force_submitted` → kirim sisa outbox lalu layar selesai; `blocked` → layar terkunci "Hubungi pengawas" (jawaban tetap tersimpan lokal).

### Submit (§8.5) — `POST /api/attempts/:id/submit`
`{ reason: "student"|"timeout"|..., finalSeqs: { questionId: seq } }`. Server menandai submit **hanya setelah semua `finalSeqs` tersimpan** (`client_seq >= seq`); jika ada yang kurang → `202 { missing: [...] }` dan client mengirim ulang jawaban itu lalu submit lagi. **Idempoten** (submit kedua = respons sukses yang sama). Menulis `submitted_at`, `submit_reason`, status peserta `submitted`, `grading_status='pending'` (fase 6 mengisi nilai; **sediakan satu titik panggil** `onAttemptSubmitted(attemptId)` yang kosong dulu). Tolak submit sebelum `min_minutes_before_submit` (untuk reason `student` saja).

### Sweeper (§8.4)
Tiap 30 detik (`Clock`): attempt `in_progress` dengan `now > deadlineAt + 120_000` → submit otomatis `server_close` dengan jawaban terakhir. Juga menutup attempt saat sesi `closed`. Test dengan `fakeClock`.

### Event anti-curang — `POST /api/attempts/:id/events`
Menyimpan `attempt_events` (`blur, focus, fullscreen_exit, copy, paste, contextmenu, offline, online, reload, resume`) — batch, flush tidak kritis. (Tampilan di pengawas = fase 5.)

## 4b — SPA siswa (`apps/exam`, base `/ujian/`, **bundle awal < 200 KB gzip tanpa KaTeX**)
Tidak memakai TanStack Router/Query bila memberatkan bundle — boleh router mini sendiri; ukur dengan `vite build` (laporan gzip). React 18 tetap. Font sistem. UI Indonesia lewat `t()` (lihat README i18n).
1. **Login** (username+password, UI besar, ramah HP; `deviceId` acak disimpan di `localStorage`, dikirim di login & start).
2. **Dashboard:** daftar sesi `open`. 3. **Konfirmasi:** nama, kelas, mapel, durasi, jumlah soal, instruksi → input **token**.
4. **Unduh paket** + semua media dengan progres; ujian baru bisa mulai setelah lengkap (paket di Dexie, media di Cache Storage).
5. **Layar ujian:** header (nama, sisa waktu, indikator koneksi hijau/kuning/merah, tombol daftar soal), stimulus (kiri di ≥1024px, bisa dilipat di HP), soal & jawaban untuk **6 tipe** (mcq radio, mcq_multi checkbox, true_false per pernyataan, matching, short_answer, essay), navigasi sebelumnya/berikutnya + **panah keyboard**, tandai ragu-ragu, grid nomor (abu belum, biru dijawab, kuning ragu), ukuran huruf A-/A+.
6. **Selesai:** ringkasan (dijawab/belum/ragu) → konfirmasi → submit; tombol nonaktif sebelum `minMinutesBeforeSubmit`.
7. **Halaman selesai:** "Jawaban kamu sudah tersimpan" + nilai bila `show_score_after` dan semua soal otomatis (fase 6); bila submit masih di outbox: "Menunggu koneksi untuk mengirim — jangan tutup halaman ini" dan terus mencoba.
8. **Melanjutkan:** refresh/ganti perangkat/browser ditutup → login ulang membawa ke attempt yang sama; gabungkan IndexedDB lokal + server dengan `seq` tertinggi per soal. Perangkat kedua saat pertama masih aktif → ditolak (4a).
9. Anti-curang sisi client (spesifikasi §9): kirim `blur/visibilitychange/fullscreen_exit/copy/paste/contextmenu`; minta fullscreen saat mulai (jika didukung) + peringatan saat keluar; matikan pilih-teks & klik kanan di area soal; **watermark samar nama+username** di latar soal. Tidak ada klaim "mencegah 100%" di UI.
10. Aksesibilitas: label form, fokus keyboard, `aria-live` untuk sisa waktu (tiap 5 menit dan menit terakhir). KaTeX dimuat **lazy hanya jika paket berisi `$`**.

## 4c — Offline-first (`apps/exam/src/offline/`)
- **Dexie** tabel: `packages`, `answers` (per attempt+question: value, flagged, seq), `outbox`, `meta` (`localSeq` per attempt, `clockSamples`, `deviceId`). Counter `seq` monoton per attempt **disimpan di IndexedDB** (bukan memori).
- Setiap perubahan jawaban: `seq = ++localSeq` → tulis ke `answers` lokal **dan** `outbox` dalam **satu transaksi Dexie**, baru UI menandai tersimpan.
- **Pengirim outbox:** gabungkan per `questionId` (hanya seq tertinggi), kirim batch tiap **2 detik** bila ada perubahan, **segera saat `online`**, dan saat `visibilitychange→hidden` (`fetch` dengan `keepalive:true`). Hapus item **hanya** bila `seq <= ackSeq[questionId]` (**dilarang** hapus sebelum ack). Retry exponential backoff 1,2,4 s maks 15 s + jitter; **tidak pernah membuang item**. Status koneksi: hijau (outbox kosong & server terjangkau), kuning (ada antrean), merah (offline).
- **Timer (§8.4):** `clockOffset = serverNow − Date.now()` dari tiap respons; pakai **median 5 sampel terakhir**. Sisa = `deadlineAt − (Date.now() + clockOffset)`. Offline tetap jalan dengan offset terakhir. Lindungi dari perubahan jam perangkat: bandingkan `performance.now()` sejak sampel terakhir; bila jam sistem melompat >30 detik, pakai hitungan berbasis `performance.now()`. Pada 0 → **auto-submit lokal**: `POST submit {reason:"timeout"}` masuk outbox. Fungsi timer **murni** di modul sendiri agar bisa di-unit-test (`bun test` di `apps/exam/test`; tambahkan ke skrip `test` root).
- **Service Worker** (`vite-plugin-pwa`/Workbox, scope `/ujian/`): precache aset SPA, cache-first untuk `/media/*`; **tidak** meng-cache `/api/*`. Paket soal & jawaban dihapus dari perangkat **setelah submit dikonfirmasi server**.
- Perhatikan: reload halaman saat offline harus tetap menampilkan ujian dari SW + IndexedDB.

## 4d — Tes wajib (§8.6) dan angka
**Unit:** penggabungan outbox, aturan seq (server), masa tenggang 60 s, offset timer (median), lompatan jam, backoff, BatchWriter (lihat 4a), kebocoran kunci.
**E2E Playwright (`e2e/phase4.spec.ts`, port 8204+):**
1. Siswa jawab 10 soal → `context.setOffline(true)` → jawab 10 lagi → **reload saat offline** → ujian tetap tampil dengan 20 jawaban → `setOffline(false)` → dalam **10 detik** server punya 20 jawaban.
2. Waktu habis saat offline → auto-submit lokal → online → server menandai submit dengan semua jawaban. (Gunakan durasi pendek / `deadlineAt` dekat via sesi uji.)
3. Pengawas tambah 10 menit (endpoint fase 5 belum ada → pada fase ini ubah `extra_minutes`/`deadline_at` langsung lewat DB/helper uji atau sediakan endpoint minimal; selesaikan UI-nya di fase 5) → timer siswa bertambah ≤20 detik.
4. Dua tab/perangkat untuk akun sama → perangkat kedua ditolak.
5. **Kunci jawaban tidak muncul di respons jaringan mana pun** selama ujian (rekam semua response, cari string kunci).
**Angka:** bundle awal <200 KB gzip (laporan build); Lighthouse performance ≥90 profil mobile untuk halaman ujian (`bunx lighthouse`/`playwright` + chrome yang ada; jika tak bisa dijalankan offline, catat metode & hasil di PROGRESS).

## Carry-over untuk fase ini
- **C1 (bug keamanan):** ganti pembacaan `X-Forwarded-For` (limiter login & `login_sessions.ip` & `session_participants.last_ip`) dengan alamat socket (`server.requestIP`); tes header palsu tidak mengelabui limiter.
- **C5:** layar wajib ganti password untuk siswa bila `must_change_password` + pengaturan `forcePasswordChange` aktif.

## Kriteria penerimaan
Semua 5 skenario E2E lulus; bundle <200 KB; Lighthouse ≥90; `docs/SYNC-PROTOCOL.md` ditulis; verifikasi "selisih = 0" (jawaban dikirim client vs tersimpan DB) dengan satu skrip/test (fondasi DoD §15); semua route baru di matriks authz (siswa hanya attempt miliknya); `bun run check` hijau.

## Jebakan
- `setOffline` Playwright memengaruhi fetch dari halaman **dan** SW; pastikan skenario 1 benar-benar memakai antrean, bukan koneksi lama.
- `keepalive` fetch dibatasi ~64 KB body — kirim batch kecil saat hidden.
- Jangan sinkron lewat `localStorage` (sync, terbatas); IndexedDB saja.
- Jangan pernah mempercayai `clientTs` untuk batas waktu kecuali aturan masa tenggang; waktu server yang menentukan.
- Tes beban nyata dilakukan di fase 8; di sini pastikan jalur `POST answers` tidak melakukan query berlebihan per item (prepared statements, satu transaksi per batch).
