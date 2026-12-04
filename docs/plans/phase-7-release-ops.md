# Fase 7 — Paket rilis dan operasional

**Prasyarat:** Fase 4–6 (fitur lengkap). Bagian operasional (7a) tidak bergantung pada fase 5/6 dan bisa dimulai lebih awal. **Batasan lingkungan:** repo belum punya remote GitHub — workflow rilis **ditulis tetapi tidak bisa diverifikasi** di sini. Jangan klaim lulus; verifikasi lokal sebisanya (lihat "Verifikasi") dan catat sisanya di PROGRESS "belum terverifikasi".

## 7a — Operasional di dalam binary (`apps/server`)
Saat ini `index.ts` hanya: buka DB di `data/`, `Bun.serve` di `PORT`. Tambahkan:
- **Config** (`config.ts`): `data/config.json` (port, dsb.), env (`PORT`, `LOKALCBT_DATA_DIR`), flag `--data-dir`, `--port`, `--demo`. Folder `data/`: `lokalcbt.db`, `media/`, `backups/`, `config.json`, `logs/` (log berputar sederhana, mis. maks 5 × 5 MB).
- **Port:** default `0.0.0.0:8080`; bila terpakai coba 8081–8090, cetak port yang dipakai.
- **Cetak saat start:** semua IP LAN yang terdeteksi (`os.networkInterfaces`, IPv4 non-internal) + **QR ASCII** ke `http://<ip>:<port>/ujian/` (`qrcode-generator` punya `createASCII`; fungsi `qrSvg` untuk HTML sudah ada di `modules/cards`). `GET /api/system/lan` → `{ips, port, url}`; halaman admin menampilkan QR yang sama (untuk dicetak/ditempel).
- **Buka browser otomatis** ke `/setup` (atau `/` bila sudah setup) di mesin server: `xdg-open` / `open` / `cmd /c start`; matikan dengan `--no-browser`; abaikan error (server tanpa GUI).
- **Seeder demo:** `--demo` menjalankan logika `tools/seed/seed.ts` (refaktor ke modul yang bisa diimpor server) **hanya bila DB kosong**; **tanpa flag, data contoh tidak ikut terpasang**. Lengkapi seeder sesuai spesifikasi §16: 3 bank soal (Matematika dengan KaTeX, Bahasa Indonesia dengan stimulus bacaan, IPA dengan gambar) berisi 6 tipe, ±90 soal; 2 ujian siap pakai; 1 sesi terjadwal hari ini; admin `admin/admin12345` dengan `must_change_password`. Paksa ganti password pada login pertama untuk akun yang `must_change_password` (UI + guard).
- **Backup (§7.9):** `VACUUM INTO 'data/backups/lokalcbt-YYYYMMDD-HHmm.db'`; otomatis tiap **30 menit selama ada sesi `open`**, tiap **24 jam** di luar itu (scheduler memakai `Clock`); simpan **48 terbaru**, hapus sisanya. `POST /api/system/backup` (manual), `GET /api/system/backups`, `GET /api/system/backups/:file` (unduh; versi ZIP berisi DB + folder `media/`; cegah path traversal — cocokkan nama dengan regex ketat).
- **Restore:** `POST /api/system/restore` (unggah ZIP/DB; **konfirmasi ganda** di UI: ketik "RESTORE"); validasi file (header SQLite, `PRAGMA integrity_check`, skema/versi migrasi ≤ aplikasi), simpan backup otomatis sebelum menimpa, ganti DB + media, lalu **restart proses** (keluar dengan kode khusus + service manager/skrip pembungkus menyalakan ulang; untuk jalankan manual cetak instruksi) . **Tes: restore mengembalikan data identik** (hash isi tabel sebelum/sesudah).
- **Info sistem** `GET /api/system/info`: versi (dari `package.json` root — satu sumber), uptime, koneksi aktif (hitung SSE+request aktif), ukuran DB, ruang disk sisa (`statfs`), CPU/RAM sederhana (`os`, `process.memoryUsage`). Halaman admin "Sistem" + "Pengaturan" (port, rotasi token, kebijakan login ganda, wajib ganti password, zona waktu, bahasa, `allowed_user_agent_contains`, ambang peristiwa, maks ukuran media).
- **`allowed_user_agent_contains`** (§9): bila diisi, request siswa (`/api/student/*`, `/api/attempts/*`, login siswa) yang UA-nya tak mengandung string itu → 403 pesan jelas. Tes.
- **Versi** tunggal dari `package.json` root, tampil di UI (footer) dan `/api/health` (health sudah ada). `CHANGELOG.md` format Keep a Changelog.
- **Cek pembaruan opsional, MATI default:** bila diaktifkan di pengaturan dan ada internet, ambil rilis terbaru dari GitHub Releases API, tampilkan pemberitahuan di dashboard admin; **tidak pernah update otomatis**, timeout pendek, gagal diam-diam. Tes dengan `fetch` palsu. Tidak ada telemetri.
- Opsional: umumkan `lokalcbt.local` lewat mDNS bila mudah (tanpa dependensi berat); jika tidak, cukup IP.

