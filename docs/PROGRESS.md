# Progress

## Toolchain (checked in Phase 0)
- Bun 1.1.33 (compilation for five targets and asset embedding verified), Node 20.13, k6, and Playwright Chromium in `~/.cache/ms-playwright`.
- Builds from Phase 6 onward require stable Bun 1.4.5 or later (`bun upgrade`). In the Playwright student scenario, the Phase 6 binary built with Bun 1.1.33 sometimes segfaulted; the browser reported a refused connection rather than an HTTP response from the login route.

## Phase 0 — Repository foundation: COMPLETE
Bun workspaces monorepo, Biome, strict TypeScript, and a single binary in which Hono serves the `web` (`/`) and `exam` (`/ujian/`) SPAs; `/api/health` includes the version. The binary ran from an empty directory after moving `dist`, verifying embedded assets. Deferred: `seed`, `test:e2e`, `package`, and `loadtest` were stubs (exit 1) until their respective phases.

## Phase 1 — Database, authentication, setup, and master data: COMPLETE
Full Drizzle schema and embedded migrations; PRAGMAs (WAL, foreign keys on); race-safe setup wizard; cookie-based login, logout, and sessions; CSRF; rate limits; default-deny authorization with role matrix tests; CRUD for classes, rooms, subjects, and users; Excel student import with per-cell error previews (300 students in < 3 s); bulk password reset; participant cards (eight per A4 page, with QR codes); seeder (`bun run seed`, 306 users); web UI (wizard, login, dashboard checklist, students, staff, classes, rooms, and subjects). Playwright E2E: wizard → import 300 students → cards (38-page PDF, screenshot checked). From an empty directory, the binary creates `data/lokalcbt.db`.
Deferred: `templates/import-siswa.xlsx` came from `/api/users/import/template` (not yet checked into the repo); student logins lasted 12 hours (the “session close + 1 hour” rule was planned for Phase 3); the seed only included master data (banks and exams in Phases 2–3); no `--demo` flag yet.

## Phase 2 — Question banks: COMPLETE
Pure functions in `packages/shared`: `scoreAnswer` (six types; nonnegative proportional scoring, numeric tolerance, case/whitespace/trailing punctuation normalization), `validateQuestion`, and `renderMarkdown` (XSS-safe). Server: CRUD for banks, questions, and stimuli (teachers can only access their own banks; admins can access all), tags and filters (type/tag/search), duplication, media (magic byte detection, SHA-256 deduplication, SVG sanitization), Excel import/export with media ZIP and per-row error preview, and round-trip tests for all six types plus media and stimuli. UI: bank list, question list and filters, per-type editor with live mobile preview (lazy-loaded KaTeX), import/export, and stimuli. 180 unit tests and two E2E tests passed.
Deferred: question explanations; manual question ordering; uploading media from within an option (only available from the question text, though options can use `![](media:id)` manually); media import without a ZIP; media management UI; scoring in Phases 4/6 (not yet connected to attempts).

## Phase 3 — Exams and sessions: COMPLETE
Server: exam CRUD and answer-key-free preview; session CRUD, participants, and tokens; scheduler for opening, closing, and rotation. UI: editor for fixed/random exams, preview without saving, scheduling in the school time zone, proctor actions, and i18n for new strings.
- [x] C2 — Duplicate class, room, and subject names are rejected with 409.
- [x] C4 — Question archiving, restoration, and filters; archived questions are excluded from random selection.
- [x] C6 (Phase 3 portion) — Manual question ordering, media uploads from options, and media management page.
- [x] C7 — Student login expires an hour after the last session closes.

352 unit/integration tests and three E2E tests passed. Phase 3 acceptance scenario (`startServer(8203)`): a teacher builds an exam from a bank and marks it ready → an admin schedules one class → the session details show a six-letter token. E2E also covers proctor actions and verifies that changes to point weights are rejected once an attempt exists; the dialog offers an editable duplicate. Desktop and 360×640 layouts were checked.

## Phase 4 — Student client and offline sync: COMPLETE
Server: student and attempt APIs (`/api/student/sessions`, `/start`, `/api/attempts/:id/{package,answers,heartbeat,events,submit}`, `/api/student/results` stub), `BatchWriter` (flush at 250 ms or 500 items in a single SQLite transaction, upsert based on monotonic `client_seq`, `ack` only after commit, separate noncritical writes), `AttemptSweeper` (30-second interval, 120-second grace period plus session closure), multi-device blocking (on by default), a 60-second post-submit answer grace period, and idempotent submit with `202 missing`.
- [x] C1 — `resolveClientIp` uses Bun's socket IP by default (`trustProxy = false`); spoofed `X-Forwarded-For` does not bypass the login rate limit.
- [x] C5 — For students, `requiresPasswordChange` follows `mustChangePassword && forcePasswordChange` (default `false`); changing the password in the student SPA preserves `deviceId`.

