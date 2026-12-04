# Progress

## Toolchain (dicek Fase 0)
- Bun 1.1.33 (compile 5 target + embed terverifikasi), Node 20.13, k6 tersedia, Chromium Playwright tersedia di `~/.cache/ms-playwright`.

## Fase 0 — Fondasi repo: SELESAI
Monorepo Bun workspaces, Biome, TS strict, server Hono menyajikan SPA `web` (`/`) dan `exam` (`/ujian/`) dari binary tunggal; `/api/health` memuat versi. Binary diuji dari folder kosong dengan `dist` dipindah (aset terembed benar). Ditunda: skrip `seed`, `test:e2e`, `package`, `loadtest` berupa stub (exit 1) sampai fasenya.

## Blocked / belum terverifikasi
- CI GitHub Actions ditulis tetapi belum pernah jalan (tidak ada remote).
- Fase 7 (GitHub Release dari tag) tidak bisa diverifikasi tanpa remote.
