# Rencana kerja Fase 3–9 (handoff ke agent lain)

Fase 0–2 **selesai** (commit `f78bfd2` … `53a7de9`). Dokumen ini + `phase-3` … `phase-9` berdiri sendiri: agent baru cukup membaca `CLAUDE.md`, file ini, lalu file fasenya.

> **Spesifikasi asli (`PROMPT.md`) tidak ada di repo.** Setiap fase memuat bagian spesifikasi yang relevan secara lengkap (terutama protokol sinkron di fase 4). Jika pemilik repo menaruh `PROMPT.md` di root, anggap itu sumber kebenaran bila ada selisih, dan catat selisihnya di `docs/DECISIONS.md`.

## Urutan dan ketergantungan
```
3 Ujian & sesi ─► 4 Client ujian offline-first (inti) ─► 5 Monitoring pengawas
                                   └──────────────────► 6 Penilaian & analisis
                                   5,6 ─► 7 Paket rilis ─► 8 Pengerasan ─► 9 Pasca-MVP
```
Fase 5 dan 6 bisa paralel setelah fase 4 (keduanya menyentuh `attempt`, tetapi modul berbeda: `proctor/` vs `grading/`+`report/`). Fase 3 harus selesai dulu. Jangan lompat fase; satu fase = satu rangkaian commit; `docs/PROGRESS.md` diperbarui di akhir fase.

## Aturan kerja (ringkas dari CLAUDE.md)
- Fase selesai hanya jika **semua** kriteria penerimaan lulus dan `bun run check` hijau (cek **exit code**, jangan `| tail` yang menelan status). Tidak boleh ada test di-skip.
- Logika kritis wajib unit test dulu: scoring, sinkron jawaban, timer, pengacakan, token.
- Keputusan di luar spesifikasi → ADR singkat di `docs/DECISIONS.md` (**ADR berikutnya: 013**).
- Commit: Conventional Commits, Inggris. UI Indonesia. Tidak ada dependensi berat / CDN / internet saat runtime.
- Larangan keras: kunci jawaban/rubrik/`scoring_json` ke browser siswa; hapus outbox sebelum `ack`; tulis jawaban per-request tanpa BatchWriter; klaim "mencegah 100% kecurangan".
- Buntu >3 percobaan: tulis di PROGRESS "Blocked", pilih solusi paling sederhana.

## Keadaan kode saat ini
Monorepo Bun workspaces: `apps/server` (Hono+SQLite), `apps/web` (admin/guru, base `/`), `apps/exam` (siswa, base `/ujian/` — **masih placeholder "LokalCBT — Ujian"**), `packages/shared` (zod, scoring, markdown, util), `tools/{build,seed,loadtest}`, `e2e/` (Playwright).

**Sudah ada (jangan tulis ulang):**
- DB: skema Drizzle **lengkap** semua tabel §6 (`apps/server/src/db/schema.ts`) + migrasi `0000_init`. Tabel `exams`, `exam_items`, `exam_sessions` (punya `previous_token`), `session_participants`, `attempts`, `answers`, `attempt_events`, `audit_log`, `login_sessions` sudah ada tapi **belum dipakai kode**. Belum ada tabel berita acara (lihat fase 5).
- Auth: cookie sesi `lcbt_session` (hash sha256 di DB), `requireRole(...)` deny-by-default, CSRF (`X-Requested-With` + Origin vs Host), rate limit login, `audit(db, actor, action, entity, id, payload)`.
- Master data CRUD, import siswa Excel, kartu peserta, seeder (`bun run seed`), bank soal lengkap (6 tipe, editor, import/export), media (`/media/:key`), `scoreAnswer`/`validateQuestion`/`renderMarkdown` di `packages/shared`, `generatePassword`/`randomString`/`TOKEN_ALPHABET`.
- Build: `bun run build` menghasilkan binary tunggal ber-aset terembed (`dist/lokalcbt-<os>-<arch>`); migrasi ikut terembed (`migrations.gen.ts`).

**Peta API (✅ ada / ⬜ belum — fase pemilik):**
| Area | Status |
|---|---|
| `/setup`, `/auth/*`, `/settings`, `/health` | ✅ |
| `/users`(+import, cards, reset-passwords), `/classes`, `/rooms`, `/subjects` | ✅ |
| `/banks`, `/banks/:id/{questions,stimuli,tags,import,export}`, `/media` | ✅ |
| `/exams` (+duplicate, preview) | ⬜ F3 |
| `/sessions` (+open/close/rotate-token, participants) | ⬜ F3 |
| `/student/sessions`, `/student/sessions/:id/start` | ⬜ F4 |
| `/attempts/:id/{package,answers,heartbeat,events,submit}`, `/student/results` | ⬜ F4 (results: F6) |
| `/sessions/:id/stream` (SSE), `/sessions/:id/participants/:pid/{reset-login,add-time,force-submit,block,unblock}`, `add-time-all`, `/sessions/:id/minutes` | ⬜ F5 |
| `/grading/*`, `/reports/*` | ⬜ F6 |
| `/system/{info,lan,backup,backups,restore}` | ⬜ F7 |