Student client (`/ujian/`): offline-first SPA with React, Tailwind, Dexie, and a service worker (`/ujian/sw.js`). Login, required password change, session dashboard, confirmation and token entry, package download and media caching with progress, exam screen for all six question types, button and arrow-key navigation, question grid and flag-for-review, font-size control, responsive stimuli, watermark, integrity events and fullscreen warning, timer with a five-sample median offset and detection of clock jumps > 30 seconds, auto-submit when time runs out (including offline), and IndexedDB cleanup after confirmed submission. Initial bundle without KaTeX: **127.2 KB gzip** (target < 200 KB); KaTeX loads on demand.

418 unit/integration tests (including `apps/exam/test`) and six Playwright E2E tests passed, including five Phase 4 scenarios: 20 offline answers with an offline reload and submit, offline timeout auto-submit, a 10-minute deadline extension, multi-device blocking, and no answer key leakage in API responses. The full protocol is documented in [`docs/SYNC-PROTOCOL.md`](SYNC-PROTOCOL.md).

Deferred as planned: Phase 6 — automatic/manual grading, question explanations (remainder of C6), and `/api/student/results`; Phase 7 — XLSX templates (C3), demo admin password change (C5), backup/restore, and `--demo` (C8); Phase 8 — English dictionary and migration of existing UI strings.

## Phase 5 — Proctor monitoring
Server: SSE with a snapshot on reconnect, pings, and progress aggregation once per second per session; 45-second connection status threshold and configurable suspicious-event thresholds. Audited proctor actions: reset login, add time individually or in bulk, block/unblock, force submit, and send messages. Session minutes store notes, count attendance from attempts, and support A4 printing.

Monitor UI: room filter, token and rotation countdown, real-time participant table, action dialogs, event log, and connection indicator. Student heartbeats carry deadlines, block/force-submit status, and messages. Progress within 3 seconds, SSE recovery, switching devices without answer loss, timer updates within 20 seconds, audit, and printing are tested in `e2e/phase5.spec.ts`. The authorization matrix was extended; unit/integration tests increased from 418 to 483.

## Phase 6 — Grading, results, and item analysis
Server: scoring for all six types on submit or via the sweeper, essay grading with stable anonymous codes, finalization (confirmation before assigning zero), grade reports by session/class, item analysis, and three XLSX formats. Students can see permitted grades and review explanations after the session closes without receiving answer keys or rubrics in the exam package.
- [x] C6 (Phase 6 portion) — Markdown explanations in the bank editor, migration, Excel round-trip with media, and post-session display.
- `bun run check`: 519 unit/integration tests (previously 483); the Linux binary built successfully. All three exports were read back with SheetJS (headers, row count, and cell types); LibreOffice was unavailable in the test environment.
- Phase 6 Playwright (port 8206, 360×640): student empty state, student grades, grade table, anonymous/per-student grading, rubric, saving points, finalization, and distractor details.

## Phase 7 — Release packaging and operations
Server: data directory and port configuration, fallback ports, LAN address and QR code, log rotation, demo mode for empty databases only, scheduled/manual backups, and restore applied on restart. Admins have System and Settings pages, the app version, student User-Agent restrictions, and update notifications that are off by default.
- [x] C3 — Student and question XLSX templates are checked into the repo; both pass import tests.
- [x] C5 (admin) — The demo admin must change their password before using admin pages or APIs.
- Bun 1.4.5 was installed locally. `bun run check`: 578 unit/integration tests passed, up from 519. Playwright: nine scenarios passed, including demo admin, settings, and downloading and restoring a ZIP after restart at 360×640.
- `bun run build` and `bun run build:all` passed; five binaries were produced. Debian amd64 Docker ran without Bun installed and served the health API and embedded exam SPA. Both Linux archives and their checksums were checked. `actionlint` validated the CI and release workflows.

## Phase 8 — Hardening and MVP readiness
- `bun run check`: 587 unit/integration tests, up from 578 in Phase 7. The Linux binary built successfully and, in demo mode from an empty directory, served the health API and exam page.
- Load test and reproduction steps: [LOADTEST.md](LOADTEST.md). At 500 VUs for 15 minutes: p95 answer latency 252.86 ms and heartbeat latency 4.53 ms; 500 submissions, 20,000 matching answers, 126,800 kB peak RAM. A database with one million answers was ready in 908 ms on the test VM. A 40-question, 10-image package has not been measured at 20 Mbps with 40 participants; retest with representative assets on school devices and networks before rollout.
- [Security review](SECURITY-REVIEW.md): CSP without inline scripts, print CSS hashes, upload/extraction limits, and additional audit logging. Per-IP login limits use the socket address by default. A moderate esbuild development server advisory remains open, and LAN HTTP is unencrypted.
- Indonesian remains the default; device preferences can override the school language. Login/setup, dashboard, editors, exam pages, and many operations screens support English. **Incomplete:** some master data screens, bank details/import, server-generated text such as print documents, and some older labels remain Indonesian; use Indonesian for the full administrative workflow.
- Local rehearsal: `LOKALCBT_FIELD_REHEARSAL=1 bun run test:e2e` (k6, Bun 1.4.5+, and Playwright Chromium), **10 scenarios passed**. The binary started from an empty directory; 300 students and 40 questions were imported into a three-room exam. After two simulated outages and extra time for one room, 303 participants submitted and 886 answers matched (0 missing, 0 extra, 0 different); essay grading, finalization, grade export, and analysis passed. Overflow checks captured screenshots at 360×640, 768×1024, and 1366×768; axe found no serious or critical violations on the screens tested at 360×640. The console was clean apart from simulated network failures and intentionally tested rejection responses.
- Before first use at a school: run a pilot on production devices, regularly test backup recovery, and verify installers on each OS. Incident logging does not guarantee cheating prevention.

