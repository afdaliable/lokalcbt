# PROMPT.md — LokalCBT: Aplikasi Ujian CBT Offline-First untuk Sekolah
 
> Dokumen ini adalah instruksi lengkap untuk agent Claude Code. Baca seluruhnya sebelum menulis kode.
> Kerjakan fase demi fase sesuai urutan di Bagian 13. Jangan melompati fase. Jangan berhenti untuk bertanya selama ada nilai default di dokumen ini; catat setiap asumsi di `docs/DECISIONS.md`.
 
---
 
## 0. Cara Agent Bekerja (WAJIB)
 
1. **Baca dulu, baru kode.** Baca seluruh dokumen ini. Lalu buat `CLAUDE.md` di root repo berisi ringkasan Bagian 0, 3, 4, 5, dan 14 (aturan kerja, stack, struktur repo, perintah penting, larangan).
2. **Satu fase = satu rangkaian commit.** Setiap fase selesai jika SEMUA kriteria penerimaan (acceptance criteria) di fase itu lulus. Jalankan `bun run check` (lint + typecheck + test) sebelum commit penutup fase.
3. **Catat progres** di `docs/PROGRESS.md`: fase, status, yang selesai, yang ditunda, dan alasannya. Perbarui setiap akhir fase.
4. **Catat keputusan** di `docs/DECISIONS.md` (format ADR singkat: konteks → keputusan → konsekuensi) setiap kali kamu memilih sesuatu yang tidak ditentukan dokumen ini.
5. **Jangan mengubah keputusan inti** di Bagian 3 (stack) dan Bagian 6 (model data) tanpa menulis ADR yang menjelaskan alasannya.
6. **Test dulu untuk logika kritis**: penilaian (scoring), sinkronisasi jawaban, timer, pengacakan soal, token ujian. Ini wajib punya unit test sebelum dianggap selesai.
7. **Bahasa**: UI dalam Bahasa Indonesia (default) dengan dukungan i18n bahasa Inggris. Kode, nama variabel, komentar, dan commit message dalam bahasa Inggris.
8. **Jika buntu** lebih dari 3 percobaan pada satu masalah: tulis catatan di `docs/PROGRESS.md` bagian "Blocked", pilih solusi paling sederhana yang memenuhi kriteria, lanjutkan.
9. Commit message format: Conventional Commits (`feat:`, `fix:`, `test:`, `chore:`, `docs:`).
 
---
 
## 1. Ringkasan Produk
 
**LokalCBT** (nama kerja, bisa diganti lewat satu konstanta `APP_NAME`) adalah aplikasi Computer Based Test (CBT) open-source untuk sekolah Indonesia (SD/SMP/SMA/SMK/madrasah) dan lembaga kursus/bimbel, yang:
 
- **Berjalan 100% di jaringan lokal (LAN/Wi-Fi sekolah) tanpa internet.**
- **Dipasang sebagai satu file eksekusi** di laptop, PC, mini PC, atau STB Armbian (linux-arm64). Tanpa XAMPP, tanpa instal database terpisah.
- **Siswa cukup membuka browser** (PC lab, Chromebook, HP Android) ke alamat server. Tidak perlu instal aplikasi.
- **Offline-first di sisi siswa**: jika Wi-Fi putus di tengah ujian, siswa tetap bisa mengerjakan; jawaban tersimpan di perangkat dan tersinkron otomatis saat koneksi kembali. Tidak ada jawaban hilang.
- **Ringan**: satu server kelas mini PC (4 GB RAM) harus melayani **≥ 500 peserta bersamaan**.
 
### 1.1 Masalah yang diselesaikan
 
| Masalah di lapangan | Jawaban LokalCBT |
|---|---|
| Aplikasi CBT lama berbasis PHP/XAMPP sulit dipasang dan dirawat operator | Satu binary, wizard setup pertama, backup otomatis |
| Server/Wi-Fi tersendat → siswa "logout", jawaban hilang, ujian diulang | Jawaban disimpan lokal dulu (IndexedDB), sinkron idempoten, timer tetap jalan |
| Guru menulis soal di Excel/Word, input ulang manual | Import Excel (MVP) dan Word (pasca-MVP) dengan template |
| UI kuno, tidak nyaman di HP | UI modern, responsif, ringan untuk Android murah |
| Tidak ada analisis butir soal | Analisis tingkat kesukaran, daya beda, pengecoh, reliabilitas KR-20 |
 
### 1.2 Pengguna (Peran)
 
| Peran | Tugas utama |
|---|---|
| **Admin / Operator** | Setup server, data master (siswa, kelas, ruang, mapel, guru), jadwal sesi, backup, pengaturan |
| **Guru** | Membuat bank soal, menyusun paket ujian, mengoreksi uraian, melihat hasil & analisis |
| **Pengawas (Proktor)** | Memantau ruang secara realtime, merilis token, reset login, tambah waktu, paksa selesai, berita acara |
| **Siswa (Peserta)** | Login, masukkan token, mengerjakan ujian, menyelesaikan |
 
### 1.3 Di luar cakupan MVP (jangan dikerjakan sebelum Fase 9)
 
- Sinkronisasi cloud / multi-sekolah / SaaS.
- Aplikasi Android native "exam browser".
- Import dari Word (.docx).
- Proctoring kamera/AI.
- Pembayaran/lisensi.
 
---
 
## 2. Prinsip Desain (urut prioritas)
 
1. **Tidak ada jawaban siswa yang boleh hilang.** Setiap keputusan teknis diuji terhadap prinsip ini.
2. **Server adalah sumber kebenaran untuk kunci jawaban, nilai, dan batas waktu.** Kunci jawaban tidak pernah dikirim ke browser siswa.
3. **Operator non-teknis harus bisa memasang dan menjalankan ujian tanpa membaca dokumentasi panjang.**
4. **Ringan di perangkat siswa paling lemah** (Android 8, Chrome 80+, RAM 2 GB).
5. **Sederhana dulu.** Tidak ada microservice, tidak ada Redis, tidak ada message broker. Satu proses, satu file SQLite.
 
---
 
## 3. Stack Teknologi (keputusan inti)
 
