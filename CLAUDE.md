# LokalCBT — aturan kerja agent

Aplikasi CBT offline-first untuk sekolah Indonesia. Fase 0–9 sudah selesai; status dan celah: `docs/PROGRESS.md`. Aturan kontribusi: `CONTRIBUTING.md`, panduan dev: `docs/DEVELOPMENT.md`, arsitektur: `docs/ARCHITECTURE.md`. Spesifikasi asli: `PROMPT.md`. Rencana fase lama (arsip): `docs/plans/`.

## Cara kerja (Bagian 0)
- Baca dulu, baru kode. Satu fase = satu rangkaian commit; fase selesai jika semua kriteria penerimaan lulus dan `bun run check` hijau.
- Catat progres di `docs/PROGRESS.md`, keputusan (ADR singkat) di `docs/DECISIONS.md`.
- Jangan ubah stack/model data inti tanpa ADR.
- Test dulu untuk logika kritis: scoring, sinkron jawaban, timer, pengacakan, token.
- UI Bahasa Indonesia (+ i18n Inggris); kode/komentar/commit dalam Inggris. Conventional Commits.
- Buntu >3 percobaan: catat di PROGRESS "Blocked", ambil solusi paling sederhana.

## Stack (Bagian 3)
Bun + Hono + SQLite (`bun:sqlite`, WAL) + Drizzle + Zod; React 18 + Vite 6 + TanStack Router/Query + Tailwind;
Service Worker + Dexie; SSE; KaTeX; SheetJS; Biome; `bun test`; Playwright; k6. Satu binary via `bun build --compile`.

## Struktur (Bagian 4)
`apps/server` (Hono, embed SPA), `apps/web` (admin/guru/pengawas, base `/`), `apps/exam` (siswa, base `/ujian/`),
`packages/shared` (zod, scoring, PRNG: fungsi murni), `tools/{build,seed,loadtest}`, `templates/`, `docs/`.

## Perintah
`bun install` · `bun run dev` · `bun run check` (biome+tsc+test) · `bun run build` · `bun run build:all` ·
`bun run test:e2e` · `bun run seed` · `bun run package` · `bun run loadtest`

## Larangan (Bagian 14)
- Jangan kirim kunci jawaban/rubrik/scoring_json ke browser siswa.
- Tanpa dependensi berat (Redis, Postgres, Electron, Next.js, UI kit besar) tanpa ADR. Tanpa CDN/internet saat runtime.
- Jangan hapus item outbox sebelum ack server. Jangan tulis jawaban ke SQLite per-request tanpa BatchWriter.
- Jangan simpan password plaintext (kecuali `plain_initial_password` untuk kartu).
- Jangan klaim "mencegah 100% kecurangan". Jangan tandai fase selesai dengan test di-skip.
