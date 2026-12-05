# Decisions (ADR)

## ADR-001 — AGPL-3.0 license
- Context: Others could sell a hosted version without sharing the code.
- Decision: AGPL-3.0-only. The repository owner may switch to MIT later.
- Consequences: Modified versions provided over a network must make their source available.

## ADR-002 — Embed the SPAs via a generated module
- Context: The binary must be self-contained, without a neighboring `dist` directory.
- Decision: `tools/build/build.ts` generates `apps/server/src/embedded.gen.ts` (using imports with `with { type: "file" }`) during compilation, then restores the stub. In development, assets are read from `apps/*/dist`.
- Consequences: Verified by running the binary from an empty directory after moving `dist`. Cross-compilation for five targets succeeded on Bun 1.1.33.

## ADR-003 — Vite 6 + React 18
- Context: Local Node 20.13 does not meet the Vite 7/8 requirement (`^20.19`).
- Decision: Pin Vite 6 and React 18 as specified. Build with `bunx --bun vite`.

## ADR-004 — Columns and indexes beyond Section 6
- `exam_sessions.previous_token` (two-minute grace period for the old token), `exams.passing_score` (“KKM”, default 75), and `settings.created_at/updated_at`.
- No `updated_at` on `exam_items`, `answers`, `attempt_events`, `audit_log`, or `login_sessions` (append/upsert only; `answers` has `server_ts`).
- `users.username` and `classes.name` are unique only for non-deleted rows (partial unique indexes) so soft deletion does not block reimport. A shared function (`normalizeUsername`) trims and lowercases usernames.
- `PRAGMA foreign_keys=ON` is set on each connection (tests read back all four PRAGMAs).

## ADR-005 — Inline migrations in TypeScript
- Context: Drizzle's `migrate()` reads a directory from disk, which is unavailable inside the binary.
- Decision: `tools/build/gen-migrations.ts` converts `migrations/*.sql` to the checked-in `migrations.gen.ts`. The custom migrator records tags in `_migrations` and applies each migration in one transaction. Run the script after `drizzle-kit generate`.

## ADR-006 — Argon2id costs
- Context: 300 hashes must take < 3 seconds on a mini PC; 500 simultaneous logins must fit in RAM.
- Decision: Staff/admin `m=19456 KiB, t=2` (OWASP minimum); students `m=4096 KiB, t=1` (random six-character initial passwords are already printed on cards). The hash format stores its parameters, so verification still works if the settings change.
- Measurement: 300 parallel student hashes ≈ 0.18 s (16 cores); staff-cost hashes ≈ 1.6 s.

## ADR-007 — SheetJS from the official tarball, Zod 4
- npm's `xlsx` (0.18.5) has prototype pollution and ReDoS CVEs; use build 0.20.3 from `cdn.sheetjs.com` (downloaded at installation; runtime remains offline).
- Zod 4 (latest at the time) is installed; the APIs used are compatible.

## ADR-008 — CSRF uses Host rather than a fixed port
- Compare Origin with the request's `Host` header so both the Vite development proxy (5173) and the binary (8080) work.

## ADR-009 — Stateless student import
- Preview and commit upload the same file; the server parses it again. Commit inserts only valid rows in a single transaction, skipping and reporting errors and duplicates.

## ADR-010 — Question bank Excel format and media references
- One sheet per type (`PG`, `PG Kompleks`, `Benar-Salah`, `Menjodohkan`, `Isian`, `Uraian`) plus a `Stimulus` sheet (`Judul`, `Isi`). Options use columns A–H (up to eight); answer keys use letters; `Benar-Salah` uses `B,S`; `Menjodohkan` uses `1=2;2=1`; short answers are separated by `|`.
- Text references media as `![](media:<nama-file>)` / `[audio](media:<nama-file>)`; files go in `media/` in the ZIP. Import replaces filenames with media IDs (SHA-256 deduplication); export replaces IDs with `<sha256>.<ext>`.
- Option IDs are normalized on import (letters a–h, `s1..`, `l1../r1..`). Round-tripping preserves meaning (ordering across types follows sheet order, not creation time).
- The round-trip test compares banks by option and answer key positions (not IDs) and media SHA-256.
- Phase 6 added an optional `Pembahasan` (explanation) column at the end of each question sheet; media references follow the same ZIP rules. Older workbooks still import without it.

## ADR-011 — Implement a restricted Markdown renderer in-house
- `renderMarkdown` (in `packages/shared`) escapes all input first, then transforms allowlisted patterns (bold, italic, code, lists, `media:` images/audio, and `$math$`). No user-supplied tags or attributes are permitted; KaTeX renders formulas on the client (lazy-loaded only if `$` is present).
- Chosen over marked/markdown-it plus a sanitizer to keep the bundle small and avoid an XSS surface. XSS tests are included.

