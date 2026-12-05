# Changelog

Perubahan penting LokalCBT dicatat di sini. Format mengikuti [Keep a Changelog](https://keepachangelog.com/id/1.1.0/); versi mengikuti [Semantic Versioning](https://semver.org/lang/id/).

## [Unreleased]

### Diubah
- Di LAN HTTP (tanpa Service Worker), halaman ujian meminta konfirmasi sebelum dimuat ulang atau ditutup dan memperingatkan siswa saat server tak terjangkau; E2E baru menguji reload saat server mati pada origin non-localhost.

## [0.1.0] - 2026-12-05

### Ditambahkan
- Pemasangan offline dengan binary mandiri dan paket untuk Windows, macOS, Linux, serta Docker.
- Halaman Sistem dan Pengaturan: alamat dan QR ujian, pemantauan server, pencadangan terjadwal, unduh, dan pemulihan.
- Mode demo dengan 300 siswa, 90 soal, dua ujian siap pakai, dan satu sesi terjadwal.
- Template Excel impor siswa dan soal, serta panduan untuk operator, guru, dan pengawas.
- Pemeriksaan pembaruan opsional, tanpa telemetri maupun pemasangan otomatis.
- Impor soal pilihan ganda dari Word (.docx), pertukaran bank soal lewat paket `.lokalcbt`, dan aplikasi pendamping Android (APK debug).
- Berkas open source: lisensi AGPL-3.0, README dwibahasa, panduan kontributor, kebijakan keamanan, kode etik, template issue/PR, referensi API otomatis, panduan pengembangan dan deployment, serta `THIRD-PARTY-NOTICES.md`.
