# Fase 3 — Ujian dan sesi

**Prasyarat:** Fase 0–2. **Dibuka oleh ini:** fase 4. Baca dulu `README.md` (konvensi) dan `apps/server/src/db/schema.ts` (tabel `exams`, `exam_items`, `exam_sessions`, `session_participants` sudah ada — kemungkinan **tidak perlu migrasi**).

## Tujuan
Guru menyusun paket ujian (soal tetap atau acak dari bank), operator/guru menjadwalkan sesi dengan peserta dan token berotasi, sesi buka/tutup otomatis. Plus fungsi murni pengacakan seeded yang dipakai fase 4.

## Fungsi murni baru di `packages/shared` (TDD dulu)
- `src/random.ts`: `hashSeed(str) → uint32` (xmur3/FNV), `mulberry32(seed) → () => number`, `shuffle(arr, rng)` (Fisher–Yates, **tidak mutasi** input), `seededRng(seedString)`.
- `src/selection.ts`:
  - `selectQuestions(rules, pool, seed)` untuk `selection_json = {"mode":"random_from_banks","rules":[{bank_id,count,tags?,types?}]}` → daftar `questionId` deterministik. Aturan: filter `pool` per `bank_id` (+`tags` irisan ≥1, +`types`), acak seeded, ambil `count`; jika kandidat < `count` → ambil semuanya **dan** kembalikan peringatan (jangan crash); satu soal tidak boleh terpilih dua kali lintas aturan. Soal satu stimulus **harus bersebelahan** (kelompokkan per `stimulusId` sebelum acak urutan, urutan internal grup tetap).
  - `buildItemOrder(items, {shuffleQuestions}, seed)`; `buildOptionOrder(question, {shuffleOptions}, seed)` — untuk `mcq/mcq_multi` acak opsi; `true_false` acak urutan pernyataan; `matching` acak kolom kanan; tipe lain tanpa opsi. Seed turunan per soal: `hashSeed(attemptSeed + ":" + questionId)` supaya menambah soal tidak mengubah urutan soal lain.
- `src/token.ts`: `generateToken()` (6 karakter `TOKEN_ALPHABET`, sudah ada), `isTokenValid({token, previousToken, rotatedAt, now, graceMs=120_000}, input)` — cocok dengan token aktif; atau token lama **jika** `now - rotatedAt <= graceMs`; perbandingan case-insensitive & trim; constant-time compare.
- `src/clock.ts`: `interface Clock { now(): number }`, `systemClock`, `fakeClock(start)` dengan `advance(ms)` — dipakai server & test.

**Tes wajib:** seed sama → urutan identik (soal & opsi); seed beda → (hampir pasti) beda; input tidak termutasi; distribusi shuffle kasar merata (mis. 10k kali, tiap posisi ±5%); grup stimulus bersebelahan; kandidat kurang dari `count`; token valid / salah / kedaluwarsa / dalam masa tenggang 2 menit / tepat di batas.

## Server
Modul baru `apps/server/src/modules/exam/` dan `modules/session/`; mount di `app.ts` dengan **guard ter-scope** (lihat README no. 3).

### Ujian — `/api/exams` (admin, teacher)
- `GET /exams` (guru: miliknya; admin: semua), `POST`, `GET /:id`, `PATCH /:id`, `DELETE /:id` (soft: set `status='archived'`), `POST /:id/duplicate` (salin exam + `exam_items`, status `draft`, nama "… (salinan)").
- Body zod: `name, subjectId?, durationMinutes>0, shuffleQuestions, shuffleOptions, showScoreAfter, allowReview, minMinutesBeforeSubmit>=0, passingScore (default 75), instructionsMd, selection (fixed | random_from_banks), items:[{questionId,position,points}]` (untuk fixed; `points` default = `questions.default_points`).
- Validasi: semua `questionId`/`bank_id` ada & boleh diakses pemilik; `random_from_banks` harus bisa memenuhi ≥1 soal.
- **Kunci perubahan:** ujian `status='ready'` yang sudah punya `attempts` (join `exam_sessions`→`session_participants`→`attempts`) → `PATCH` yang mengubah `items`, `selection`, atau durasi ditolak `409 UJIAN_TERKUNCI` dengan pesan menyarankan "Duplikat ujian". Mengubah `name/instructions` boleh. Tes: sebelum attempt boleh, sesudah ditolak.
- `GET /exams/:id/preview`: mengembalikan paket **seperti yang dilihat siswa** (tanpa kunci/`scoring_json`/rubrik) untuk seed acak sekali pakai, **tidak menulis attempt**. Gunakan builder paket yang sama dengan fase 4 — buat `lib/package.ts` sekarang (`buildStudentItems(exam, seed)`) dan fase 4 memakainya. Test kebocoran kunci: serialisasi respons tidak boleh mengandung `correct`, `answers`, `pairs`, `accepted`, `rubric_md`, `max_points`, `numeric_tolerance`, `scoring`.
- Status `draft → ready → archived`; `ready` butuh ≥1 soal (fixed) / aturan valid.