## Konvensi yang harus diikuti (belajar dari fase 0–2)
1. **Tooling lokal:** `export BUN_INSTALL_CACHE_DIR=/mnt/devarea/tmp/bun-cache TMPDIR=/mnt/devarea/tmp` (disk root kecil). Bun 1.1.33; Node 20.13 → Vite harus 6.x.
2. **Menjalankan test:** `bun test apps/server/test packages/shared/test` (skrip `bun run test`). Jangan `bun test` polos (menangkap `e2e/`), jangan `./apps` (path entry, 0 test tapi exit 0). E2E: `bun run test:e2e` (build dulu, Playwright jalan di **Node**, Chromium di-cache via `playwright.config.ts`). Port E2E: 8201 (F1), 8202 (F2) — pakai 8203+ dan `startServer(port)` dari `e2e/server.ts`.
3. **Guard route:** modul yang di-mount di `/` **jangan** memakai `r.use("*", requireRole(...))` — middleware itu menimpa route modul lain. Scope ke prefix (`r.use("/banks/*", ...)`) atau mount di sub-path. Setiap route baru **wajib** ditambahkan ke tabel matriks `apps/server/test/authz.test.ts` (route × peran × status).
4. **Migrasi:** ubah `schema.ts` → `cd apps/server && bunx drizzle-kit generate --name <nama>` → `bun tools/build/gen-migrations.ts` → commit SQL + `migrations.gen.ts`. Tes `db.test.ts` memverifikasi pragma (WAL, FK on). Cek SQL hasil generate (partial index punya `WHERE`).
5. **createApp:** `createApp({ db, assets, mediaDir, loginLimiter? })`; tambahkan dependensi baru (clock, writer, hub) sebagai field opsional agar test bisa menyuntik versi palsu. Helper test: `apps/server/test/helpers.ts` (`makeApp`, `addUser`, `login`, `call`).
6. **Error:** lempar `AppError(status, code, "pesan Indonesia ramah")`; validasi dengan `body(c, zodSchema)`.
7. **SheetJS** `XLSX.write(type:"array")` mengembalikan `ArrayBuffer` — bungkus `new Uint8Array(...)` sebelum ke fflate.
8. **Hash password:** `hashPassword(role, pw)` (siswa ringan, staf OWASP) — jangan panggil `Bun.password.hash` langsung.
9. **UI:** React 18 + TanStack Router (route dibuat dengan `createRoute` generik `page<P extends string>`), TanStack Query, Tailwind v4 (`@tailwindcss/vite`), kelas `.btn/.input/.card/.label` di `apps/web/src/index.css`; target sentuh ≥44px (`min-h-11`); label form harus terhubung ke kontrol (E2E memakai `getByLabel`). Cek viewport 360×640.
10. **Teks Indonesia di kode** untuk UI saat ini; i18n Inggris dikerjakan di fase 8 (lihat "i18n" di bawah).

## Lintas-fase: i18n
UI Indonesia sekarang hard-coded. Agar fase 8 tidak jadi ekstraksi besar: sejak fase 3, string UI baru di `apps/exam` (dan bagian baru `apps/web`) lewat fungsi `t("kunci")` dengan kamus `id` (default) di `packages/shared/src/i18n/`. Fase 8 menambah kamus `en` dan mengekstrak string fase 1–2.

## Definition of Done MVP (dari spesifikasi §15)
1. Fase 0–8 lulus semua kriteria. 2. Skenario lapangan tersimulasi: pasang binary → import 300 siswa → guru import 40 soal campuran → buat ujian → sesi 3 ruang → 300 siswa virtual (k6) + 3 siswa nyata (Playwright) dengan 2 gangguan jaringan → pengawas tambah waktu 1 ruang → semua submit → guru koreksi uraian → export nilai & analisis butir. 3. **Tidak ada jawaban hilang** (jawaban terkirim client vs tersimpan di DB, selisih = 0). 4. `docs/PROGRESS.md` memuat status akhir, keterbatasan, saran lanjutan.

## Target kinerja (§10)
≥500 peserta/server (mini PC 4 core 4 GB); p95 `POST answers` <300 ms; p95 heartbeat <150 ms; paket 40 soal+10 gambar ≤2 MB <15 s di Wi-Fi 20 Mbps/40 siswa; bundle awal SPA siswa <200 KB gzip (tanpa KaTeX); RAM server <600 MB @500; start <5 s dengan DB 1 juta jawaban.

## Berkas rencana
[phase-3](phase-3-exams-sessions.md) · [phase-4](phase-4-student-client-offline.md) · [phase-5](phase-5-proctor-monitoring.md) · [phase-6](phase-6-grading-analysis.md) · [phase-7](phase-7-release-ops.md) · [phase-8](phase-8-hardening.md) · [phase-9](phase-9-post-mvp.md)