| Lapisan | Pilihan | Alasan |
|---|---|---|
| Runtime server | **Bun** (versi stabil terbaru) | `bun build --compile` menghasilkan satu binary lintas OS; `bun:sqlite` bawaan tanpa native addon |
| HTTP framework | **Hono** | Ringan, cepat, typed, cocok dengan Bun |
| Database | **SQLite** via `bun:sqlite`, mode **WAL**, `synchronous=NORMAL`, `busy_timeout=5000` | Zero-config, satu file, cukup untuk 500+ penulis jika tulisan di-batch |
| ORM / migrasi | **Drizzle ORM** + drizzle-kit (driver bun-sqlite) | Type-safe, migrasi SQL eksplisit |
| Validasi | **Zod** (schema dibagi antara server dan client lewat paket `shared`) | Satu sumber kebenaran tipe |
| Frontend | **React 18 + Vite + TypeScript**, **TanStack Router**, **TanStack Query** | Ekosistem luas, mudah dirawat |
| Styling | **Tailwind CSS** + komponen buatan sendiri (boleh salin pola shadcn/ui) | Bundle kecil |
| Offline siswa | **Service Worker** (vite-plugin-pwa / Workbox) + **Dexie** (IndexedDB) | Cache paket soal dan antrean jawaban |
| Realtime pengawas | **Server-Sent Events (SSE)** | Lebih sederhana dari WebSocket, cukup satu arah |
| Matematika | **KaTeX** (render `$...$` dan `$$...$$`) | Soal matematika/fisika |
| Excel | **SheetJS (xlsx)** untuk import/export | Format utama guru dan operator |
| Hash password | `Bun.password` (argon2id) | Bawaan |
| Test unit | `bun test` | Bawaan |
| Test E2E | **Playwright** | Termasuk simulasi offline (`context.setOffline`) |
| Load test | **k6** (skrip di `tools/loadtest/`) | Uji 500 peserta |
| Lint/format | **Biome** | Satu alat, cepat |
 
**Monorepo** dengan Bun workspaces. Frontend dibangun menjadi file statis lalu **disematkan ke dalam binary server** (embed via import aset Bun atau folder `public` yang ikut di-compile). Hasil akhir: satu file `lokalcbt` / `lokalcbt.exe`.
 
**Target build rilis:** `windows-x64`, `linux-x64`, `linux-arm64` (STB Armbian, Raspberry Pi 4/5), `darwin-arm64` (Mac Apple Silicon), `darwin-x64` (Mac Intel), plus image Docker.
 
**Bentuk file rilis (diunggah otomatis ke GitHub Releases, lihat Fase 7):**
 
| Platform | File | Isi |
|---|---|---|
| Windows | `LokalCBT-Setup-x.y.z.exe` | Installer (Inno Setup): shortcut desktop + Start Menu, data di `%ProgramData%\LokalCBT`, uninstaller |
| Windows | `lokalcbt-windows-x64.zip` | Versi portable (exe + README), bisa jalan dari flashdisk |
| macOS | `LokalCBT-x.y.z-arm64.dmg`, `LokalCBT-x.y.z-x64.dmg` | `.app` bundle yang menjalankan server lalu membuka browser; data di `~/Library/Application Support/LokalCBT` |
| Linux | `lokalcbt-linux-x64.tar.gz`, `lokalcbt-linux-arm64.tar.gz` | Binary + skrip `install.sh` (pasang service systemd agar server menyala otomatis saat boot) |
| Docker | `ghcr.io/<owner>/lokalcbt:x.y.z` | Image multi-arch (amd64, arm64) |
| Semua | `SHA256SUMS.txt` | Checksum untuk verifikasi |
 
**Code signing (opsional, rahasia lewat GitHub Secrets):** jika secret `WINDOWS_CERT_*` ada, tanda tangani exe; jika `APPLE_*` (Developer ID + notarization) ada, sign & notarize dmg. Jika tidak ada, build tetap jalan tanpa tanda tangan, dan README menjelaskan peringatan SmartScreen (Windows: "More info → Run anyway") serta Gatekeeper (macOS: klik kanan → Open).
 
---
 
## 4. Struktur Repo
 
```
lokalcbt/
├── CLAUDE.md
├── README.md                  # Bahasa Indonesia, untuk operator sekolah
├── LICENSE                    # AGPL-3.0 (lihat 4.1)
├── package.json               # bun workspaces + skrip root
├── biome.json
├── apps/
│   ├── server/
│   │   ├── src/
│   │   │   ├── index.ts              # entry: start HTTP, migrasi, buka browser setup
│   │   │   ├── config.ts             # env + file config + default
│   │   │   ├── db/
│   │   │   │   ├── schema.ts         # Drizzle schema (Bagian 6)
│   │   │   │   ├── migrations/
│   │   │   │   └── client.ts         # PRAGMA WAL dll.
│   │   │   ├── auth/                 # sesi, password, guard per peran
│   │   │   ├── modules/
│   │   │   │   ├── master/           # siswa, kelas, ruang, mapel, guru
│   │   │   │   ├── bank/             # bank soal, soal, media
│   │   │   │   ├── exam/             # paket ujian, aturan pengambilan soal
│   │   │   │   ├── session/          # jadwal, token, peserta sesi
│   │   │   │   ├── attempt/          # paket soal siswa, sinkron jawaban, submit
│   │   │   │   ├── proctor/          # SSE, aksi pengawas
│   │   │   │   ├── grading/          # scoring otomatis + koreksi manual
│   │   │   │   ├── report/           # hasil, analisis butir, export
│   │   │   │   └── system/           # backup, restore, info LAN, health
│   │   │   ├── lib/                  # rng seeded, time, xlsx, sse hub, batch writer
│   │   │   └── static.ts             # sajikan SPA terembed
│   │   └── test/
│   ├── web/                          # SPA admin/guru/pengawas
│   └── exam/                         # SPA siswa (dipisah agar bundle kecil)
├── packages/
│   └── shared/                       # zod schema, tipe, konstanta, fungsi scoring murni
├── tools/
│   ├── loadtest/                     # skrip k6
│   ├── seed/                         # data contoh: 1 sekolah, 6 kelas, 300 siswa, 3 bank soal
│   └── build/                        # skrip compile multi-target
├── templates/
│   ├── import-siswa.xlsx
│   └── import-soal.xlsx
└── docs/
    ├── PROGRESS.md
    ├── DECISIONS.md
    ├── ARCHITECTURE.md
    ├── SYNC-PROTOCOL.md
    ├── PANDUAN-OPERATOR.md
    ├── PANDUAN-GURU.md
    └── PANDUAN-PENGAWAS.md
```
 
**Catatan penting:** fungsi scoring, pengacakan seeded, dan normalisasi jawaban isian ditulis sebagai **fungsi murni di `packages/shared`** agar bisa diuji tanpa server.
 
### 4.1 Lisensi
 
Default **AGPL-3.0** (agar pihak lain yang menjual versi hosted wajib membuka kodenya). Simpan alasan di `docs/DECISIONS.md` ADR-001. Pemilik repo bisa menggantinya ke MIT nanti.
 
### 4.2 Perintah root (wajib ada)
 
