# LokalCBT Ujian untuk Android

Aplikasi pendamping opsional untuk Android 8.0 ke atas. Siswa tetap dapat memakai browser biasa kecuali sekolah mengatur pembatasan browser. Semua koneksi tetap langsung ke server sekolah.

## Pakai di ruang ujian

1. Pasang APK pengujian dari artefak **Android exam browser** di GitHub Actions, atau build di bawah. APK debug untuk pengujian, bukan distribusi produksi.
2. Hubungkan perangkat ke jaringan sekolah. Masukkan alamat seperti `192.168.1.10:8080` atau pindai QR yang berisi alamat HTTP(S) server atau URL `/ujian/`. Pindai QR mengisi alamat; periksa sebelum membuka.
3. Pilih **Buka ujian** dan setujui penyematan layar Android. Aktifkan penyematan layar di perangkat jika opsi tidak muncul; penyematan dapat dilepas dengan gestur sistem. Pada perangkat terkelola, administrator perangkat dapat mengizinkan paket `id.lokalcbt.exam` untuk mode lock task.
4. Masuk, pilih ujian, masukkan token, jawab dan kirim. Berpindah dari aplikasi saat ujian aktif dilaporkan sebagai **Keluar dari browser ujian Android** di log pengawas. Pengiriman peristiwa bersifat best-effort; penghentian paksa atau perangkat mati dapat mencegah laporan. Tangkapan layar dan rekaman layar Android diblokir di halaman ujian.

Penanda user-agent: `LokalCBTExamAndroid`. Administrator server dapat menaruh penanda itu di pengaturan lanjutan `allowed_user_agent_contains` bila ingin menolak browser siswa lain. Penanda bukan autentikasi perangkat. Untuk HTTP gunakan LAN ujian terisolasi; HTTPS menggunakan sertifikat tepercaya Android. Seperti Chrome, WebView memerlukan konteks aman agar service worker dapat menyimpan halaman untuk reload offline; gangguan jaringan saat halaman ujian masih terbuka tetap ditangani antrean jawaban.

## Build dan tes

Perlu Node 22, JDK 21, Android SDK Platform 35 dan Build Tools 35.0.0.

```sh
cd apps/exam-android/capacitor
npm ci
npm run sync
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

Di emulator, arahkan ke `http://10.0.2.2:8080` bila server berjalan pada host di port 8080. Uji pinning aktif, ambil screenshot (konten ujian tidak boleh terlihat), jawab dan kirim soal, lalu ulangi dengan berpindah aplikasi setelah pinning dilepas dan periksa log pengawas. Uji pindai menggunakan QR alamat server yang ditampilkan di layar lain.
