# Decisions (ADR)

## ADR-001 — Lisensi AGPL-3.0
- Konteks: pihak lain bisa menjual versi hosted tanpa berbagi kode.
- Keputusan: AGPL-3.0-only. Pemilik repo boleh menggantinya ke MIT nanti.
- Konsekuensi: modifikasi yang dilayankan lewat jaringan wajib dibuka.

## ADR-002 — Embed SPA lewat generated module
- Konteks: binary harus mandiri tanpa folder `dist` di samping.
- Keputusan: `tools/build/build.ts` membuat `apps/server/src/embedded.gen.ts` (import `with { type: "file" }`) saat compile, lalu mengembalikan stub. Saat dev, aset dibaca dari `apps/*/dist`.
- Konsekuensi: diverifikasi dengan menjalankan binary dari folder kosong setelah `dist` dipindah. Lintas target (5 OS) berhasil di Bun 1.1.33.

## ADR-003 — Vite 6 + React 18
- Konteks: Node lokal 20.13 tidak memenuhi Vite 7/8 (`^20.19`).
- Keputusan: pin Vite 6, React 18 (sesuai spesifikasi). Build dijalankan `bunx --bun vite`.

## ADR-004 — Kolom dan indeks di luar Bagian 6
- `exam_sessions.previous_token` (masa tenggang token lama 2 menit), `exams.passing_score` (KKM, default 75), `settings.created_at/updated_at`.
- Tanpa `updated_at`: `exam_items`, `answers`, `attempt_events`, `audit_log`, `login_sessions` (append/upsert murni; `answers` punya `server_ts`).
- `users.username` dan `classes.name` unik hanya untuk baris non-terhapus (partial unique index) agar soft delete tidak memblokir import ulang. Username dinormalisasi (trim + lowercase) di satu fungsi bersama (`normalizeUsername`).
- `PRAGMA foreign_keys=ON` dipasang di setiap koneksi (tes membaca balik keempat pragma).

## ADR-005 — Migrasi di-inline ke TypeScript
- Konteks: `migrate()` Drizzle membaca folder dari disk, tidak ada di binary.
- Keputusan: `tools/build/gen-migrations.ts` mengubah `migrations/*.sql` menjadi `migrations.gen.ts` (di-commit); migrator sendiri mencatat tag di tabel `_migrations`, tiap migrasi dalam satu transaksi. Jalankan skrip itu setelah `drizzle-kit generate`.

## ADR-006 — Biaya argon2id
- Konteks: 300 hash harus < 3 detik di mini PC; 500 login bersamaan harus muat di RAM.
- Keputusan: staf/admin `m=19456 KiB, t=2` (batas bawah OWASP); siswa `m=4096 KiB, t=1` (password awal acak 6 karakter dan memang dicetak di kartu). Format hash menyimpan parameternya, jadi verifikasi tetap jalan jika diubah.
- Ukur: 300 hash paralel siswa ≈ 0,18 s (16 core); staf-cost ≈ 1,6 s.

## ADR-007 — SheetJS dari tarball resmi, Zod 4
- `xlsx` di npm (0.18.5) punya CVE prototype-pollution/ReDoS; dipakai build 0.20.3 dari `cdn.sheetjs.com` (dipasang sekali; runtime tetap offline).
- Zod terpasang versi 4 (terbaru); API yang dipakai kompatibel.

## ADR-008 — CSRF memakai Host, bukan port tetap
- Origin dibandingkan dengan header `Host` permintaan agar proxy dev Vite (5173) dan binary (8080) sama-sama jalan.

## ADR-009 — Import siswa tanpa state server
- Pratinjau dan commit mengunggah file yang sama; server mem-parse ulang. Commit hanya memasukkan baris valid (error/duplikat dilewati dan dilaporkan), dalam satu transaksi.