```
bun install
bun run dev          # server + web + exam dengan hot reload
bun run check        # biome + tsc --noEmit + bun test
bun run test:e2e     # playwright
bun run seed         # isi data contoh
bun run build        # build SPA + compile binary untuk OS saat ini
bun run build:all    # windows-x64, linux-x64, linux-arm64, darwin-arm64, darwin-x64
bun run package      # buat installer/arsip sesuai OS (exe installer, dmg, tar.gz, zip) ke folder dist/
bun run loadtest     # k6, butuh server berjalan
```
 
---
 
## 5. Arsitektur
 
```
 [Browser Siswa]  ──HTTP──┐
 (exam SPA + SW +         │
  IndexedDB outbox)       │        ┌────────────────────────────────┐
                          ├──LAN──▶│  lokalcbt (satu proses Bun)    │
 [Browser Pengawas] ─SSE──┤        │  Hono API + SPA statis         │
                          │        │  BatchWriter (antrean tulis)   │
 [Browser Guru/Admin] ────┘        │  SSE Hub (in-memory)           │
                                   │  SQLite WAL  ──▶ data/lokalcbt.db
                                   │  Media ──▶ data/media/<sha256> │
                                   │  Backup ──▶ data/backups/      │
                                   └────────────────────────────────┘
```
 
### 5.1 Penulisan ke database
 
- Semua tulisan jawaban dari siswa masuk **BatchWriter**: antrean in-memory yang di-flush dalam **satu transaksi** setiap 250 ms atau setiap 500 item (mana yang lebih dulu).
- Endpoint sinkron jawaban hanya mengembalikan `ack` **setelah** flush yang memuat item tersebut berhasil (tunggu promise flush). Ini menjamin `ack` = sudah tersimpan di disk.
- Event non-kritis (heartbeat, log perilaku) boleh di-flush lebih jarang (2 detik).
 
### 5.2 Lokasi data
 
Folder `data/` di sebelah binary (bisa diubah lewat `--data-dir` atau env `LOKALCBT_DATA_DIR`). Isinya: `lokalcbt.db`, `media/`, `backups/`, `config.json`, `logs/`.
 
### 5.3 Jaringan
 
- Default listen `0.0.0.0:8080` (bisa diubah). Jika port terpakai, coba 8081–8090 dan tampilkan port yang dipakai.
- Saat start, cetak di terminal: semua IP LAN yang terdeteksi + **QR code ASCII** ke `http://<ip>:<port>/` untuk siswa.
- Halaman admin juga menampilkan QR yang sama untuk dicetak/ditempel di ruang ujian.
- Opsional (Fase 7): umumkan `lokalcbt.local` via mDNS jika mudah; jika tidak, cukup IP.
 
---
 
## 6. Model Data (Drizzle / SQLite)
 
Semua `id` memakai **ULID** (string, terurut waktu). Semua tabel punya `created_at`, `updated_at` (epoch ms integer) kecuali disebut lain. Soft delete dengan `deleted_at` untuk data master dan soal.
 
```
settings            (key PK, value_json)                     -- nama sekolah, logo, NPSN, kepala sekolah, dsb.
 
users               (id, role ['admin','teacher','proctor','student'],
                     username UNIQUE, full_name, password_hash,
                     nisn NULL, nis NULL, nip NULL, gender NULL,
                     class_id NULL, active bool, must_change_password bool,
                     plain_initial_password NULL)             -- hanya untuk cetak kartu; dihapus setelah ganti password
 
classes             (id, name, grade_level int, major NULL, homeroom_teacher_id NULL)
rooms               (id, name, capacity int)
subjects            (id, code, name)
 
question_banks      (id, subject_id, owner_id, name, grade_level, description)
questions           (id, bank_id, type, stem_md, stimulus_id NULL,
                     options_json, answer_key_json, scoring_json,
                     default_points real, difficulty_label NULL,
                     tags_json, version int, deleted_at NULL)
stimuli             (id, bank_id, title, content_md)          -- teks bacaan bersama (gaya AKM)
media               (id, sha256 UNIQUE, mime, size, original_name)
 
exams               (id, name, subject_id, author_id, duration_minutes,
                     shuffle_questions bool, shuffle_options bool,
                     show_score_after bool, allow_review bool,
                     min_minutes_before_submit int default 0,
                     selection_json,                           -- aturan pengambilan soal (6.2)
                     instructions_md, status ['draft','ready','archived'])
exam_items          (exam_id, question_id, position, points)   -- untuk mode 'fixed'
 
exam_sessions       (id, exam_id, room_id NULL, name, starts_at, ends_at,
                     token, token_rotated_at, token_rotation_minutes int default 15,
                     require_token bool default true,
                     status ['scheduled','open','closed'])
session_participants(id, session_id, user_id, status ['not_started','in_progress','submitted','blocked'],
                     extra_minutes int default 0, login_count int, last_seen_at, last_ip, device_label,
                     UNIQUE(session_id,user_id))
 
attempts            (id, participant_id UNIQUE, seed text, item_order_json, option_order_json,
                     started_at, deadline_at, submitted_at NULL, submit_reason NULL
                     ['student','timeout','proctor','server_close'],
                     score_raw real NULL, score_max real NULL, score_final real NULL,
                     grading_status ['pending','auto_done','needs_manual','final'])
answers             (attempt_id, question_id, value_json, flagged bool,
                     client_seq int, client_ts, server_ts,
                     auto_points real NULL, manual_points real NULL, grader_id NULL, grader_note NULL,
                     PRIMARY KEY(attempt_id, question_id))
attempt_events      (id, attempt_id, type, payload_json, client_ts, server_ts)
                     -- type: 'blur','focus','fullscreen_exit','copy','paste','offline','online','reload','resume'
 
audit_log           (id, actor_id, action, entity, entity_id, payload_json, at)
login_sessions      (id, user_id, token_hash, device_id, ip, created_at, expires_at, revoked_at NULL)
```
 
Indeks wajib: `answers(attempt_id)`, `session_participants(session_id,status)`, `attempt_events(attempt_id)`, `users(class_id)`, `questions(bank_id)`.
 
### 6.1 Tipe soal (MVP)
 
