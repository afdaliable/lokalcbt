# Fase 8 — Pengerasan

**Prasyarat:** Fase 0–7. Tujuan: buktikan target kinerja & keamanan, aksesibilitas, i18n penuh. Hasil berupa angka nyata dan dokumen jujur (batasan yang diketahui diizinkan **asal dicatat**).

## 8a — Uji beban (k6 tersedia di `/snap/bin/k6`)
- `tools/loadtest/exam.js`: skenario **500 VU** → login → ambil paket → kirim jawaban tiap 5–20 detik acak selama 15 menit + heartbeat 15 s → submit. Setup: seeder membuat ≥500 siswa & sesi aktif (tambahkan opsi `--students 500`); token & `startsAt` via API admin. `bun run loadtest` memanggilnya (butuh server berjalan; ganti stub di `package.json`).
- Ukur & laporkan di `docs/LOADTEST.md` beserta **spesifikasi mesin uji** (CPU/RAM/disk, apakah k6 dan server di mesin yang sama): p95 `POST answers` (<300 ms), p95 heartbeat (<150 ms), RAM proses (<600 MB), waktu start dengan DB 1 juta jawaban (<5 s), unduh paket 40 soal+10 gambar (<15 s di 20 Mbps/40 siswa — bisa disimulasikan dengan throttling).
- Perbaiki bottleneck (urutan dugaan: BatchWriter ukuran/jeda batch, prepared statements, query progres pengawas, `PRAGMA` tuning, kompresi gzip/brotli aset pre-compressed saat build, `Cache-Control: immutable`, cache paket di memori). Jika target tidak tercapai: **tulis angka aktual + bottleneck** di LOADTEST.md; jangan palsukan.
- **Verifikasi integritas (DoD §15.3):** hitung jawaban terkirim client (log k6/counter) vs `SELECT count(*) FROM answers` terbaru per (attempt, question) → **selisih harus 0**, termasuk saat ada gangguan jaringan simulasi. Tambahkan skenario k6/skrip yang memutus-sambung sebagian VU.

## 8b — Review keamanan → `docs/SECURITY-REVIEW.md`
Tabel checklist §9: status (✅/⚠️/❌), bukti (file/tes), catatan. Butir minimal:
- Cookie `HttpOnly`, `SameSite=Lax`, token acak 32 byte, DB hanya simpan hash (✅ sudah). Siswa: sesi berakhir saat sesi ujian ditutup+1 jam (fase 3). Admin/guru 12 jam.
- CSRF: header + Origin (✅). Rate limit login 10/5 menit per username **dan** per IP (✅; **verifikasi C1**: IP berasal dari socket, bukan `X-Forwarded-For`; tes header palsu).
- `requireRole` di semua route + tes otorisasi per modul (matriks `authz.test.ts` lengkap untuk semua route fase 3–7).
- Semua input divalidasi Zod; Markdown disanitasi (✅ renderer escape-by-construction).
- Unggahan media: tipe, 5 MB, sha256, SVG disanitasi (✅). Periksa juga upload ZIP (zip bomb: batasi jumlah entri & total ukuran terekstrak — **belum ada**), nama file (path traversal).
- **Header keamanan: saat ini hanya `X-Content-Type-Options` dan `Referrer-Policy`.** Tambahkan **CSP ketat tanpa inline script** (`default-src 'self'`; `style-src 'self' 'unsafe-inline'` hanya bila Tailwind/KaTeX butuh — usahakan hash/nonce; `img-src 'self' data:`; `media-src 'self'`; `connect-src 'self'`; `frame-ancestors 'none'`). Verifikasi SPA, KaTeX (font lokal), SW, dan halaman cetak kartu masih jalan (kartu memakai `<style>` inline → beri hash/nonce atau pindahkan ke aset).
- Anti-curang: hanya deteksi/catat; watermark; `allowed_user_agent_contains`. Dokumen **tidak boleh** mengklaim pencegahan total.
- `plain_initial_password`: dihapus saat ganti password (✅), dan opsi hapus setelah sesi pertama ditutup (fase 3).
- Audit log untuk semua aksi admin/guru/pengawas yang mengubah data — audit gap: grep semua handler non-GET.
- Dependensi: `bun audit`/`npm audit` (catat temuan; xlsx 0.20.3 dari tarball SheetJS).
- Uji penetrasi ringan otomatis: IDOR (siswa A baca attempt siswa B → 403), mass-assignment, tipe nilai jawaban aneh, payload besar (batas body Hono/`maxRequestBodySize`).

## 8c — Responsif, aksesibilitas, i18n
- Viewport **360×640, 768×1024, 1366×768** untuk semua layar utama (Playwright screenshot + pemeriksaan overflow horizontal).
- **axe** via Playwright (`@axe-core/playwright`) untuk halaman: login, setup, dashboard admin, editor soal, layar ujian siswa, monitor pengawas, hasil. Nol pelanggaran serius/kritis (atau dicatat sebagai batasan). `aria-live` sisa waktu (tiap 5 menit & menit terakhir), fokus keyboard, navigasi soal dengan panah, kontras.
- **i18n Inggris lengkap:** bangun kamus `en` di `packages/shared/src/i18n/`, ekstrak semua string UI (fase 1–2 masih hard-coded Indonesian di `apps/web` dan pesan error server — error API juga ikut kamus lewat `code`), pemilih bahasa (pengaturan sekolah `language` + preferensi). Tes: tidak ada kunci yang hilang di salah satu bahasa; screenshot E2E dalam bahasa Inggris untuk layar utama. Default tetap Indonesia.
- **Tidak ada error console** pada seluruh alur E2E utama (tambahkan asersi `console.error`=0 di semua spesifikasi E2E; `401` pra-login pada `/auth/me` dikecualikan — lebih baik hilangkan dengan cek status via endpoint publik).

## 8d — Skenario lapangan terintegrasi (DoD §15.2)
Satu spesifikasi/skrip end-to-end: pasang binary dari folder kosong → import 300 siswa → guru import 40 soal campuran → buat ujian → jadwalkan sesi untuk 3 ruang → 300 siswa virtual (k6) + 3 siswa nyata (Playwright) dengan **2 kali gangguan jaringan** → pengawas tambah waktu 1 ruang → semua submit → guru koreksi uraian → export nilai & analisis butir. Laporkan hasil di PROGRESS.

## Kriteria penerimaan
Semua checklist hijau **atau** tercatat sebagai keterbatasan yang diketahui (alasan + dampak); LOADTEST.md & SECURITY-REVIEW.md ada dan jujur; selisih jawaban = 0; tidak ada error console di alur E2E; `bun run check` hijau; `docs/PROGRESS.md` memuat status akhir MVP, keterbatasan, saran langkah berikutnya.