## ADR-010 — Format Excel bank soal dan referensi media
- Satu sheet per tipe (`PG`, `PG Kompleks`, `Benar-Salah`, `Menjodohkan`, `Isian`, `Uraian`) + sheet `Stimulus` (Judul, Isi). Opsi di kolom A–H (maks 8), kunci berupa huruf, `Benar-Salah` memakai `B,S`, `Menjodohkan` memakai `1=2;2=1`, isian dipisah `|`.
- Media di teks ditulis `![](media:<nama-file>)` / `[audio](media:<nama-file>)`; di ZIP file ada di `media/`. Saat import nama file diganti id media (dedupe sha256); saat export id diganti `<sha256>.<ext>`.
- ID opsi dinormalisasi saat import (huruf a–h, `s1..`, `l1../r1..`). Round-trip identik secara semantik (urutan antar-tipe mengikuti urutan sheet, bukan waktu pembuatan).
- Tes round-trip membandingkan bank dengan posisi opsi/kunci (bukan ID) dan sha256 media.
- Fase 6 menambahkan kolom opsional `Pembahasan` di akhir setiap sheet soal; referensi media mengikuti aturan ZIP yang sama. Workbook lama tetap dapat diimpor tanpa kolom ini.

## ADR-011 — Markdown terbatas dibuat sendiri, bukan library
- `renderMarkdown` (di `packages/shared`) meng-escape seluruh input lebih dulu, baru mengubah pola allowlist (bold, italic, kode, daftar, gambar/audio `media:`, `$math$`). Tidak ada tag/atribut dari pengguna; rumus dirender KaTeX di client (lazy, hanya jika ada `$`).
- Dipilih daripada marked/markdown-it + sanitizer agar bundle kecil dan tanpa permukaan XSS. Ada tes XSS.

## ADR-012 — Media
- Tipe ditentukan dari magic bytes (bukan ekstensi/Content-Type), maks 5 MB, simpan `data/media/<sha256>`. SVG disanitasi (hapus script/foreignObject/on*/href berbahaya) dan disajikan dengan CSP `sandbox`. `GET /media/:key` menerima id atau sha256, butuh login, `immutable`.

## ADR-013 — Urutan soal dan opsi deterministik
- Pengacakan memakai hash FNV-1a atas string seed, PRNG Mulberry32, dan Fisher–Yates. Seed opsi diturunkan dari `seed:questionId`; menambah soal tidak mengubah urutan opsi soal lain. Untuk menjodohkan, hanya kolom kanan yang diacak.
- Aturan acak diterapkan berurutan tanpa pengulangan soal. Jika kandidat kurang, ambil semua yang tersedia dan kembalikan jumlah yang diminta dan yang tersedia per aturan.
- Soal dengan stimulus yang sama dijadikan satu blok; urutan soal di dalam blok mengikuti input, termasuk saat opsi acak soal dimatikan. Untuk mode acak, input kelompok adalah urutan bank soal.

## ADR-014 — Alfabet token ujian
- Rencana Fase 3 merujuk ke `TOKEN_ALPHABET` yang juga berisi angka. Gunakan hanya bagian huruf dari alfabet tersebut saat menghasilkan token, sesuai PROMPT §7.5 (enam huruf kapital tanpa huruf ambigu).

## ADR-015 — Arsip dan urutan soal
- Daftar, hitungan, tag, dan ekspor bank hanya memuat soal aktif secara default; `?archived=true` menampilkan arsip pada daftar soal dan tag. Soal arsip masih dapat dibuka dan dapat dipulihkan ke urutan asal; memindahkan soal menukar posisinya dengan tetangga aktif. Soal baru, duplikat, dan impor ditambahkan di akhir.
- Saat migrasi, urutan awal per bank mengikuti `created_at, id`. Ekspor tetap menggunakan satu sheet per tipe, dengan urutan bank di dalam tiap sheet.

## ADR-016 — Nama master dan inventaris media
- Ruang dan mapel yang sudah terlanjur bernama sama tidak diubah oleh migrasi. API memeriksa nama aktif dalam transaksi tulis agar POST/PATCH tidak menambah duplikat.
- Inventaris dan penghapusan media khusus admin karena media dideduplikasi lintas bank dan rincian referensi mencakup bank milik guru lain. Unggah tetap tersedia bagi guru. Referensi yang masih tersimpan, termasuk soal arsip dan data hapus lunak, memblokir penghapusan media.

