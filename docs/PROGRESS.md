# Progress

## Toolchain (dicek Fase 0)
- Bun 1.1.33 (compile 5 target + embed terverifikasi), Node 20.13, k6 tersedia, Chromium Playwright tersedia di `~/.cache/ms-playwright`.
- Build sejak Fase 6 memerlukan Bun stabil 1.4.5 atau lebih baru (`bun upgrade`). Dalam skenario siswa Playwright, binary Fase 6 yang dibangun dengan Bun 1.1.33 terkadang mengalami segfault; browser melaporkan koneksi ditolak, bukan respons HTTP dari rute login.

## Fase 0 — Fondasi repo: SELESAI
Monorepo Bun workspaces, Biome, TS strict, server Hono menyajikan SPA `web` (`/`) dan `exam` (`/ujian/`) dari binary tunggal; `/api/health` memuat versi. Binary diuji dari folder kosong dengan `dist` dipindah (aset terembed benar). Ditunda: skrip `seed`, `test:e2e`, `package`, `loadtest` berupa stub (exit 1) sampai fasenya.

## Fase 1 — DB, auth, setup, data master: SELESAI
Schema Drizzle lengkap + migrasi terembed, PRAGMA (WAL, FK on), wizard setup (transaksi anti-race), login/logout/sesi berbasis cookie, CSRF, rate limit, otorisasi default-deny dengan tes matriks peran, CRUD kelas/ruang/mapel/pengguna, import siswa Excel dengan pratinjau error per sel (300 siswa import < 3 s), reset password massal, kartu peserta (8 per A4, QR), seeder (`bun run seed`, 306 pengguna), UI web (wizard, login, dashboard checklist, siswa, staf, kelas/ruang/mapel). E2E Playwright: wizard → import 300 → kartu (PDF 38 halaman, screenshot diperiksa). Binary dari folder kosong membuat `data/lokalcbt.db`.
Ditunda: `templates/import-siswa.xlsx` berasal dari endpoint `/api/users/import/template` (belum file statis di repo); sesi siswa 12 jam (aturan "tutup sesi + 1 jam" di Fase 3); seed baru berisi data master (bank soal & ujian di fase 2–3); `--demo` flag belum ada.

## Fase 2 — Bank soal: SELESAI
Fungsi murni di `packages/shared`: `scoreAnswer` (6 tipe; proporsional tidak negatif, toleransi angka, normalisasi huruf/spasi/tanda baca akhir), `validateQuestion`, `renderMarkdown` (aman XSS). Server: CRUD bank/soal/stimulus (guru hanya bank miliknya, admin semua), tag + filter (tipe/tag/cari), duplikat, media (sniff magic bytes, dedupe sha256, SVG disanitasi), import/export Excel + ZIP media dengan pratinjau error per baris, tes round-trip semua 6 tipe + media + stimulus. UI: daftar bank, daftar soal + filter, editor per tipe dengan pratinjau HP langsung (KaTeX lazy), import/export, stimulus. 180 tes unit + 2 E2E hijau.
Ditunda: pembahasan/penjelasan soal; pengurutan manual soal; upload media dari dalam opsi (hanya dari teks soal; opsi bisa memakai sintaks `![](media:id)` manual); import media tanpa ZIP; UI pengelolaan media; scoring dipakai di Fase 4/6 (belum terhubung ke attempt).

## Fase 3 — Ujian dan sesi: SELESAI
Server: CRUD dan pratinjau ujian tanpa kunci; CRUD, peserta, dan token sesi; penjadwal buka/tutup/rotasi. UI: editor ujian tetap/acak, pratinjau tanpa simpan, jadwal sesuai zona waktu sekolah, aksi pengawas, serta i18n untuk string baru.
- [x] C2 — Nama kelas, ruang, dan mapel duplikat ditolak dengan 409.
- [x] C4 — Arsip/pemulihan dan filter soal; soal arsip tidak ikut pemilihan acak.
- [x] C6 (bagian Fase 3) — Urut manual soal, unggah media dari opsi, dan halaman pengelolaan media.
- [x] C7 — Batas login siswa saat sesi terakhir ditutup + satu jam.

352 tes unit/integrasi dan tiga E2E lulus. Skenario penerimaan Fase 3 (`startServer(8203)`): guru menyusun ujian dari bank dan menandainya siap → admin menjadwalkan satu kelas → detail sesi menampilkan token enam huruf. E2E juga menguji aksi pengawas dan memastikan perubahan bobot ditolak setelah ada attempt; dialog menawarkan duplikat yang bisa diedit. Tampilan desktop dan 360×640 diperiksa.

## Fase 4 — Klien siswa & sinkronisasi offline: SELESAI
Server: API siswa & attempt (`/api/student/sessions`, `/start`, `/api/attempts/:id/{package,answers,heartbeat,events,submit}`, `/api/student/results` stub), `BatchWriter` (flush 250 ms atau 500 item dalam satu transaksi SQLite, upsert berbasis `client_seq` monoton, `ack` hanya setelah commit, tulis non-kritis terpisah), `AttemptSweeper` (interval 30 dtk, grace 120 dtk + tutup sesi), blokir multi-perangkat (default aktif), grace period jawaban 60 dtk pasca-submit, dan submit idempoten dengan `202 missing`.
- [x] C1 — `resolveClientIp` memakai IP socket Bun secara default (`trustProxy = false`); header `X-Forwarded-For` palsu tidak membypass rate limit login.
- [x] C5 — `requiresPasswordChange` untuk siswa mengikuti `mustChangePassword && forcePasswordChange` (default `false`); ganti password di SPA siswa mempertahankan `deviceId`.