| `type` | Nama UI | `options_json` | `answer_key_json` | Penilaian default |
|---|---|---|---|---|
| `mcq` | Pilihan Ganda | `[{id,text_md,media_id?}]` | `{"correct":"optId"}` | benar = poin penuh |
| `mcq_multi` | PG Kompleks | sama | `{"correct":["a","c"]}` | `scoring_json.mode`: `all_or_nothing` (default) atau `proportional` (benar dipilih − salah dipilih, minimal 0) |
| `true_false` | Benar/Salah (multi-pernyataan, gaya AKM) | `[{id,statement_md}]` | `{"answers":{"s1":true,"s2":false}}` | proporsional per pernyataan, atau `all_or_nothing` |
| `matching` | Menjodohkan | `{"left":[...],"right":[...]}` | `{"pairs":{"l1":"r3",...}}` | proporsional per pasangan |
| `short_answer` | Isian Singkat | `null` | `{"accepted":["jakarta","dki jakarta"],"numeric_tolerance":null}` | cocok setelah normalisasi (huruf kecil, trim, spasi ganda, tanda baca akhir); jika numeric_tolerance ada, bandingkan angka |
| `essay` | Uraian | `null` | `{"rubric_md":"...","max_points":10}` | **manual** oleh guru |
 
Semua teks soal mendukung Markdown terbatas + KaTeX + gambar (`![](media:<id>)`) + audio (`[audio](media:<id>)`). Sanitasi HTML wajib (tidak ada script).
 
### 6.2 Aturan pengambilan soal (`exams.selection_json`)
 
```json
{ "mode": "fixed" }
```
atau
```json
{ "mode": "random_from_banks",
  "rules": [ { "bank_id": "...", "count": 20, "tags": ["bab1"], "types": ["mcq"] },
             { "bank_id": "...", "count": 5,  "types": ["essay"] } ] }
```
Pengambilan acak memakai **seed per attempt** sehingga hasilnya deterministik dan bisa direproduksi untuk audit.
 
---
 
## 7. Alur Pengguna Lengkap
 
### 7.1 Operator: pemasangan pertama
 
1. Unduh binary, jalankan (klik ganda di Windows).
2. Terminal menampilkan alamat dan QR. Browser server otomatis membuka `http://localhost:8080/setup`.
3. **Wizard setup** (hanya muncul jika belum ada admin): nama sekolah, NPSN (opsional), jenjang, logo (opsional), akun admin (username + password minimal 8 karakter), zona waktu (default `Asia/Jakarta`; opsi WITA/WIT).
4. Selesai → masuk dashboard admin dengan checklist "Langkah berikutnya": import siswa → buat ruang → undang guru → buat jadwal.
 
### 7.2 Operator: data master
 
- **Import siswa** dari `templates/import-siswa.xlsx` (kolom: NISN, NIS, Nama, L/P, Kelas, Username opsional, Password opsional). Kelas yang belum ada dibuat otomatis. Username default = NIS/NISN; password default = 6 karakter acak tanpa huruf ambigu (tanpa 0/O/1/l/I).
- Pratinjau import: tampilkan baris valid, baris error (dengan alasan per sel), dan duplikat **sebelum** disimpan. Import bersifat transaksional.
- CRUD manual untuk siswa, guru, pengawas, kelas, ruang, mapel.
- **Cetak kartu peserta** (HTML print-friendly, 8 kartu per A4): nama, kelas, username, password awal, QR alamat server, logo sekolah.
- Reset password massal per kelas.
 
### 7.3 Guru: bank soal
 
1. Buat bank soal (mapel, tingkat, nama).
2. Tambah soal lewat **editor** dengan pratinjau langsung (tampilan persis seperti siswa melihatnya, termasuk di layar HP).
3. Atau **import Excel** dari `templates/import-soal.xlsx`: satu sheet per tipe soal; kolom gambar berisi nama file yang diunggah bersamaan dalam ZIP (`soal.xlsx` + folder `media/`).
4. Pratinjau import dengan validasi per baris (kunci tidak ada di opsi, opsi kosong, dsb.).
5. Kelola stimulus (teks bacaan bersama) dan tautkan beberapa soal ke satu stimulus.
6. Tag soal (bab, kompetensi, level kognitif).
7. Duplikat, arsipkan, cari, filter.
8. Export bank soal ke Excel (round-trip: export lalu import menghasilkan bank identik).
 
### 7.4 Guru: paket ujian
 
1. Buat ujian: nama, mapel, durasi, instruksi, opsi acak soal/opsi, tampilkan nilai setelah selesai (ya/tidak), boleh tinjau ulang sebelum submit, waktu minimal sebelum boleh submit.
2. Pilih soal: mode `fixed` (pilih dan urutkan manual, atur bobot) atau `random_from_banks` (aturan jumlah per bank/tag/tipe).
3. **Pratinjau sebagai siswa** (mode coba, tidak tersimpan sebagai attempt).
4. Ubah status ke `ready`. Ujian berstatus `ready` yang sudah punya attempt **tidak boleh diubah soalnya**; tampilkan peringatan dan tawarkan "Duplikat ujian".
 
### 7.5 Operator: jadwal sesi
 
1. Buat sesi: pilih ujian, ruang (opsional), waktu mulai/selesai, peserta (pilih per kelas lalu kecualikan individu).
2. Token: 6 karakter huruf kapital tanpa huruf ambigu, berotasi tiap `token_rotation_minutes` (default 15). Token lama tetap valid 2 menit setelah rotasi (masa tenggang).
3. Status sesi: `scheduled` → `open` (otomatis saat `starts_at`, atau manual oleh pengawas) → `closed` (otomatis saat `ends_at` + masa tenggang, atau manual).
 
### 7.6 Siswa: mengerjakan ujian (alur inti)
 
1. Buka alamat server di browser → halaman login siswa (UI besar, ramah HP).
2. Login username + password. Jika `must_change_password` dan pengaturan sekolah mewajibkannya, minta ganti password (default: tidak wajib untuk siswa).
3. Dashboard siswa: daftar sesi yang sedang `open` untuknya.
4. Pilih sesi → halaman konfirmasi: nama, kelas, mapel, durasi, jumlah soal, instruksi → **masukkan token**.
5. Server membuat attempt (jika belum ada): seed, urutan soal, urutan opsi, `deadline_at`.
6. Client mengunduh **paket soal** (tanpa kunci) + semua media → simpan di IndexedDB + cache SW. Tampilkan progres unduh. Ujian baru bisa dimulai setelah paket lengkap terunduh.
7. Layar ujian:
   - Header: nama, sisa waktu (hitung mundur), indikator koneksi (hijau = tersinkron, kuning = ada antrean, merah = offline), tombol daftar soal.
   - Isi: stimulus (jika ada, panel kiri di desktop / bisa dilipat di HP), soal, pilihan jawaban.
   - Navigasi: sebelumnya / berikutnya, tandai "ragu-ragu", grid nomor soal (warna: belum dijawab, dijawab, ragu).
   - Pengaturan tampilan: ukuran huruf (A-/A+).
   - Setiap perubahan jawaban **langsung** ditulis ke IndexedDB lalu masuk outbox sinkron (Bagian 8).