## ADR-017 — Penyusunan dan pratinjau ujian
- Admin dapat mengelola semua ujian, tetapi perubahan soal pada ujian milik guru tetap memakai akses bank penulis ujian tersebut. Duplikat dimiliki pembuat salinan dan berstatus draf. Arsip bersifat terminal; DELETE juga dapat membuang draf tanpa menghapus data.
- Pratinjau memakai seed baru tanpa membuat attempt, membaca soal aktif, dan membentuk paket dari daftar field yang diizinkan. Stimulus harus berasal dari bank soal yang sama. Teks petunjuk ujian ikut dilindungi oleh pengecekan referensi media.
- Hitung kandidat per aturan tanpa mengurangi tumpang tindih dengan aturan lain. Seleksi acak tetap menghindari duplikat lintas aturan; apabila pengacakan urutan soal mati, hasil pemilihan ditampilkan sesuai urutan bank dengan blok stimulus.

## ADR-018 — Penjadwal dan penutupan sesi
- Guru mengelola sesi untuk ujian miliknya; admin mengelola semua. Pengawas dapat membaca dan menjalankan aksi sesi. Pemilihan peserta saat PATCH mengganti daftar peserta, dengan peserta eksplisit ditambahkan setelah pengecualian kelas; baris peserta yang tetap dipilih dipertahankan.
- Saat server kembali hidup, sesi terjadwal yang sudah melewati akhir plus masa tenggang langsung ditutup. Sesi yang masih berjalan hanya dirotasi sekali, bukan memainkan ulang semua rotasi yang terlewat. Penutupan manual dan otomatis memakai jalur yang sama.
- Tutup sesi terakhir siswa: masa berlaku login yang masih aktif diatur ke waktu penutupan + satu jam; login kedaluwarsa atau dicabut tidak dihidupkan kembali. Batas awal login tetap 12 jam. Opsi menghapus kata sandi awal berlaku jika aktif saat sesi pertama siswa ditutup.

## ADR-019 — Data pendukung editor ujian dan sesi
- Pratinjau editor mengirim rancangan belum tersimpan ke builder paket siswa yang sama dengan pratinjau ujian tersimpan; tidak menyimpan data dan tidak memuat kunci. Rute editor staf memakai `/ujian-admin` sehingga `/ujian/` tetap khusus siswa.
- Formulir sesi admin/guru memakai proyeksi kelas, siswa aktif, dan zona waktu sekolah; daftar pengguna dan pengaturan penuh tetap khusus admin. UI mengonversi jadwal lokal sekolah ke epoch UTC.

## ADR-020 — Service Worker kustom, IP klien socket, dan paksa ganti password siswa
- Service Worker `/ujian/sw.js` dibangkitkan langsung oleh plugin Vite ringan (~80 baris) tanpa Workbox agar tidak menambah dependensi build maupun ukuran precache; chunk & font KaTeX dikecualikan dari precache awal dan dimuat malas saat soal mengandung matematika.
- Penyelesaian IP klien (`resolveClientIp`) membaca alamat socket Bun secara default (`trustProxy = false`); header `X-Forwarded-For` hanya dipercaya jika reverse proxy diaktifkan secara eksplisit agar rate limit login per-IP tidak bisa dipalsukan.
- Respons `/api/auth/login` dan `/api/auth/me` menyertakan `requiresPasswordChange`: untuk siswa bernilai `mustChangePassword && settings.forcePasswordChange` (default `false`), sedangkan staf tetap mengikuti `mustChangePassword`. Ganti password mempertahankan `deviceId` sesi login aktif.

## ADR-021 — Otorisasi monitoring dan berita acara
- Endpoint monitoring baru dapat diakses admin/guru di semua sesi, serta pengawas di seluruh sesi terjadwal/terbuka tanpa penetapan ruang. Siswa tidak dapat mengaksesnya. Penutupan mengakhiri stream pengawas; simpan/cetak berita acara sebelum menutup atau gunakan akun admin/guru setelahnya. Rute pengelolaan sesi Fase 3 tetap mengikuti cakupan pemilik ujian untuk guru.
- Simpan satu berita acara per sesi dalam `session_minutes`; kehadiran selalu dihitung dari attempt, bukan isian manual. `session_messages` menyimpan pesan sesi/peserta agar tetap tersedia setelah restart; heartbeat membawa pesan terbaru yang berlaku untuk peserta.
- Satu pembacaan agregat per sesi aktif per detik dibagi semua pelanggan SSE; koneksi baru mendapat snapshot utuh. Penutupan otomatis menunggu tenggat attempt yang diperpanjang beserta grace period; penutupan manual tetap berlaku langsung.
- Jeda batch outbox aktif dipersingkat dari 2 menjadi 1,5 detik agar penulisan SQLite dan penggabungan SSE tetap muat dalam target progres 3 detik; penghapusan outbox tetap berdasarkan ACK.