## ADR-012 — Media
- Identify types from magic bytes (not the extension or Content-Type); limit uploads to 5 MB and store them in `data/media/<sha256>`. SVGs are sanitized (removing dangerous scripts, foreignObjects, event handlers, and hrefs) and served with CSP `sandbox`. `GET /media/:key` accepts an ID or SHA-256, requires login, and sends `immutable`.

## ADR-013 — Deterministic question and option ordering
- Shuffling uses an FNV-1a hash of the seed string, Mulberry32 PRNG, and Fisher–Yates. An option seed is derived from `seed:questionId`; adding a question does not change the option order of other questions. For matching, only the right column is shuffled.
- Random rules apply in order without repeating questions. If too few candidates exist, take all available candidates and return the requested and available counts for each rule.
- Questions with the same stimulus form one block; order within the block follows the input, including when question shuffling is disabled. In random mode, the grouping input follows question bank order.

## ADR-014 — Exam token alphabet
- The Phase 3 plan refers to `TOKEN_ALPHABET`, which also contains digits. Generate tokens using only its letters, as specified in PROMPT §7.5 (six uppercase letters, excluding ambiguous letters).

## ADR-015 — Question archiving and ordering
- Bank lists, counts, tags, and exports include only active questions by default; `?archived=true` shows archived entries in question and tag lists. Archived questions remain viewable and can be restored to their original order. Moving a question swaps it with its active neighbor. New, duplicated, and imported questions are added at the end.
- Migration sets the initial bank order by `created_at, id`. Export still uses one sheet per type, with bank order within each sheet.

## ADR-016 — Master data names and media inventory
- Migration leaves existing duplicate room and subject names unchanged. The API checks active names in a write transaction to prevent POST/PATCH from adding duplicates.
- Media inventory and deletion are admin-only because media is deduplicated across banks and references include banks owned by other teachers. Teachers can still upload. Any stored reference, including archived questions and soft-deleted data, blocks deletion.

## ADR-017 — Exam assembly and preview
- Admins can manage all exams, but modifying questions in a teacher-owned exam uses the author's bank access. Duplicates belong to the person who copied them and start as drafts. Archiving is terminal; DELETE can also discard a draft without erasing data.
- Preview uses a fresh seed without creating an attempt, reads active questions, and builds the package from allowlisted fields. A stimulus must come from the same question bank. Exam instructions are also checked for media references.
- Count candidates per rule without subtracting overlap with other rules. Random selection still avoids duplicates across rules. When question order shuffling is disabled, selected questions are displayed in bank order with stimulus blocks.

## ADR-018 — Scheduling and closing sessions
- Teachers manage sessions for their own exams; admins manage all sessions. Proctors can read sessions and perform session actions. Participant selection on PATCH replaces the roster, adding explicit participants after class exclusions; rows for participants who remain selected are preserved.
- On restart, scheduled sessions already past their end time plus the grace period close immediately. Ongoing sessions rotate their token once instead of replaying all missed rotations. Manual and automatic closure share the same path.
- When a student's last session closes, any active login expires one hour after closure; expired or revoked logins are not revived. Initial login expiry remains 12 hours. The option to delete an initial password applies if enabled when the student's first session closes.

## ADR-019 — Supporting data for the exam and session editors
- Editor preview sends an unsaved draft to the same student package builder as saved exam preview. It neither saves data nor exposes answer keys. Staff editor routes use `/ujian-admin`, leaving `/ujian/` for students only.
- Admin and teacher session forms use projections of classes, active students, and the school time zone. Full user lists and settings remain admin-only. The UI converts school-local schedules to UTC epoch time.

## ADR-020 — Custom service worker, socket client IP, and required student password changes
- A lightweight Vite plugin (~80 lines) generates `/ujian/sw.js` directly without Workbox to avoid a build dependency or a larger precache. KaTeX chunks and fonts are excluded from initial precaching and load on demand for math questions.
- `resolveClientIp` reads Bun's socket address by default (`trustProxy = false`). It trusts `X-Forwarded-For` only when reverse proxy support is explicitly enabled so per-IP login limits cannot be spoofed.
- `/api/auth/login` and `/api/auth/me` return `requiresPasswordChange`: for students, `mustChangePassword && settings.forcePasswordChange` (default `false`); for staff, `mustChangePassword`. Changing the password preserves the active login's `deviceId`.

