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