## ADR-022 — Penilaian kosong, publikasi hasil, dan analisis
- Semua soal dalam paket menyumbangkan poin maksimal. Jawaban objektif yang belum pernah dikirim dihitung nol tanpa membuat baris tambahan; uraian kosong dibuat sebagai baris bernilai `NULL` agar bisa dikoreksi atau dinilai nol lewat finalisasi paksa. Jawaban yang datang saat masa tenggang dinilai ulang bersama transaksi BatchWriter; koreksi lama dibatalkan jika isi uraian berubah. Sweeper juga memberi nilai pada submit lama yang masih `pending`.
- Skor ditampilkan bila `show_score_after` dan status `auto_done` atau `final`. Pengaturan pembahasan untuk ujian baru default nonaktif. Pembahasan dirilis setelah sesi ditutup, tidak ada sesi ujian yang sama yang masih terbuka, dan kesempatan mengirim jawaban pada sesi tersebut berakhir. Sesuai protokol, server membatasi masa tenggang menjadi 60 detik setelah submit; cek timestamp jawaban tetap berlaku.
- Analisis memakai attempt yang sudah dinilai. Kelompok atas/bawah berukuran `ceil(0.27N)`, minimal satu, diurutkan menurut skor mentah lalu ID attempt. Untuk paket acak, soal yang tidak diterima tidak masuk penyebut; D tidak dihitung bila salah satu kelompok tidak pernah menerima soal. Reliabilitas tidak dihitung untuk set soal berbeda: KR-20 memakai varian jumlah jawaban benar (poin dikonversi ke 0/1), sedangkan Cronbach α memakai varian poin.
- Urutan rekomendasi: D negatif → Buang; D ≥ 0,4 → Pertahankan; D ≥ 0,2 dengan p 0,3–0,7 dan tanpa pengecoh mati → Pertahankan; sisanya Revisi. Pengecoh mati adalah opsi salah yang dipilih kurang dari 5%; baris kosong bukan pengecoh. Jika D belum tersedia, rekomendasi tidak ditampilkan.

## ADR-024 — Pulihkan pada startup setelah keluar dengan kode 75
- Restore menolak cadangan tidak valid serta membutuhkan konfirmasi tambahan dengan jumlah peserta aktif saat ada sesi terbuka. ZIP berisi SQLite dan media yang diverifikasi SHA-256; unggahan DB saja mempertahankan folder media.
- Server menyiapkan file pada filesystem yang sama, menutup alur tulis dan membuat cadangan pengaman sebelum menandai restore siap. Saat mulai lagi, proses menggeser DB dan media sebelum membuka SQLite; penggeseran yang terputus dilanjutkan pada startup berikutnya.
- systemd dan launcher macOS memulai ulang, begitu pula Docker dengan kebijakan restart. Peluncuran binary langsung (termasuk shortcut Windows) mencetak petunjuk untuk membuka ulang.

## ADR-025 — Format paket per OS dan versi rilis
- Inno Setup + ZIP Windows, APP dalam DMG untuk masing-masing arsitektur macOS, dua tar.gz Linux dengan unit systemd, dan satu image Docker berarsitektur ganda. Paket membawa binary mandiri tanpa data sekolah atau media yang sudah terpasang. Uninstall mempertahankan data.
- Tag harus cocok dengan versi root `package.json` (akhiran `-rc` boleh) dan entri changelog. Paket dan manifest SHA-256 dilampirkan ke GitHub Release; image tetap di GHCR dengan tag yang sama tanpa awalan `v`.

## ADR-026 — Signing tidak diperlukan untuk menguji paket
- Jika semua secret Windows tersedia, SignTool menandatangani binary dan pemasang. Jika semua secret Apple tersedia, Developer ID menandatangani APP dan DMG, lalu DMG dinotariskan dan tiket ditempel. Kredensial parsial menghentikan job agar tidak diam-diam menerbitkan paket unsigned.
- Tanpa secret, proses membuat paket tanpa tanda tangan. Petunjuk SmartScreen/Gatekeeper menyarankan memeriksa sumber dan checksum terlebih dahulu. Paket Linux dan checksum diterbitkan tanpa skema signing tambahan.