8. Tombol **Selesai**: tampilkan ringkasan (jumlah dijawab, belum dijawab, ragu) → konfirmasi → submit. Tombol tidak aktif sebelum `min_minutes_before_submit`.
9. Waktu habis → **auto-submit** (lokal jika offline, disinkron saat online).
10. Halaman selesai: "Jawaban kamu sudah tersimpan" + nilai (jika `show_score_after` dan semua soal bisa dinilai otomatis). Jika submit masih di antrean offline, tampilkan "Menunggu koneksi untuk mengirim — jangan tutup halaman ini" dan terus mencoba.
 
**Melanjutkan ujian**: jika siswa me-refresh, ganti perangkat, atau browser tertutup, login ulang membawa ke attempt yang sama dengan jawaban terakhir (gabungan IndexedDB lokal + server, ambil `client_seq` tertinggi per soal). Login di perangkat kedua saat perangkat pertama masih aktif: **ditolak** dengan pesan "Akun sedang dipakai di perangkat lain, minta pengawas untuk reset login" (perlindungan joki). Aturan ini bisa dimatikan di pengaturan.
 
### 7.7 Pengawas: memantau
 
1. Login pengawas → pilih sesi (filter ruang).
2. Tampilkan **token aktif** besar-besar + hitung mundur rotasi + tombol "Rotasi sekarang".
3. Tabel peserta realtime (SSE, update ≤ 3 detik): nama, kelas, status, progres (x/y dijawab), sisa waktu, terakhir terlihat, status koneksi, jumlah peristiwa mencurigakan (blur/keluar layar penuh).
4. Aksi per peserta (semuanya tercatat di `audit_log`):
   - **Reset login** (cabut sesi perangkat lama; jawaban tetap aman).
   - **Tambah waktu** (+5/+10/+15/kustom menit).
   - **Paksa selesai**.
   - **Blokir / buka blokir**.
   - Lihat log peristiwa.
5. Aksi massal: tambah waktu untuk semua di ruang, buka/tutup sesi.
6. **Berita acara**: formulir (jumlah hadir otomatis, tidak hadir otomatis, catatan kejadian, nama pengawas) → cetak PDF via halaman print.
 
### 7.8 Guru: penilaian dan hasil
 
1. Setelah submit, nilai otomatis dihitung untuk semua tipe kecuali `essay`.
2. **Koreksi uraian**: tampilan per soal (koreksi satu soal untuk semua siswa — lebih cepat) atau per siswa. Rubrik ditampilkan di samping. Input poin + catatan. Jawaban siswa ditampilkan **anonim** secara default (opsi tampilkan nama).
3. Nilai akhir = (poin diperoleh / poin maksimal) × 100, dibulatkan 2 desimal. Simpan `score_raw`, `score_max`, `score_final`.
4. **Hasil per sesi/kelas**: tabel nilai, rata-rata, tertinggi, terendah, jumlah tuntas (KKTP/KKM dapat diatur per ujian, default 75).
5. **Analisis butir** per soal:
   - Tingkat kesukaran p = rata-rata poin / poin maksimal (Mudah > 0,7; Sedang 0,3–0,7; Sukar < 0,3).
   - Daya beda D = p(kelompok atas 27%) − p(kelompok bawah 27%) (Baik ≥ 0,4; Cukup 0,2–0,39; Jelek < 0,2; negatif = bermasalah).
   - Analisis pengecoh (untuk `mcq`): persentase pemilih tiap opsi, tandai pengecoh yang dipilih < 5%.
   - Reliabilitas tes KR-20 (untuk tes dikotomis) atau Cronbach alpha (jika ada skor parsial).
   - Rekomendasi otomatis: "Pertahankan / Revisi / Buang".
6. **Export Excel**: nilai per kelas (format daftar nilai sekolah), detail jawaban per siswa, analisis butir.
7. Kirim nilai kembali ke siswa (opsional): siswa bisa melihat nilai dan, jika `allow_review` pasca-ujian diaktifkan guru, pembahasan.
 
### 7.9 Operator: sistem
 
- **Backup otomatis** tiap 30 menit selama ada sesi `open`, dan tiap 24 jam di luar itu. Gunakan `VACUUM INTO 'data/backups/lokalcbt-YYYYMMDD-HHmm.db'`. Simpan 48 backup terbaru.
- Backup manual + unduh file backup (termasuk folder media, dikemas ZIP).
- Restore dari file backup (konfirmasi ganda, server restart otomatis).
- Info sistem: versi, uptime, jumlah koneksi aktif, ukuran DB, ruang disk sisa, CPU/RAM sederhana.
- Pengaturan: port, rotasi token, kebijakan login ganda, wajib ganti password, zona waktu, bahasa.
 
---
 
## 8. Protokol Sinkronisasi Offline-First (kritis)
 
Dokumentasikan bagian ini juga di `docs/SYNC-PROTOCOL.md`.
 
### 8.1 Paket soal
 
`GET /api/attempts/:id/package` → 
```json
{ "attemptId": "...", "serverNow": 1733200000000, "deadlineAt": 1733205400000,
  "exam": { "name": "...", "instructionsMd": "...", "allowReview": true, "minMinutesBeforeSubmit": 0 },
  "items": [ { "questionId": "...", "number": 1, "type": "mcq", "stemMd": "...",
               "stimulusId": null, "options": [ ...sudah diacak... ], "points": 1 } ],
  "stimuli": [ ... ], "media": [ { "id": "...", "url": "/media/<sha256>", "size": 12345 } ],
  "answers": [ { "questionId": "...", "value": ..., "flagged": false, "seq": 12 } ],
  "packageHash": "sha256..." }
```
- **Tidak ada `answer_key_json` dan `scoring_json` dalam respons.** Buat test yang memastikan ini (cari string kunci dalam respons serial).
- Client menyimpan paket di Dexie (`packages`), media di Cache Storage. Paket dan jawaban dihapus dari perangkat setelah submit dikonfirmasi server.
 
### 8.2 Outbox jawaban
 
- Setiap perubahan jawaban: `seq = ++localSeq` (counter per attempt, disimpan di IndexedDB, monoton naik), tulis ke tabel `answers` lokal dan `outbox`.
- Pengirim mengambil isi outbox, menggabungkan per `questionId` (hanya seq tertinggi yang dikirim), mengirim batch tiap **2 detik** jika ada perubahan, segera saat online kembali, dan saat `visibilitychange` ke hidden (pakai `fetch` dengan `keepalive: true`).
- `POST /api/attempts/:id/answers`
```json
{ "deviceId": "...", "items": [ { "questionId": "...", "value": ..., "flagged": false, "seq": 13, "clientTs": 1733200100000 } ] }
```
  Respons: `{ "ackSeq": { "<questionId>": 13 }, "serverNow": ..., "deadlineAt": ..., "status": "in_progress" }`