## 7b — Build lintas platform (`tools/build/`)
`bun run build:all` sudah menyusun 5 target (`bun-windows-x64`, `linux-x64`, `linux-arm64`, `darwin-arm64`, `darwin-x64`; dicoba di Bun 1.1.33 dan berhasil, aset terembed lewat `embedded.gen.ts`). Pertahankan mekanisme embed (ADR-002) — **jangan** membaca aset dari disk. Lengkapi:
- `bun run package` (`tools/build/package.ts`) membuat ke `dist/` sesuai OS host:
  - **Windows:** `LokalCBT-Setup-x.y.z.exe` via **Inno Setup** (`tools/build/installer/lokalcbt.iss`): shortcut desktop + Start Menu, data di `%ProgramData%\LokalCBT` (shortcut menjalankan `lokalcbt.exe --data-dir "%ProgramData%\LokalCBT"`), uninstaller (**tidak** menghapus data tanpa konfirmasi); plus `lokalcbt-windows-x64.zip` portabel (exe + README) yang jalan dari flashdisk.
  - **macOS:** `.app` bundle (`Info.plist` + skrip peluncur yang menjalankan server lalu membuka browser; data di `~/Library/Application Support/LokalCBT`) → `LokalCBT-x.y.z-arm64.dmg` dan `-x64.dmg` via `hdiutil` (hanya bisa di runner macOS).
  - **Linux:** `lokalcbt-linux-x64.tar.gz`, `lokalcbt-linux-arm64.tar.gz` berisi binary + `install.sh` (pasang binary ke `/opt/lokalcbt`, buat user layanan, unit **systemd** `lokalcbt.service` dengan `Restart=always` agar menyala saat boot dan otomatis restart setelah restore) + `uninstall.sh`.
  - **Docker:** `Dockerfile` (base kecil, mis. `debian:bookworm-slim`/distroless, **tanpa Bun terpasang**, salin binary linux, `VOLUME /data`, `LOKALCBT_DATA_DIR=/data`, `EXPOSE 8080`), image multi-arch amd64+arm64 (`docker buildx`).
  - `SHA256SUMS.txt` untuk semua artefak.
- Code signing **opsional via secret**: bila `WINDOWS_CERT_*` ada → tanda tangani exe; bila `APPLE_*` (Developer ID + notarization) ada → sign & notarize dmg. Tanpa secret build tetap jalan; README menjelaskan SmartScreen ("More info → Run anyway") dan Gatekeeper (klik kanan → Open).

## 7c — Workflow rilis `.github/workflows/release.yml`
Dipicu tag `v*.*.*`. Job matriks: `windows-latest` (compile + Inno Setup → exe + zip), `macos-latest` (compile arm64 & x64 → `.app` → dmg), `ubuntu-latest` (tar.gz x64/arm64 + Docker multi-arch ke GHCR `ghcr.io/<owner>/lokalcbt:x.y.z`). Langkah signing bersyarat secret. Job akhir: `SHA256SUMS.txt`, GitHub Release dengan catatan dari `CHANGELOG.md`, unggah semua artefak. Tag `-rc` → pre-release. Sesuaikan juga `ci.yml` (sudah ada: `bun run check` + `bun run build`; tambah job E2E Playwright dan pasang Chromium).

## 7d — Dokumentasi (Bahasa Indonesia sederhana, langkah bernomor)
`README.md` (untuk operator sekolah; **instal ≤ 5 langkah** per OS, peringatan SmartScreen/Gatekeeper, alamat & QR siswa, backup, pemecahan masalah umum), `docs/PANDUAN-OPERATOR.md`, `docs/PANDUAN-GURU.md`, `docs/PANDUAN-PENGAWAS.md` (screenshot dari Playwright bila bisa), `docs/ARCHITECTURE.md` diperbarui. **Jangan** menulis klaim "mencegah 100% kecurangan".

## Carry-over untuk fase ini
- **C3:** hasilkan dan commit `templates/import-siswa.xlsx` + `templates/import-soal.xlsx` (skrip `tools/build/gen-templates.ts`, contoh valid; tes: diimpor tanpa error).
- **C5 (admin):** paksa ganti password admin seed saat login pertama.

## Verifikasi dan kriteria penerimaan
- **Bisa diverifikasi lokal:** `build:all` menghasilkan 5 binary; binary linux-x64 jalan di **container bersih tanpa Bun** (`docker run --rm -v … debian:bookworm-slim` bila Docker ada; jika tidak, jalankan dari folder kosong dengan `env -i`); restore backup mengembalikan data identik (tes); fallback port (tes dengan port terpakai); backup 48 terbaru (tes `fakeClock`); path traversal unduh backup ditolak (tes); `--demo` hanya mengisi DB kosong (tes); README ≤5 langkah instal.
- **Hanya bisa diverifikasi dengan remote:** tag uji `v0.1.0-rc.1` menghasilkan Release berisi exe installer, zip portabel, 2 dmg, 2 tar.gz, image Docker, SHA256SUMS. Tulis workflow serapi mungkin (validasi dengan `actionlint` bila tersedia), jalankan langkah-langkahnya secara lokal sejauh OS mengizinkan, dan **catat di PROGRESS apa yang belum terbukti**. Jangan membuat remote/push tanpa persetujuan pemilik repo.
- `bun run check` hijau; matriks authz mencakup `/api/system/*` (admin saja); ADR (mekanisme restart restore, format paket, kebijakan signing).

## Jebakan
- `dist/` ber-ukuran ~100 MB/binary; jangan commit. Jangan sertakan `data/` atau seed di binary.
- Pada Windows path memakai `\`; `import.meta.dir` dalam binary = `~BUN` (sudah ditangani di `config.ts`: gunakan `dirname(process.execPath)`).
- `VACUUM INTO` gagal bila file tujuan sudah ada — pakai nama berstempel waktu + hapus bila perlu.
- Restore saat ada sesi `open` berbahaya: tolak kecuali konfirmasi eksplisit + peringatan jumlah peserta aktif.
