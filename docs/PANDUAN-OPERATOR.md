# Panduan operator

English: [Operator guide](OPERATOR-GUIDE.md).

## Siapkan sekolah

1. Ikuti [langkah pemasangan](../README.id.md). Isi nama sekolah, zona waktu yang sesuai, dan akun admin. Jangan bagikan password admin.
2. Buka **Siswa → Import Excel**. Unduh [template siswa](../templates/import-siswa.xlsx), ganti baris contoh, unggah file, periksa kesalahan pratinjau, lalu impor. Pertahankan judul kolom.
3. Buka **Guru & Pengawas** untuk membuat akun staf dan bagikan password awal secara pribadi. Isi **Ruang** dan **Mapel**.
4. Cetak kartu peserta dari **Siswa**. Simpan kartu dengan aman; beberapa kartu berisi password awal.

## Sebelum ujian

1. Minta guru menandai paket ujian **Siap**. Buka **Sesi → Jadwalkan sesi**, pilih ujian dan kelas, periksa zona waktu, pilih ruang, dan simpan.
2. Di **Sistem**, cetak QR dan alamat siswa. Jika ada lebih dari satu alamat IP, pilih yang dapat diakses dari jaringan sekolah. Coba halaman ujian pada perangkat siswa.
3. Di **Pengaturan**, periksa rotasi token bawaan, kebijakan perangkat ganda, password siswa, ambang peristiwa, dan batas media. Rotasi bawaan berlaku untuk sesi baru. Ubah User-Agent hanya bila sekolah menetapkan browser tertentu; ini bukan pengganti pengawasan.
4. Buat cadangan ZIP sebelum ujian penting. Biarkan pemeriksaan pembaruan mati jika server tidak memiliki internet. Jika diaktifkan, fitur ini hanya menampilkan pemberitahuan dan tidak memasang apa pun.

![Halaman Sistem dengan QR, informasi server, dan cadangan](screenshots/sistem-operator.png)

## Cadangkan dan pulihkan

1. Buka **Sistem → Buat cadangan sekarang → Unduh ZIP + media**. Simpan ZIP di perangkat terpisah dan batasi siapa yang dapat membukanya. Nama cadangan memakai waktu UTC.
2. Server menyimpan 48 cadangan terbaru. Cadangan berisi data sensitif; jangan kirim ZIP ke grup umum. Batas satu cadangan di antarmuka adalah 256 MB.
3. Pulihkan hanya saat tidak ada ujian berlangsung. Pilih ZIP (database dan media), atau DB jika media yang sesuai masih ada. Ketik `RESTORE`, lalu setujui konfirmasi. Bila ada sesi terbuka, peringatan menunjukkan jumlah peserta aktif dan meminta persetujuan tambahan. Jangan lanjutkan jika peserta masih bekerja.
4. Tunggu halaman dimuat ulang otomatis. Jika server dijalankan manual, buka kembali LokalCBT lalu muat ulang halaman di browser. Periksa kelas, bank soal, serta media. Jika pemulihan gagal, periksa ruang disk dan log, lalu gunakan cadangan yang sesuai versi aplikasi.

## Periksa masalah umum

1. **Siswa tidak terhubung:** samakan jaringan Wi-Fi; periksa isolasi perangkat pada hotspot, IP yang dibagikan, dan izin firewall privat.
2. **Port berubah:** lihat terminal atau **Sistem**. Mulai ulang untuk menerapkan perubahan port di **Pengaturan**. Jika port diatur oleh argumen peluncuran atau `PORT`, nilai tersebut menang.
3. **Log dan kapasitas:** lihat **Sistem** untuk ruang disk/RAM; log ada di `logs/` dalam folder data (hingga lima file). Untuk Linux systemd jalankan pula `journalctl -u lokalcbt -n 50`.
4. **Latihan offline:** jalankan binary dengan `--demo --data-dir folder-demo` pada folder kosong. Masuk sebagai `admin` dengan password `admin12345`, lalu ganti password saat diminta. Jangan gunakan folder demo untuk ujian sungguhan.
