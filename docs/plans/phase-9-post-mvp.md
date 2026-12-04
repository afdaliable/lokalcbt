# Fase 9 — Pasca-MVP (kerjakan HANYA jika Fase 0–8 selesai)

Satu butir per kali, **masing-masing diawali ADR** (konteks → keputusan → konsekuensi) sebelum kode. Urutan di bawah = rekomendasi, bukan keharusan. Semua tetap tunduk pada larangan di `README.md` (tanpa kunci ke client siswa, tanpa dependensi berat tanpa ADR, offline-first).

## 9.1 Import soal dari Word (.docx)
- Pakai `mammoth` (ADR dependensi). Konvensi dokumen: nomor soal `1.`, opsi `A.`–`E.`, baris `Kunci: B`, opsional `Poin:`/`Tag:`/`Stimulus:`; gambar tertanam diekstrak jadi media (`storeMedia`), rumus `$...$` dipertahankan bila ditulis demikian.
- Parser **murni** di `packages/shared` (teks terstruktur → `QuestionDraft[]`) dengan tes tabel-driven; layer server hanya ekstraksi + pratinjau/commit memakai alur & UI import yang sama dengan Excel (error per soal). Template `.docx` contoh di `templates/`.
- Penerimaan: dokumen contoh 40 soal diimport benar; kesalahan format dilaporkan per nomor soal.

## 9.2 Bank soal publik: paket `.lokalcbt`
- Format = ZIP berisi `manifest.json` (versi format, nama, mapel, jumlah soal, hash), `bank.json` (soal/stimulus dengan **kunci**, ID stabil), `media/`. Export/import antar sekolah; versi format & kompatibilitas mundur; deteksi duplikat (hash isi); tanda tangan/hash integritas (bukan keamanan penuh). Jangan menautkan ke internet; berbagi lewat file.
- Penerimaan: export→import di server lain identik; paket rusak ditolak jelas.

## 9.3 Aplikasi Android "exam browser" pendamping
- Capacitor (ADR): WebView memuat `http://<server>:<port>/ujian/`, **screen pinning/kiosk**, kirim user-agent khusus (cocok dengan `allowed_user_agent_contains`), layar input alamat server (scan QR), blokir screenshot (`FLAG_SECURE`), deteksi keluar aplikasi → kirim event. Repo/folder terpisah (`apps/exam-android`), build CI Android.
- Penerimaan: APK terpasang di perangkat uji, ujian penuh berjalan, keluar-aplikasi tercatat di monitor pengawas.

## 9.4 Sinkronisasi opsional ke server cloud (hub)
- **Rancang dulu dalam ADR sebelum satu baris kode:** model identitas sekolah/tenant, apa yang disinkron (unggah hasil/nilai; unduh bank soal), arah & konflik, autentikasi server↔hub, privasi data siswa (PII minim/pseudonim), perilaku offline (antrean + retry seperti outbox), kuota, pembatalan. Tetap **opt-in dan mati default**; aplikasi harus 100% berfungsi tanpa hub.
- Penerimaan fase desain: ADR disetujui pemilik repo; fase implementasi dipecah lagi setelahnya.

Di luar cakupan (jangan dikerjakan tanpa keputusan baru): proctoring kamera/AI, pembayaran/lisensi, multi-sekolah SaaS.