## ADR-023 — CSP binary dan verifikasi browser
- CSP membatasi skrip dan koneksi ke origin sendiri, serta gambar dan font ke aset lokal atau data URI hasil build. KaTeX memakai atribut gaya; CSS cetak mendapat hash dari isi persis yang dikirim, bukan izin inline global.
- axe berjalan sebagai dependensi pengujian Playwright saja. Bahasa sekolah menjadi fallback; preferensi perangkat disimpan lokal agar klien siswa tetap dapat memilih bahasa secara offline.

## ADR-027 — Impor pilihan ganda dari Word
- Konteks: guru membutuhkan impor Word secara lokal dengan pratinjau yang sama seperti Excel.
- Keputusan: gunakan Mammoth hanya pada server untuk mengekstrak paragraf dan gambar dari DOCX. Parser murni membaca nomor soal, opsi, kunci, poin, tag, dan judul stimulus. `Stimulus: Judul | Isi` mendefinisikan stimulus dan `Stimulus: Judul` merujuknya. Pertahankan rumus yang ditulis sebagai Markdown matematika.
- Konsekuensi: hanya pilihan ganda tunggal dan format tekstual templat yang didukung; rumus Word asli tidak dikonversi. Batasi isi ZIP sebelum ekstraksi dan simpan hanya gambar dari soal valid saat commit.

## ADR-028 — Pertukaran bank soal lewat paket lokal
- Konteks: sekolah perlu berbagi bank aktif termasuk kunci dan media tanpa layanan internet atau membagikan data siswa.
- Keputusan: format ZIP v1 berisi manifest, bank JSON dan media beralamat SHA-256. Gunakan ID portabel yang diturunkan dari isi dan nomor kemunculan untuk soal/stimulus identik, lalu petakan ke ID lokal saat impor. Impor membuat bank baru milik pengimpor, menolak hash bank yang telah diimpor dan masih aktif untuk pemilik tersebut, serta mencocokkan mapel lokal berdasarkan kode dan nama tanpa mengubah data master. Simpan metadata mapel paket untuk ekspor kembali jika belum ada pasangan lokal.
- Konsekuensi: checksum mendeteksi kerusakan, bukan identitas penerbit. Versi tak dikenal ditolak; pembaca berikutnya harus tetap mendukung v1 atau menambah migrasi eksplisit. File berisi kunci dan harus dibagikan hanya kepada staf yang berhak.

## ADR-029 — Pendamping ujian Android dengan Capacitor
- Konteks: sekolah dapat memilih pembungkus ujian di Android tanpa mengubah cara browser biasa mengikuti ujian atau mendistribusikan server.
- Keputusan: layar masukan alamat lokal Capacitor mendukung QR lewat ZXing. Jalankan halaman ujian LAN di WebView terpisah tanpa jembatan native, batasi navigasi ke origin server, tambahkan penanda UA `LokalCBTExamAndroid`, dan aktifkan Android screen pinning serta `FLAG_SECURE`. Gunakan mesin sinkronisasi ujian yang ada untuk melaporkan jeda aktivitas Android.
- Konsekuensi: penguncian dikelola Android (screen pinning dapat ditolak atau diakhiri; lock task penuh memerlukan perangkat terkelola). HTTP LAN tidak terenkripsi; gunakan jaringan ujian khusus atau HTTPS dengan sertifikat yang dipercaya perangkat. Tidak ada dependensi atau perubahan instalasi server untuk sekolah yang tidak memakai APK.

## ADR-030 — Rancangan hub opsional (disetujui pemilik, 2026-12-05; belum diimplementasi)