- **Aturan server**: upsert hanya jika `seq` masuk > `client_seq` tersimpan (last-writer-wins berbasis seq, idempoten). Tolak dengan 409 jika attempt sudah submit **dan** `clientTs > deadlineAt + 60 detik` (masa tenggang); jika masih dalam masa tenggang, terima.
- Client menghapus item outbox yang `seq ≤ ackSeq`.
- Retry dengan exponential backoff (1 s, 2 s, 4 s, maks 15 s) + jitter. Tidak pernah membuang item outbox.
 
### 8.3 Heartbeat dan status
 
- `POST /api/attempts/:id/heartbeat` tiap 15 detik (boleh digabung ke request answers jika ada). Respons memuat `serverNow`, `deadlineAt` (berubah jika pengawas menambah waktu), `status` (`in_progress` | `blocked` | `force_submitted`), `message` opsional dari pengawas.
- Jika `status = force_submitted`: client kirim outbox tersisa, lalu tampilkan layar selesai.
- Jika `blocked`: tampilkan layar terkunci "Hubungi pengawas", jawaban tetap tersimpan lokal.
 
### 8.4 Timer
 
- `clockOffset = serverNow − Date.now()` dihitung tiap respons server (ambil median 5 sampel terakhir).
- Sisa waktu = `deadlineAt − (Date.now() + clockOffset)`. Saat offline, tetap hitung dengan offset terakhir. Jaga dari perubahan jam perangkat dengan membandingkan `performance.now()` sejak sampel terakhir; jika jam perangkat melompat > 30 detik, pakai perhitungan berbasis `performance.now()`.
- Pada 0: auto-submit lokal → `POST /api/attempts/:id/submit` dengan `reason: "timeout"` masuk outbox.
- Server juga menjalankan **sweeper** tiap 30 detik: attempt yang lewat `deadlineAt + 120 detik` dan belum submit → submit otomatis (`server_close`) dengan jawaban terakhir yang diterima.
 
### 8.5 Submit
 
- `POST /api/attempts/:id/submit` `{ reason, finalSeqs: { questionId: seq } }`. Server hanya menandai submit setelah semua `finalSeqs` sudah tersimpan; jika belum, balas 202 `{ missing: [...] }` dan client mengirim ulang jawaban yang kurang. Idempoten.
 
### 8.6 Test wajib untuk sinkronisasi
 
- Unit: penggabungan outbox, aturan seq, aturan masa tenggang, offset timer, lompatan jam.
- E2E Playwright:
  1. Siswa menjawab 10 soal → `setOffline(true)` → jawab 10 soal lagi → reload halaman saat offline → ujian tetap tampil dengan 20 jawaban → `setOffline(false)` → dalam 10 detik server punya 20 jawaban.
  2. Waktu habis saat offline → auto-submit lokal → online → server menandai submit dengan semua jawaban.
  3. Pengawas menambah 10 menit → timer siswa bertambah ≤ 20 detik kemudian.
  4. Dua tab/perangkat untuk akun yang sama → perangkat kedua ditolak.
  5. Kunci jawaban tidak muncul di respons jaringan mana pun selama ujian.
 
---
 
## 9. Keamanan dan Integritas Ujian
 
- Sesi login: cookie `HttpOnly`, `SameSite=Lax`, token acak 32 byte; DB menyimpan hash-nya. Siswa: sesi berakhir saat sesi ujian ditutup + 1 jam. Admin/guru: 12 jam.
- CSRF: wajib header `X-Requested-With` + cek Origin untuk semua method non-GET.
- Rate limit login: 10 percobaan / 5 menit per username + per IP; tampilkan pesan jelas.
- Otorisasi per peran di setiap route (middleware `requireRole`). Siswa hanya boleh mengakses attempt miliknya. Buat test otorisasi untuk setiap modul.
- Semua input divalidasi Zod. Markdown disanitasi (allowlist tag).
- Unggahan media: hanya image (png/jpg/webp/gif/svg disanitasi), audio (mp3/ogg/m4a), maks 5 MB per file (bisa diatur). Disimpan dengan nama sha256.
- Header keamanan: CSP ketat (tanpa inline script), `X-Content-Type-Options`, `Referrer-Policy`.
- **Anti-curang di browser** (deteksi dan catat, bukan klaim mencegah total):
  - Catat `blur`, `visibilitychange`, keluar fullscreen, `copy`/`paste`/`contextmenu` ke `attempt_events`.
  - Minta fullscreen saat mulai (jika didukung); tampilkan peringatan saat keluar.
  - Nonaktifkan pilih teks dan klik kanan di area soal (CSS + handler).
  - Watermark samar nama + username siswa di latar soal (menyulitkan berbagi foto layar).
  - Ambang peringatan diatur di pengaturan (default: tandai merah di monitor pengawas setelah 3 kali keluar).
  - Kompatibel dengan aplikasi "exam browser" pihak ketiga: opsi pengaturan `allowed_user_agent_contains` (string) untuk membatasi akses siswa hanya dari exam browser tertentu.
- Audit log untuk semua aksi admin/guru/pengawas yang mengubah data.
 
---
 
## 10. Kinerja dan Kapasitas (target terukur)
 
| Metrik | Target |
|---|---|
| Peserta bersamaan per server (mini PC 4 core, 4 GB RAM, SSD) | ≥ 500 |
| p95 latensi `POST answers` pada 500 peserta | < 300 ms |
| p95 latensi `heartbeat` | < 150 ms |
| Waktu unduh paket 40 soal + 10 gambar (≤ 2 MB total) via Wi-Fi 20 Mbps bersama 40 siswa | < 15 detik |
| Ukuran bundle awal SPA siswa (gzip, tanpa KaTeX) | < 200 KB |
| KaTeX | dimuat lazy hanya jika paket berisi `$` |
| RAM proses server saat 500 peserta | < 600 MB |
| Waktu start server (DB 1 juta jawaban) | < 5 detik |
 
**Skrip k6** `tools/loadtest/exam.js`: skenario 500 virtual user → login → ambil paket → kirim jawaban tiap 5–20 detik acak selama 15 menit + heartbeat → submit. Laporan disimpan ke `docs/LOADTEST.md` beserta spesifikasi mesin uji.
 
Optimasi yang diharapkan: prepared statements, BatchWriter, kompresi gzip/brotli untuk aset statis (pre-compressed saat build), `Cache-Control: immutable` untuk aset ber-hash dan media sha256, paket soal di-cache di memori per ujian (hanya urutan yang berbeda per siswa).
 
