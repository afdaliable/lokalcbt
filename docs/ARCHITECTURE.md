# Arsitektur

Satu proses melayani API Hono, dua SPA terembed (`/` untuk staf dan `/ujian/` untuk siswa), dan SQLite dengan WAL. Binary membawa runtime dan migrasi; komputer sekolah tidak perlu memasang Bun. Saat pengembangan saja server boleh membaca aset hasil build dari disk.

## Runtime dan data

1. `apps/server/src/config.ts` memilih folder data dari `--data-dir`, `LOKALCBT_DATA_DIR`, atau folder `data` di samping binary. Port dipilih dari `--port`, `PORT`, `config.json`, lalu 8080. Jika port dipakai, server mencoba 8081–8090. Server mencetak alamat IPv4 dan QR ujian; admin bisa mencetaknya kembali dari **Sistem**.
2. `lokalcbt.db` menyimpan data sekolah. `media/` menyimpan file menurut SHA-256. `logs/` menyimpan lima log berputar hingga 5 MB per file. `backups/` menyimpan salinan SQLite dan ZIP berisi database beserta media.
3. Jawaban tetap ditulis lewat BatchWriter dan baru diakui setelah transaksi berhasil. Proktor menerima snapshot serta pembaruan SSE dari server. Lihat [protokol sinkronisasi](SYNC-PROTOCOL.md) dan [spesifikasi §5](../PROMPT.md#5-arsitektur).
4. Endpoint `/api/system/*` khusus admin. Pemulihan memvalidasi skema terhadap riwayat migrasi terembed dan memeriksa integritas SQLite sebelum menyiapkan data. Salinan pengaman dibuat setelah penulis jawaban dikosongkan. Proses keluar dengan kode 75; startup selanjutnya menyelesaikan pemasangan database/media sebelum membuka SQLite.
5. Semua aktivitas ujian berjalan di LAN tanpa CDN maupun telemetri. Satu-satunya pemeriksaan eksternal bawaan adalah opsi pembaruan yang mati secara default; bila diaktifkan server hanya membaca rilis GitHub, dengan timeout singkat. Filter User-Agent siswa opsional tidak menggantikan autentikasi atau pengawasan.

## Build dan rilis

1. `tools/build/build.ts` membangun dua SPA, membuat modul embed sementara, dan mengompilasi target Bun. Versi dibaca dari `package.json` root; `/api/health` dan footer staf menampilkan nilai itu.
2. `tools/build/package.ts` mengemas Windows (Inno Setup + ZIP), macOS (APP dalam DMG), dan Linux (tar.gz dengan unit systemd). Image Docker hanya memuat binary Linux dan lingkungan sistem dasar. Folder data bukan bagian dari artefak mana pun; seed berjalan hanya bila diminta dan database kosong.
3. Workflow tag memaketkan ketiga OS, mendorong image amd64/arm64 ke GHCR, lalu menerbitkan enam paket desktop/server beserta `SHA256SUMS.txt`. Rilis RC ditandai sebagai prarilis. Lihat [ADR](DECISIONS.md) untuk kebijakan signing dan restart.
