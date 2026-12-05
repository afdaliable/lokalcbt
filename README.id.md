# LokalCBT

[English](README.md) · **Bahasa Indonesia**

> **Status:** belum ada rilis bertag (`v0.1.0` direncanakan). Tautan unduhan dan image Docker di bawah baru berfungsi setelah rilis pertama diterbitkan; sampai itu, bangun dari sumber (lihat bagian pengembang di bawah dan [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md)). Lisensi: AGPL-3.0.

LokalCBT menjalankan ujian sekolah di jaringan lokal. Setelah aplikasi dipasang, server dan perangkat siswa tidak perlu internet untuk ujian. Satu komputer sekolah menjadi server; siswa membuka ujian dari browser di perangkat masing-masing.

## Pasang di Windows

1. Dari [halaman rilis](https://github.com/afdaliable/lokalcbt/releases), unduh `LokalCBT-Setup-x.y.z.exe` dan cocokkan SHA-256 dengan `SHA256SUMS.txt`.
2. Jalankan pemasang. Jika SmartScreen muncul, pastikan sumber dan checksum benar, lalu pilih **More info → Run anyway**.
3. Buka **LokalCBT** dari Desktop atau Start Menu. Jika Firewall menanyakan izin, izinkan jaringan privat sekolah saja.
4. Isi pengaturan awal di browser server. Data tersimpan di `%ProgramData%\LokalCBT` dan tidak terhapus saat aplikasi dicopot.

**Tanpa memasang:** ekstrak `lokalcbt-windows-x64.zip` ke folder yang dapat ditulis, termasuk flashdisk, lalu buka `lokalcbt.exe`. Data berada di folder `data` di samping program. Tutup program sebelum mencabut flashdisk.

## Pasang di macOS

1. Periksa jenis prosesor di **About This Mac**: Apple Silicon memakai `arm64`, Intel memakai `x64`. Unduh DMG yang sesuai dan cocokkan SHA-256.
2. Buka DMG dan salin **LokalCBT.app** ke **Applications**.
3. Buka aplikasi. Jika Gatekeeper menolak paket yang sumber dan checksumnya sudah diperiksa, coba klik kanan → **Open**; pada macOS yang lebih baru gunakan **System Settings → Privacy & Security → Open Anyway**.
4. Isi pengaturan awal di browser server. Data tersimpan di `~/Library/Application Support/LokalCBT`.

## Pasang di Linux (systemd)

1. Unduh `lokalcbt-linux-x64.tar.gz` atau `lokalcbt-linux-arm64.tar.gz` sesuai prosesor, lalu cocokkan SHA-256.
2. Ekstrak paket, buka terminal di folder hasil ekstrak, lalu jalankan `sudo ./install.sh`.
3. Jalankan `journalctl -u lokalcbt -n 40` untuk melihat port dan alamat server. Buka alamat server tersebut di browser dan selesaikan pengaturan awal. Data tersimpan di `/var/lib/lokalcbt`.

Untuk menjalankan tanpa layanan, dari folder hasil ekstrak jalankan `./lokalcbt`; data berada di folder `data` di samping program. `sudo ./uninstall.sh` mencopot layanan dan program tanpa menghapus data.

## Pasang dengan Docker (opsional)

1. Tarik image `ghcr.io/afdaliable/lokalcbt:x.y.z` sesuai tag rilis (amd64 dan arm64). Jika registry meminta login, gunakan akun yang mempunyai akses paket.
2. Jalankan perintah ini, dengan mengganti `x.y.z`:

   ```sh
   docker run -d --name lokalcbt --restart unless-stopped -p 8080:8080 \
     -v lokalcbt-data:/data ghcr.io/afdaliable/lokalcbt:x.y.z
   ```

3. Buka `http://localhost:8080/` di server dan isi pengaturan awal. Bagikan alamat IP **server host**, bukan IP di dalam kontainer.

## Buka ujian, cadangkan data, dan atasi masalah

1. Sambungkan komputer server dan perangkat siswa ke jaringan sekolah yang sama. Buka **Sistem → Alamat ujian siswa** dan cetak QR atau tulis alamat `http://IP-SERVER:PORT/ujian/` di papan. Coba dari satu perangkat siswa sebelum ujian.
2. Di **Sistem**, klik **Buat cadangan sekarang** lalu **Unduh ZIP + media**. Simpan salinan di perangkat lain yang aman. Cadangan otomatis berjalan setiap 30 menit saat sesi terbuka dan setiap 24 jam di luar sesi.
3. Untuk pemulihan, tunggu sesi selesai. Di **Sistem**, pilih ZIP, ketik `RESTORE`, lalu setujui konfirmasi. Server dikelola layanan Linux, pembungkus macOS, atau Docker dengan kebijakan restart akan menyala kembali. Jika menjalankan binary langsung, buka kembali LokalCBT lalu muat ulang halaman di browser.
4. Jika siswa tidak bisa membuka alamat, pastikan mereka tidak memakai jaringan tamu yang memisahkan perangkat, gunakan IP jaringan sekolah, periksa firewall privat, dan lihat port yang tercetak di terminal atau halaman **Sistem**. Jika browser server tidak terbuka, ketik `http://localhost:8080/` atau ganti port dengan yang tercetak.
5. Jika IP/port berubah, cetak ulang QR. Jangan terbitkan port ujian ke internet. Untuk pembatasan browser siswa dan pemecahan masalah lanjutan, lihat [Panduan Operator](docs/PANDUAN-OPERATOR.md).

Panduan: [Operator](docs/PANDUAN-OPERATOR.md) · [Guru](docs/PANDUAN-GURU.md) · [Pengawas](docs/PANDUAN-PENGAWAS.md). Template: [siswa](templates/import-siswa.xlsx) · [soal](templates/import-soal.xlsx).

Untuk pengembang: Bun **1.4.5 atau lebih baru**, `bun install --frozen-lockfile`, `bun run check`, dan `bun run build`. `bun run build:all` menyiapkan lima binary; `bun run package` menghasilkan paket OS host di `dist/release/`. Lihat [arsitektur](docs/ARCHITECTURE.md), [panduan kontributor](CONTRIBUTING.md), [kebijakan keamanan](SECURITY.md) dan [catatan perubahan](CHANGELOG.md).