---
 
## 11. UI/UX
 
- Desain bersih, kontras tinggi, font sistem (tanpa unduh font). Target sentuh ≥ 44 px.
- SPA siswa: satu kolom di HP; dua kolom (stimulus | soal) di layar ≥ 1024 px.
- Warna status konsisten: abu = belum dijawab, biru = dijawab, kuning = ragu, merah = offline/bermasalah, hijau = tersinkron.
- Semua aksi berisiko (hapus, paksa selesai, restore) memakai dialog konfirmasi dengan teks jelas.
- Status kosong (empty state) memberi langkah berikutnya, contoh: "Belum ada siswa. Import dari Excel →".
- Aksesibilitas: label form, fokus keyboard, navigasi soal dengan tombol panah, `aria-live` untuk sisa waktu (tiap 5 menit dan 1 menit terakhir).
- Mode gelap tidak wajib di MVP.
- Uji tampilan pada viewport 360×640 (Android murah), 768×1024, 1366×768.
 
---
 
## 12. API (ringkasan route)
 
Semua di bawah `/api`, JSON, error format `{ "error": { "code": "...", "message": "...", "details": ... } }` dengan pesan Bahasa Indonesia yang ramah pengguna.
 
```
POST   /setup                              (hanya jika belum ada admin)
POST   /auth/login | /auth/logout | GET /auth/me | POST /auth/change-password
 
GET/POST/PATCH/DELETE  /users, /classes, /rooms, /subjects
POST   /users/import/preview  → /users/import/commit
POST   /users/reset-passwords  { classId }
GET    /users/cards?classId=   (HTML print)
 
GET/POST/PATCH/DELETE  /banks, /banks/:id/questions, /stimuli
POST   /banks/:id/import/preview → /banks/:id/import/commit   (xlsx atau zip)
GET    /banks/:id/export
POST   /media  (multipart)   GET /media/:sha256
 
GET/POST/PATCH/DELETE  /exams   POST /exams/:id/duplicate   GET /exams/:id/preview
 
GET/POST/PATCH/DELETE  /sessions
POST   /sessions/:id/open | /close | /rotate-token
GET    /sessions/:id/participants
GET    /sessions/:id/stream        (SSE untuk pengawas)
POST   /sessions/:id/participants/:pid/reset-login | /add-time | /force-submit | /block | /unblock
POST   /sessions/:id/participants/add-time-all
GET/POST /sessions/:id/minutes     (berita acara)
 
GET    /student/sessions
POST   /student/sessions/:id/start  { token, deviceId }  → { attemptId }
GET    /attempts/:id/package
POST   /attempts/:id/answers | /heartbeat | /events | /submit
GET    /student/results
 
GET    /grading/sessions/:id/essays?by=question|student
POST   /grading/answers  { attemptId, questionId, points, note }
POST   /grading/sessions/:id/finalize
 
GET    /reports/sessions/:id/scores | /item-analysis
GET    /reports/sessions/:id/export.xlsx?type=scores|answers|items
 
GET    /system/info | /system/lan
POST   /system/backup   GET /system/backups   GET /system/backups/:file   POST /system/restore
GET/PATCH /settings
GET    /health
```
 
---
 
## 13. Rencana Fase dan Kriteria Penerimaan
 
> Setiap fase: kerjakan → test → `bun run check` hijau → perbarui `docs/PROGRESS.md` → commit. Lanjut ke fase berikutnya tanpa menunggu.
 
### Fase 0 — Fondasi repo
- Monorepo Bun workspaces, Biome, TypeScript strict, struktur Bagian 4, `CLAUDE.md`, `docs/*` kerangka, LICENSE, CI GitHub Actions (`bun run check` + build) untuk push/PR.
- Hono server "hello" menyajikan SPA `web` dan `exam` (placeholder) dari satu proses.
- **Lulus jika**: `bun install && bun run check && bun run build` berhasil; binary hasil build menyajikan kedua SPA di `/` (web) dan `/ujian` (exam).
 
### Fase 1 — DB, auth, setup, data master
- Schema Drizzle lengkap (Bagian 6) + migrasi + PRAGMA. Wizard setup. Login/logout/sesi/peran. CRUD master. Import siswa Excel dengan pratinjau. Kartu peserta. Seeder `tools/seed`.
- **Lulus jika**: test otorisasi per peran lulus; import 300 siswa dari template contoh < 3 detik dengan pratinjau error per sel; kartu peserta tercetak rapi (cek visual via screenshot Playwright).
 
### Fase 2 — Bank soal
- CRUD bank/soal/stimulus, editor dengan pratinjau, 6 tipe soal, Markdown+KaTeX+media, import/export Excel (+ZIP media), tag & filter.
- Fungsi murni di `packages/shared`: validasi soal per tipe, normalisasi isian, scoring per tipe.
- **Lulus jika**: unit test scoring semua tipe (termasuk kasus tepi: opsi kosong, proporsional tidak negatif, toleransi angka, normalisasi huruf/spasi); round-trip export→import menghasilkan bank identik.
 
### Fase 3 — Ujian dan sesi
- Paket ujian (fixed & random), pratinjau sebagai siswa, kunci perubahan setelah ada attempt, sesi + peserta + token berotasi + masa tenggang + buka/tutup otomatis.
- Fungsi murni: PRNG seeded (mis. mulberry32/xoshiro dari hash seed), pengambilan soal acak, pengacakan opsi.
- **Lulus jika**: seed yang sama menghasilkan urutan identik (test); token valid/kedaluwarsa/masa tenggang teruji; sesi terbuka/tertutup otomatis sesuai jam (test dengan jam palsu).
 
### Fase 4 — Client ujian siswa offline-first (inti produk)
- SPA `exam`: login, daftar sesi, token, unduh paket + media dengan progres, layar ujian, navigasi, ragu-ragu, ukuran huruf, indikator koneksi, ringkasan dan submit, auto-submit, melanjutkan ujian.
- Service worker, Dexie, outbox, heartbeat, timer (Bagian 8), BatchWriter di server, sweeper.
- **Lulus jika**: semua 5 skenario E2E di 8.6 lulus; bundle awal < 200 KB gzip; Lighthouse performance ≥ 90 pada profil mobile untuk halaman ujian.
 
### Fase 5 — Monitoring pengawas
- SSE hub, halaman pengawas (token besar, tabel realtime, aksi individu & massal, log peristiwa), event anti-curang dari client, watermark, berita acara print.
- **Lulus jika**: E2E — pengawas melihat progres siswa berubah ≤ 3 detik; reset login, tambah waktu, paksa selesai, blokir bekerja dan tercatat di audit_log; SSE pulih otomatis setelah putus.
 