## ADR-021 — Monitoring and session minutes authorization
- Admins and teachers can access the new monitoring endpoints for all sessions, and proctors can access all scheduled and open sessions without room assignments. Students cannot access them. Closing a session ends the proctor stream; save or print the minutes before closing, or use an admin or teacher account afterward. Phase 3 session management routes still restrict teachers to exams they own.
- Store one set of minutes per session in `session_minutes`; attendance is always derived from attempts, not manually entered. `session_messages` stores session and participant messages across restarts; heartbeats deliver the latest applicable message to each participant.
- All SSE subscribers share one aggregate read per active session per second; new connections receive a full snapshot. Automatic closure waits for extended attempt deadlines and their grace period; manual closure still takes effect immediately.
- The active outbox batch interval was shortened from 2 to 1.5 seconds so SQLite writes and SSE aggregation stay within the 3-second progress target. Outbox deletion still depends on ACKs.

## ADR-022 — Scoring blanks, publishing results, and analysis
- All questions in the package contribute to the maximum score. Objective answers that were never sent score zero without extra rows; blank essays get a row with a `NULL` score so they can be graded or given zero on forced finalization. Answers arriving during the grace period are rescored in the BatchWriter transaction; existing essay grades are invalidated if the content changes. The sweeper also scores old submissions still marked `pending`.
- Scores are shown when `show_score_after` is enabled and status is `auto_done` or `final`. Explanations are off by default for new exams. They are released after the session closes, no other session for the same exam is open, and the session's answer submission window ends. The protocol caps the server grace period at 60 seconds after submission; answer timestamp validation still applies.
- Analysis uses graded attempts. Upper and lower groups contain `ceil(0.27N)` attempts, at least one each, sorted by raw score then attempt ID. In randomized packages, students who did not receive a question are excluded from its denominator; D is not calculated if either group never received it. Reliability is not calculated for differing question sets. KR-20 uses the variance of correct-answer totals (points converted to 0/1); Cronbach's α uses point variance.
- Recommendation order: negative D → discard (“Buang”); D ≥ 0.4 → keep (“Pertahankan”); D ≥ 0.2 with p 0.3–0.7 and no nonfunctioning distractors → keep; otherwise revise (“Revisi”). A nonfunctioning distractor is a wrong option selected by less than 5%; a blank response is not a distractor. No recommendation is shown when D is unavailable.

## ADR-024 — Apply restore at startup after exiting with code 75
- Restore rejects invalid backups and requires additional confirmation showing the active participant count if a session is open. A ZIP includes SQLite and SHA-256-verified media; uploading a DB alone preserves the media directory.
- The server stages files on the same filesystem, closes the write path, and makes a safety backup before marking the restore ready. On restart it moves the DB and media before opening SQLite; interrupted moves resume on the next startup.
- systemd, the macOS launcher, and Docker with a restart policy restart the process. A directly launched binary (including a Windows shortcut) prints instructions to reopen it.

## ADR-025 — Package formats by OS and release version
- Inno Setup and ZIP for Windows, an APP in a DMG for each macOS architecture, two Linux tar.gz files with a systemd unit, and one dual-architecture Docker image. Packages ship a self-contained binary without school data or preinstalled media. Uninstallation preserves data.
- Tags must match the root `package.json` version (an `-rc` suffix is allowed) and a changelog entry. Packages and the SHA-256 manifest attach to the GitHub Release; the image stays in GHCR under the same tag without the `v` prefix.

## ADR-026 — Package testing does not require signing
- If all Windows secrets are available, SignTool signs the binary and installer. If all Apple secrets are available, Developer ID signs the APP and DMG, then the DMG is notarized and its ticket stapled. Partial credentials fail the job instead of silently publishing unsigned packages.
- Without secrets the build produces unsigned packages. SmartScreen and Gatekeeper instructions advise checking the source and checksum first. Linux packages and checksums are published without an additional signing scheme.

## ADR-023 — Binary CSP and browser verification
- CSP restricts scripts and connections to the same origin, and images and fonts to local assets or build-generated data URIs. KaTeX uses style attributes; print CSS is authorized by a hash of the exact content served, not a global inline allowance.
- axe is only a Playwright test dependency. The school language is the fallback; device preferences are saved locally so students can choose a language offline.

## ADR-027 — Import multiple-choice questions from Word
- Context: Teachers need local Word import with the same preview as Excel.
- Decision: Use Mammoth only on the server to extract paragraphs and images from DOCX. A pure parser reads question numbers, options, answer keys, points, tags, and stimulus titles. `Stimulus: Judul | Isi` defines a stimulus and `Stimulus: Judul` references it. Preserve formulas written as Markdown math.
- Consequences: Only single-answer multiple choice and the template's plain-text format are supported; native Word equations are not converted. Limit ZIP contents before extraction and store only images from valid questions on commit.