- **Konteks:** sekolah dapat memilih mencadangkan hasil terbit dan menerima bank soal pilihan dari hub saat internet tersedia. Hub bukan host ujian, layanan login siswa, atau syarat untuk fungsi LAN.
- **Identitas dan autentikasi:** tenant adalah satu sekolah dengan ID acak yang diterbitkan saat admin memasangkan instalasi secara eksplisit. Server lokal memiliki ID instalasi dan pasangan kunci sendiri; registrasi memakai token sekali pakai, TLS wajib, lalu identitas instalasi dengan token singkat terikat tenant dan cakupan `results:write` / `banks:read`. Admin dapat merotasi dan mencabut setiap instalasi; jangan mengandalkan alamat IP atau domain sekolah sebagai identitas. Pisahkan otorisasi dan penyimpanan antar tenant.
- **Arah dan konflik:** unggah hanya hasil final yang dipilih sekolah. Identitas logis adalah tenant + instalasi + ID hasil yang opak. Kirim revisi monoton dan kunci idempotensi; revisi lama tidak boleh menimpa yang baru, dan isi berbeda pada revisi sama menjadi konflik untuk ditinjau. Hub tidak pernah mengubah nilai lokal. Unduh bank versi tak berubah sebagai paket `.lokalcbt`; verifikasi integritas, tinjau dan buat bank lokal melalui alur impor. Versi baru tidak menimpa soal lokal atau ujian aktif.
- **Privasi:** versi pertama hanya mengirim pseudonim siswa per tenant/instalasi (HMAC dengan kunci yang tidak keluar dari sekolah), referensi ujian opak, nilai final dan status. Jangan kirim nama, NIS/NISN, username, kelas, alamat IP siswa, jawaban mentah, atau data perangkat. Admin melihat contoh payload, memilih data dan retensi sebelum aktif. Usulkan retensi hub 90 hari yang dapat dipendekkan, penghapusan tenant atas permintaan, dan audit akses tanpa salinan payload.
- **Offline, kuota, pembatalan:** default mati, tanpa koneksi keluar sampai izin admin. Worker memakai antrean persisten terpisah dari jawaban, menghapus hanya setelah ACK ber-ID, mengulang timeout/5xx dengan backoff dan jitter, menghormati `Retry-After` untuk 429, dan tampilkan konflik/4xx untuk tindakan admin. Usulkan batas awal 1.000 tugas atau 50 MiB antrean per instalasi, 10 MiB hasil/hari per tenant, serta batas paket 64 MiB. Jika kuota habis, hentikan sinkron dan beri peringatan tanpa membuang data lokal. Admin dapat menjeda, membatalkan item belum dikirim, mencabut akses, dan menghapus antrean lokal; penghapusan yang sudah diunggah menggunakan alur hub terpisah dan diaudit.
- **Konsekuensi dan tindak lanjut:** tidak ada kode, koneksi, atau perubahan konfigurasi pada tahap desain. Setelah pemilik menyetujui cakupan, privasi, retensi, dan kuota, pecah menjadi kontrak/otorisasi hub, worker hasil, unduhan bank dengan tinjauan admin, dan uji pemulihan/isolasi tenant. Tidak boleh mengganggu penilaian, ekspor lokal, atau ujian offline saat hub mati.

## ADR-031 — Muat ulang ujian di LAN HTTP tanpa Service Worker
- Konteks: browser hanya menyediakan Service Worker dan Cache Storage di konteks aman (HTTPS atau localhost). Di LAN HTTP, muat ulang tab saat server tak terjangkau menghasilkan halaman galat browser; cache HTTP biasa tidak menyajikan dokumen saat koneksi ditolak, sehingga fallback app shell tanpa konteks aman tidak dapat diandalkan.
- Keputusan: pertahankan HTTP sebagai bawaan. Pada origin tidak aman, klien siswa memasang `beforeunload` selama ujian dan selama pengumpulan masih antre, serta menampilkan peringatan saat status sambungan offline. Jawaban tetap di IndexedDB; setelah server kembali, membuka `/ujian/` melanjutkan attempt dan mengirim outbox. Sekolah yang membutuhkan reload offline penuh menyajikan ujian lewat HTTPS dengan sertifikat yang dipercaya perangkat. `e2e/lan-http.spec.ts` memetakan nama host non-localhost ke 127.0.0.1 untuk menguji jalur ini.
- Konsekuensi: konfirmasi browser dapat diabaikan siswa dan tidak tersedia di semua WebView; ini mengurangi, bukan menghilangkan, kehilangan tampilan ujian. Proxy TLS di depan server membuat semua siswa terlihat dari IP proxy untuk batas login per IP sampai ada opsi tepercaya untuk `X-Forwarded-For` atau TLS bawaan.