## Phase 9 — Post-MVP
- 9.1: Word multiple-choice import uses the Excel preview/commit flow; the [40-question template](../templates/import-soal.docx) was tested with formulas, images, stimuli, and per-question errors. Native Word equations and automatic lists are unsupported.
- 9.2: Staff can export/import `.lokalcbt` v1 with answer keys, stimuli, media, portable IDs, duplicate detection, and checksums. A two-server test confirmed re-export with identical contents; corrupt packages and unknown versions are rejected.
- 9.3: The [Android companion app](../apps/exam-android/README.md) and debug APK workflow were added. Restrictions and reports are best-effort; run a pilot on production devices before rollout.
- 9.4: The opt-in hub design was proposed in [ADR-030](DECISIONS.md#adr-030--optional-hub-design-owner-approved-2026-12-05-not-implemented). **Approved by the owner on 2026-12-05** as a design; implementation has not started, and there is no sync code or hub connection.
- Bun 1.4.5: `bun run check` passed with 606 unit/integration tests (previously 587; new tests use existing test directories). The Linux binary built successfully and, in demo mode from an empty directory, served the health API and exam page.
- Playwright: 11 scenarios passed, including the 300 VU + three-browser rehearsal, Word and bank package workflows at 360×640, and Android event display in the proctor log.
- Android emulator: the debug APK installed, login used the companion user agent, screen pinning and screenshot blocking were verified, and a one-question exam was submitted successfully. Switching apps after unpinning was recorded as `android_exit` in the proctor API.

## Blocked / not yet verified
- Phase 9: QR scanning with a physical camera and lock task on managed devices have not been tested.
- Initial CI on `main` was reported passing. The tagged release workflow, multi-architecture image publishing to GHCR, and GitHub Release attachments have not been run; no test tag was pushed.
- Building/installing the Windows installer and portable ZIP, building/launching the macOS DMG, signing/notarization, and running ARM64 binaries have not been tested natively.
- A mobile Lighthouse audit has not run in the sandbox (initial bundle 127.2 KB gzip, no CDN or external fonts at runtime).

## Phase 3–9 plans (archive)
Work followed the [archived handoff docs](plans/README.md) ([English overview](PROJECT-HISTORY.md)); all phases 0–9 were merged into `main` (PRs #1–#8), except the items listed under “Blocked / not yet verified” above and hub implementation (ADR-030, approved as a design). The planning documents are kept as history; the current sources of truth are the code, [ARCHITECTURE](ARCHITECTURE.md), [API](API.md), and [DECISIONS](DECISIONS.md).

## Open-source readiness
Community and legal files were added: `LICENSE` (AGPL-3.0; it had not previously been committed), `README.md` (EN) and `README.id.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, issue/PR templates, `THIRD-PARTY-NOTICES.md` (generated by `bun run notices`), `docs/API.md` (generated from the actual route table by `bun run docs:api`), `docs/DEVELOPMENT.md`, and `docs/DEPLOYMENT.md`. The pre-publication check found no secrets or PII in the tree or Git history.
- The authorization matrix now covers all 115 routes registered by `bun run docs:api`, including the 24 that were previously untested per role.
- HTTP limitation (ADR-031): service workers and Cache Storage are unavailable over plain HTTP (except localhost). On a school LAN, reloading the tab when the server is unreachable cannot reopen the exam; answers remain safe in IndexedDB. Media downloads check for `"caches" in window`. On insecure origins the student client now asks for confirmation before the exam (or a queued submission) is left and shows a do-not-reload warning while the server is unreachable. `e2e/lan-http.spec.ts` covers this on a non-localhost origin (`http://lan.lokalcbt.test`): answers entered while the server is down survive the failed reload and sync once it is back. Full offline reload still needs trusted HTTPS; a TLS proxy currently makes all students share one IP for the login limit (10 attempts per 5 minutes per IP) because `X-Forwarded-For` is not trusted.
- Policy: releasing `v0.1.0`, enabling private GitHub vulnerability reporting, and making the repo public are owner decisions.