## ADR-028 — Exchange question banks through local packages
- Context: Schools need to share active banks with answer keys and media without internet services or sharing student data.
- Decision: The v1 ZIP contains a manifest, bank JSON, and SHA-256-addressed media. Use portable IDs derived from content and occurrence number for identical questions or stimuli, mapping to local IDs on import. Import creates a new bank owned by the importer, rejects a previously imported bank hash that is still active for that owner, and matches a local subject by code and name without modifying master data. If no local subject matches, store the packaged metadata for re-export.
- Consequences: Checksums detect corruption but do not establish publisher identity. Unknown versions are rejected; later readers must retain v1 support or add an explicit migration. Files contain answer keys and must only be shared with authorized staff.

## ADR-029 — Android exam companion with Capacitor
- Context: Schools can choose an Android exam wrapper without changing ordinary browser exams or the server distribution.
- Decision: The Capacitor local address screen supports QR through ZXing. Run LAN exam pages in a separate WebView with no native bridge, restrict navigation to the server origin, add the `LokalCBTExamAndroid` UA marker, and enable Android screen pinning and `FLAG_SECURE`. Use the existing exam sync engine to report Android activity pauses.
- Consequences: Android manages locking (screen pinning can be declined or exited; full lock task requires managed devices). LAN HTTP is not encrypted; use a dedicated exam network or HTTPS with a device-trusted certificate. Schools that do not use the APK need no new server dependency or installation change.

## ADR-030 — Optional hub design (owner approved, 2026-12-05; not implemented)

- **Context:** Schools can opt to back up published results and receive selected question banks from a hub when internet is available. The hub does not host exams or student login and is not required for LAN functionality.
- **Identity and authentication:** A tenant is one school with a random ID issued when an admin explicitly pairs an installation. Each local server has its own installation ID and key pair. Registration uses a single-use token, requires TLS, and then uses installation identity with short-lived tokens scoped to the tenant and to `results:write` / `banks:read`. Admins can rotate and revoke each installation; do not rely on the school's IP address or domain as identity. Isolate authorization and storage between tenants.
- **Direction and conflicts:** Upload only final results that the school selects. Logical identity consists of tenant, installation, and opaque result ID. Send monotonic revisions and idempotency keys; older revisions must not overwrite newer ones, and different content at the same revision must be flagged for review. The hub never changes local grades. Download immutable bank versions as `.lokalcbt` packages; verify integrity, review, and create a local bank through the import flow. New versions do not overwrite local questions or active exams.
- **Privacy:** The first version sends only per-tenant/per-installation student pseudonyms (HMAC with a key that stays at the school), opaque exam references, final grades, and status. Do not send names, NIS/NISN, usernames, classes, student IP addresses, raw answers, or device data. Admins see a sample payload and choose data and retention before enabling. Proposed retention is 90 days, configurable downward, with tenant deletion on request and access auditing without payload copies.
- **Offline, quotas, and cancellation:** Off by default, with no outbound connection until an admin opts in. The worker uses a persistent queue separate from answers, deletes only after an ACK with an ID, retries timeouts/5xx with backoff and jitter, honors `Retry-After` for 429, and surfaces conflicts/4xx to admins. Proposed initial limits are 1,000 jobs or 50 MiB of queue space per installation, 10 MiB of results per tenant per day, and 64 MiB per package. If a quota is reached, stop syncing and warn without discarding local data. Admins can pause, cancel unsent items, revoke access, and clear the local queue; deletion of uploaded items is a separate audited hub workflow.
- **Consequences and follow-up:** No code, connectivity, or configuration changes at the design stage. After owner approval of scope, privacy, retention, and quotas, split work into hub contract/authorization, results worker, bank download with admin review, and recovery/tenant isolation tests. The hub being unavailable must not interfere with grading, local export, or offline exams.

## ADR-031 — Exam reload on plain-HTTP LAN without a service worker
- Context: Browsers only provide service workers and Cache Storage in a secure context (HTTPS or localhost). On a plain-HTTP LAN, reloading the tab while the server is unreachable shows a browser error page; the ordinary HTTP cache does not serve a document when the connection is refused, so an app-shell fallback without a secure context is not reliable.
- Decision: Keep HTTP as the default. On insecure origins the student client installs a `beforeunload` guard during the exam and while a submission is queued, and shows a warning while the connection status is offline. Answers stay in IndexedDB; once the server is back, opening `/ujian/` resumes the attempt and sends the outbox. Schools that need full offline reload serve the exam over HTTPS with a certificate the devices trust. `e2e/lan-http.spec.ts` maps a non-localhost host name to 127.0.0.1 to test this path.
- Consequences: Students can dismiss the browser prompt and not every WebView shows it; this reduces, but does not eliminate, losing the exam view. A TLS proxy in front of the server makes every student appear as the proxy IP for the per-IP login limit until there is a trusted `X-Forwarded-For` option or built-in TLS.