Klien siswa (`/ujian/`): SPA offline-first berbasis React + Tailwind + Dexie + Service Worker (`/ujian/sw.js`). Login, ganti password wajib, dashboard sesi, konfirmasi + token, unduh paket & cache media dengan progres, layar ujian untuk semua 6 tipe soal, navigasi tombol + panah keyboard, grid nomor + ragu-ragu, pengatur ukuran font, stimulus responsif, watermark, event anti-curang + fullscreen warning, timer offset median 5 sampel + deteksi loncatan jam >30 dtk, auto-submit saat waktu habis (termasuk offline), dan pembersihan IndexedDB setelah submit terkonfirmasi. Ukuran bundle awal tanpa KaTeX: **127,2 KB gzip** (target < 200 KB); KaTeX dimuat malas.

418 tes unit/integrasi (termasuk `apps/exam/test`) dan 6 E2E Playwright (termasuk 5 skenario Fase 4: 20 jawaban offline + reload offline + submit, auto-submit timeout offline, perpanjangan deadline +10 mnt, blokir multi-perangkat, dan nol kebocoran kunci jawaban di respons API) lulus. Protokol lengkap terdokumentasi di [`docs/SYNC-PROTOCOL.md`](SYNC-PROTOCOL.md).

Ditunda sesuai rencana: Fase 6 — penilaian otomatis/manual, pembahasan soal (sisa C6), dan `/api/student/results`; Fase 7 — template XLSX (C3), ganti password admin demo (C5), backup/restore dan `--demo` (C8); Fase 8 — kamus Inggris dan migrasi string UI lama.

## Fase 5 — Monitoring pengawas
Server: SSE dengan snapshot saat tersambung ulang, ping, dan agregasi progres sekali per detik per sesi; status koneksi 45 detik dan ambang peristiwa mencurigakan yang dapat diatur. Aksi pengawas tercatat di audit: reset login, tambah waktu individu/massal, blokir/buka blokir, paksa selesai, dan pesan. Berita acara menyimpan catatan, menghitung kehadiran dari attempt, dan menyediakan cetak A4.

UI monitor: filter ruang, token dan hitung mundur rotasi, tabel peserta realtime, dialog aksi, log peristiwa, dan indikator sambungan. Heartbeat siswa membawa tenggat, blokir/paksa selesai, dan pesan. Progres ≤3 detik, pemulihan SSE, pindah perangkat tanpa kehilangan jawaban, pembaruan timer ≤20 detik, audit, dan cetak diuji dalam `e2e/phase5.spec.ts`. Matriks otorisasi diperluas; jumlah tes unit/integrasi naik dari 418 menjadi 483.

## Fase 6 — Penilaian, hasil, dan analisis butir
Server: penilaian enam tipe saat submit/sweeper, koreksi uraian dengan kode anonim stabil, finalisasi (konfirmasi sebelum memberi nol), laporan nilai per sesi/kelas, analisis butir dan tiga format XLSX. Siswa dapat melihat nilai yang diizinkan dan pembahasan setelah sesi ditutup tanpa kunci/rubrik di paket ujian.
- [x] C6 (bagian Fase 6) — Pembahasan Markdown di editor bank, migrasi, round-trip Excel beserta media, dan penayangan pasca-sesi.
- `bun run check`: 519 tes unit/integrasi (sebelumnya 483); binary Linux berhasil dibangun. Ketiga ekspor dibaca balik lewat SheetJS (header, jumlah baris, tipe sel); LibreOffice tidak tersedia di lingkungan uji.
- Playwright Fase 6 (port 8206, 360×640): tampilan kosong siswa, nilai siswa, tabel nilai, koreksi anonim/per siswa, rubrik, simpan poin, finalisasi, dan rincian pengecoh.

## Fase 7 — Paket rilis dan operasional
Server: konfigurasi data/port, port cadangan, alamat LAN dan QR, log berputar, demo khusus database kosong, cadangan terjadwal/manual, serta pemulihan yang diterapkan saat proses dimulai ulang. Admin punya halaman Sistem dan Pengaturan, versi aplikasi, pembatasan User-Agent siswa, dan pemberitahuan pembaruan yang mati secara bawaan.
- [x] C3 — Template XLSX siswa dan soal disimpan di repo; keduanya lulus tes impor.
- [x] C5 (admin) — Admin demo wajib mengganti password sebelum memakai halaman dan API administrasi.
- Bun 1.4.5 dipasang lokal. `bun run check`: 578 tes unit/integrasi lulus, naik dari 519. Playwright: 9 skenario lulus, termasuk alur admin demo, pengaturan, serta unduh dan pulihkan ZIP setelah restart pada 360×640.
- `bun run build` dan `bun run build:all` lulus; lima binary dihasilkan. Docker Debian amd64 berjalan tanpa instalasi Bun dan menyajikan health API serta SPA ujian terembed. Kedua arsip Linux dan checksum-nya diperiksa. `actionlint` memvalidasi workflow CI dan rilis.

## Blocked / belum terverifikasi
- CI awal `main` dilaporkan lulus. Workflow rilis bertag, publikasi image multi-arsitektur ke GHCR, dan lampiran GitHub Release belum dijalankan; tidak ada tag uji yang dikirim.
- Pembuatan/pemasangan installer dan ZIP portabel di Windows, pembuatan/peluncuran DMG di macOS, signing/notarization, serta eksekusi binary ARM64 belum diuji secara native.
- Audit Lighthouse mobile belum dijalankan di lingkungan sandbox (bundle awal 127,2 KB gzip, zero CDN/runtime external fonts).

## Rencana fase 3–9
Dipecah menjadi dokumen handoff mandiri di [`docs/plans/`](plans/README.md) (indeks, konvensi, peta API, satu berkas per fase dengan tugas, tes, kriteria penerimaan, jebakan). Fase 5 dan Fase 6 berikutnya setelah Fase 4 digabung.