### Sesi — `/api/sessions` (admin, teacher; proctor GET-only)
- `POST`: `{examId, roomId?, name, startsAt, endsAt, tokenRotationMinutes (default 15), requireToken (default true), participants:{classIds:[], excludeUserIds:[], includeUserIds:[]}}`. Ujian harus `ready`; `endsAt > startsAt`; peserta = siswa aktif non-terhapus di kelas terpilih − pengecualian + tambahan; buat baris `session_participants(not_started)`. Token awal = `generateToken()`, `token_rotated_at = now`.
- `GET /sessions?status=&roomId=`, `GET /sessions/:id`, `PATCH` (hanya saat `scheduled`), `DELETE` (hanya `scheduled` dan tanpa attempt), `GET /sessions/:id/participants`.
- `POST /sessions/:id/open | /close | /rotate-token` (admin, teacher, **proctor**). `rotate-token` memindahkan token aktif ke `previous_token`, buat baru, `token_rotated_at=now`. Semua aksi → `audit_log`.
- **Rotasi otomatis & buka/tutup otomatis:** `SessionScheduler` (kelas, menerima `Clock`) dengan `tick()` yang idempoten: `scheduled`→`open` saat `now >= startsAt`; `open`→`closed` saat `now >= endsAt + gracePeriod` (grace default 2 menit; attempt yang masih jalan ditangani sweeper fase 4); rotasi token saat `now - rotatedAt >= rotationMinutes` (hanya sesi `open` dan `requireToken`). Jalankan `setInterval(tick, 5000)` dari `index.ts`; **jangan** logika waktu di dalam handler HTTP. Test dengan `fakeClock`: loncat waktu → status & token benar; `tick` dua kali berturut-turut tidak mengubah apa pun; server mati lalu hidup (jam lompat jauh) tetap konsisten.
- **Validasi token** dipakai fase 4: ekspor `validateSessionToken(db, clock, sessionId, input)`.
- **Aturan sesi siswa:** login siswa berakhir saat semua sesi ujiannya tertutup + 1 jam (spesifikasi §9). Implementasi: saat membuat `login_sessions` siswa, `expiresAt = max(now+12h dibatasi, …)`; praktis — saat sesi ditutup, scheduler menyetel `expires_at = closedAt + 1h` untuk login siswa peserta sesi itu. Tes dengan `fakeClock`.
- Opsional (spesifikasi §6): `plain_initial_password` dihapus setelah sesi pertama ditutup jika pengaturan `clearInitialPasswordsAfterFirstSession` aktif (default mati; tambah ke zod `settingsRoutes`).
- `GET /student/sessions` dibiarkan ke fase 4.

## UI (`apps/web`)
- **Ujian** (guru): daftar, editor (metadata; tab "Soal": mode tetap → pilih dari bank dengan filter + urutkan naik/turun + bobot; mode acak → baris aturan bank/jumlah/tag/tipe dengan hitungan kandidat langsung), tombol "Pratinjau sebagai siswa" (render dengan `Md`, tanpa menyimpan), "Tandai siap", dialog saat terkunci menawarkan "Duplikat ujian".
- **Sesi** (admin/guru): daftar per status; formulir jadwal (pilih ujian, ruang, waktu — timezone pengaturan sekolah, peserta per kelas + kecualikan individu); detail sesi menampilkan token & tombol buka/tutup/rotasi.
- Nav: tambahkan "Ujian" dan "Sesi". Empty state dengan langkah berikutnya. Uji 360×640.

## Tugas tambahan fase ini (lintas-fase / carry-over)
- **i18n minimal (pemilik):** buat `packages/shared/src/i18n/` — `t(key, params?)`, kamus `id` (default), tipe kunci, satu tes (kunci hilang → mengembalikan kunci, interpolasi `{nama}`). Semua string UI **baru** memakainya; fase 8 menambah `en` dan mengekstrak string fase 1–2.
- **C2:** `uniqueGuard` untuk `crud()` kelas/ruang/mapel → 409 `DUPLIKAT` (tes).
- **C4:** arsipkan soal (kolom `archived_at`, filter, UI, dikecualikan dari pemilihan acak; migrasi).
- **C6:** pengurutan manual soal di bank (kolom urut + UI naik/turun), upload media dari dalam opsi (tombol per opsi di editor), halaman pengelolaan media (daftar, ukuran, dipakai di soal mana, hapus bila tak dipakai).
- Lihat tabel carry-over di `README.md`.

## Kriteria penerimaan
- Seed sama → urutan identik (test); token valid/kedaluwarsa/masa tenggang teruji; sesi buka/tutup otomatis sesuai jam (test jam palsu); kunci ujian setelah attempt teruji; tes kebocoran kunci pada preview; semua route baru ada di matriks `authz.test.ts`.
- E2E (port 8203): guru membuat ujian dari bank → siap → admin menjadwalkan sesi untuk 1 kelas → sesi tampil dengan token 6 karakter; screenshot UI diperiksa.
- `bun run check` hijau (exit 0), `docs/PROGRESS.md` + ADR (a.l. seed turunan per soal, penanganan kandidat kurang, grup stimulus) diperbarui.

## Jebakan
- Zona waktu: simpan epoch ms UTC; konversi hanya di UI memakai `settings.timezone`.
- Jangan acak dengan `Math.random` di mana pun dalam jalur pengacakan siswa.
- `exam_items.points` bisa beda dari `questions.default_points`; scoring fase 6 memakai `exam_items.points` (atau `default_points` untuk mode acak).