### Fase 6 — Penilaian, hasil, analisis
- Scoring otomatis saat submit, koreksi uraian (per soal & per siswa, anonim default), finalisasi, hasil per sesi/kelas, analisis butir (p, D, pengecoh, KR-20/alpha, rekomendasi), export Excel, nilai untuk siswa.
- **Lulus jika**: unit test analisis butir memakai dataset kecil dengan hasil yang dihitung manual (sertakan perhitungan di komentar test); export Excel terbuka di Excel/LibreOffice dengan format benar.
 
### Fase 7 — Paket rilis dan operasional
- `bun build --compile` untuk 5 target, aset terembed,
- **Workflow rilis** `.github/workflows/release.yml`: dipicu oleh tag `v*.*.*`. Job matriks: `windows-latest` (compile + Inno Setup → installer exe + zip portable), `macos-latest` (compile arm64 & x64 → `.app` → dmg via `hdiutil`), `ubuntu-latest` (linux x64/arm64 tar.gz + Docker multi-arch ke GHCR). Langkah signing hanya jalan jika secret tersedia. Terakhir: buat `SHA256SUMS.txt`, buat GitHub Release dengan catatan rilis dari CHANGELOG, unggah semua file.
- Versi aplikasi tunggal dari `package.json` root, ditampilkan di UI dan `/api/health`. `CHANGELOG.md` format Keep a Changelog.
- Pemeriksaan pembaruan **opsional & mati secara default** (karena server sekolah sering tanpa internet): jika diaktifkan dan ada internet, cek GitHub Releases terbaru dan tampilkan pemberitahuan di dashboard admin; tidak pernah memperbarui otomatis. data dir di samping binary, cetak IP+QR saat start, buka browser otomatis di mesin server, fallback port, backup otomatis/manual/restore, halaman info sistem, Dockerfile, `README.md` + 3 panduan (operator, guru, pengawas) dalam Bahasa Indonesia sederhana dengan langkah bernomor.
- **Lulus jika**: tag uji `v0.1.0-rc.1` menghasilkan GitHub Release berisi installer exe, zip portable, 2 dmg, 2 tar.gz, image Docker, dan SHA256SUMS; binary linux-x64 berjalan di container bersih tanpa Bun terpasang; restore backup mengembalikan data identik (test); README memuat langkah instal ≤ 5 langkah.
 
### Fase 8 — Pengerasan
- Jalankan k6 500 VU, perbaiki hingga target Bagian 10 tercapai (atau dokumentasikan angka aktual + bottleneck di `docs/LOADTEST.md`).
- Review keamanan checklist Bagian 9 (tulis hasil di `docs/SECURITY-REVIEW.md`).
- Uji viewport kecil, aksesibilitas dasar (axe via Playwright), i18n Inggris lengkap untuk semua string.
- **Lulus jika**: semua checklist hijau atau tercatat sebagai keterbatasan yang diketahui; tidak ada error console pada alur E2E utama.
 
### Fase 9 — Pasca-MVP (kerjakan HANYA jika Fase 0–8 selesai; satu per satu, masing-masing dengan ADR)
1. Import soal dari Word (.docx) dengan konvensi format (nomor soal, `A.`–`E.`, `Kunci: B`) memakai mammoth.
2. Bank soal publik: export/import paket `.lokalcbt` (zip berisi JSON + media) untuk berbagi antar sekolah.
3. Aplikasi Android "exam browser" pendamping (Capacitor, screen pinning/kiosk, kirim user-agent khusus).
4. Sinkronisasi opsional ke server cloud (hub) saat internet tersedia: upload hasil, unduh bank soal. Desain dulu di ADR sebelum kode.
 
---
 
## 14. Larangan dan Hal yang Wajib Dihindari
 
- ❌ Mengirim kunci jawaban, rubrik, atau `scoring_json` ke browser siswa dalam bentuk apa pun.
- ❌ Menambah dependensi berat (Redis, Postgres, Electron, Next.js, ORM lain, UI kit besar seperti MUI/Ant) tanpa ADR.
- ❌ Bergantung pada internet saat runtime (CDN, Google Fonts, analytics, telemetry). Semua aset harus lokal.
- ❌ Menghapus item outbox sebelum ada `ack` dari server.
- ❌ Menulis ke SQLite per-request untuk jawaban tanpa BatchWriter.
- ❌ Menyimpan password plaintext (kecuali `plain_initial_password` untuk cetak kartu, dihapus otomatis setelah siswa ganti password atau sesi ujian pertama ditutup jika opsi diaktifkan).
- ❌ Mengklaim aplikasi "mencegah 100% kecurangan" di UI atau dokumentasi.
- ❌ Menandai fase selesai dengan test yang di-skip.
 
---
 
## 15. Definition of Done (MVP)
 
MVP dianggap selesai bila:
1. Fase 0–8 lulus semua kriteria.
2. Skenario uji lapangan tersimulasi berjalan: operator memasang binary → import 300 siswa → guru import 40 soal campuran → buat ujian → jadwalkan sesi 3 ruang → 300 siswa virtual (k6) + 3 siswa nyata via Playwright mengerjakan dengan 2 kali gangguan jaringan → pengawas menambah waktu 1 ruang → semua submit → guru mengoreksi uraian → export nilai dan analisis butir.
3. Tidak ada satu pun jawaban hilang dalam skenario di atas (verifikasi: hitung jawaban yang dikirim client vs tersimpan di DB, selisih = 0).
4. `docs/PROGRESS.md` menyatakan status akhir, keterbatasan yang diketahui, dan saran langkah berikutnya.
 
---
 
## 16. Data Contoh (seed)
 
`bun run seed` membuat:
- Sekolah "SMA Negeri Contoh", admin `admin/admin12345` (wajib ganti saat login pertama), 3 guru, 2 pengawas.
- 6 kelas (X-1, X-2, XI-1, XI-2, XII-1, XII-2), 50 siswa per kelas, 3 ruang.
- 3 bank soal (Matematika dengan KaTeX, Bahasa Indonesia dengan stimulus bacaan, IPA dengan gambar) berisi semua 6 tipe soal, total ±90 soal.
- 2 ujian siap pakai dan 1 sesi terjadwal hari ini.
 
Data contoh tidak boleh ikut terpasang di binary rilis kecuali dijalankan dengan flag `--demo`.
 
---
 
**Mulai dari Fase 0 sekarang.** Setelah setiap fase, tulis ringkasan satu paragraf di `docs/PROGRESS.md` lalu lanjutkan ke fase berikutnya.
