# Progress

## Toolchain (dicek Fase 0)
- Bun 1.1.33 (compile 5 target + embed terverifikasi), Node 20.13, k6 tersedia, Chromium Playwright tersedia di `~/.cache/ms-playwright`.

## Fase 0 — Fondasi repo: SELESAI
Monorepo Bun workspaces, Biome, TS strict, server Hono menyajikan SPA `web` (`/`) dan `exam` (`/ujian/`) dari binary tunggal; `/api/health` memuat versi. Binary diuji dari folder kosong dengan `dist` dipindah (aset terembed benar). Ditunda: skrip `seed`, `test:e2e`, `package`, `loadtest` berupa stub (exit 1) sampai fasenya.

## Fase 1 — DB, auth, setup, data master: SELESAI
Schema Drizzle lengkap + migrasi terembed, PRAGMA (WAL, FK on), wizard setup (transaksi anti-race), login/logout/sesi berbasis cookie, CSRF, rate limit, otorisasi default-deny dengan tes matriks peran, CRUD kelas/ruang/mapel/pengguna, import siswa Excel dengan pratinjau error per sel (300 siswa import < 3 s), reset password massal, kartu peserta (8 per A4, QR), seeder (`bun run seed`, 306 pengguna), UI web (wizard, login, dashboard checklist, siswa, staf, kelas/ruang/mapel). E2E Playwright: wizard → import 300 → kartu (PDF 38 halaman, screenshot diperiksa). Binary dari folder kosong membuat `data/lokalcbt.db`.
Ditunda: `templates/import-siswa.xlsx` berasal dari endpoint `/api/users/import/template` (belum file statis di repo); sesi siswa 12 jam (aturan "tutup sesi + 1 jam" di Fase 3); seed baru berisi data master (bank soal & ujian di fase 2–3); `--demo` flag belum ada.

## Blocked / belum terverifikasi
- CI GitHub Actions ditulis tetapi belum pernah jalan (tidak ada remote).
- Fase 7 (GitHub Release dari tag) tidak bisa diverifikasi tanpa remote.
