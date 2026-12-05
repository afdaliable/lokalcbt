# LokalCBT offline sync protocol

This document defines the sync contract between the student SPA (`/ujian/`) and the Hono server (`apps/server`). The goal is zero answer loss when the school network drops during an exam.

## 1. Core principles
1. **The server is the source of truth** for answer keys, scores, and deadlines (`deadlineAt`). Answer keys (`answer_key_json`), `scoring_json`, rubrics, numeric tolerances, and lists of correct answers are never sent to the student browser.
2. **Write locally first, send asynchronously.** Every answer change or flag for review is stored in IndexedDB (Dexie tables `answers`, `outbox`, `meta`) in a single readwrite transaction before being sent to the server.
3. **Never remove outbox items before server `ack`.** An item with sequence number `seq` is removed only when the server returns `ackSeq[questionId] >= seq` after a successful SQLite commit.
4. **Last writer wins by monotonic `client_seq`.** Sequence numbers always increase per attempt (`localSeq` in IndexedDB). The server ignores updates with `client_seq <= answers.client_seq` for the current stored answer.

## 2. Downloading the question package (`GET /api/attempts/:id/package`)
- After `POST /api/student/sessions/:id/start` validates the token, session and participant status, and multi-device restrictions, the client downloads the package from `GET /api/attempts/:id/package`.
- The package contains `attemptId`, `serverNow`, `startedAt`, `deadlineAt`, `student`, `exam`, `items` (a safe projection without answer keys), `stimuli`, `media`, `answers` (server-stored answers when resuming), and `packageHash`.
- Where Cache Storage is available, the client downloads all `media` files into `lcbt-media-v1` before opening the question screen so images and audio remain available offline.
- On resume (refresh or device change), the client merges `pkg.answers` with local `answers` in IndexedDB by choosing the highest `seq` per `questionId`.

## 3. Outbox and BatchWriter (`POST /api/attempts/:id/answers`)
### Client (`apps/exam/src/offline/sync.ts`)
- For each answer, increment `localSeq`, write `answers`, and add an item to `outbox` in one Dexie transaction.
- Outbox delivery:
  - Batch every **1.5 seconds** while online, coalescing by `questionId` (send only the highest `seq`).
  - Flush immediately on the `online` event.
  - Flush on `visibilitychange -> hidden` with `fetch(..., { keepalive: true })` (limited to < 56 KB).
  - On failure or offline: retry with exponential backoff of **1 s, 2 s, 4 s, 8 s, up to 15 s**, with ±20% jitter.
- Connection status indicators:
  - **Green (`synced`):** online, outbox empty.
  - **Yellow (`pending`):** online with an outbox item or submission pending.
  - **Red (`offline`):** device offline or last request failed; answers are safe in local storage.

### Server (`apps/server/src/lib/batch-writer.ts`)
- Requests never write answers one by one to SQLite. All answers go through the in-memory `BatchWriter`.
- Flush every **250 ms** or when the queue reaches **500 items**, whichever comes first, in **one SQLite transaction** (`BEGIN IMMEDIATE ... COMMIT`).
- SQLite upsert:
  ```sql
  ON CONFLICT(attempt_id, question_id) DO UPDATE SET
    value_json = excluded.value_json,
    flagged = excluded.flagged,
    client_seq = excluded.client_seq,
    client_ts = excluded.client_ts,
    server_ts = excluded.server_ts
  WHERE excluded.client_seq > answers.client_seq
  ```
- The `enqueueAnswers()` promise resolves (and HTTP `200 { ackSeq, serverNow, deadlineAt, status }` is returned) **only after the SQLite transaction commits**. On failure all promises reject and the client receives no `ack`.
- `ackSeq[questionId]` returns the highest `client_seq` stored in the database, including for duplicate requests or stale `seq` values.
- Noncritical updates (participant `last_seen_at`, `attempt_events`) flush separately about every five seconds.

## 4. Timer and clock jump detection (`apps/exam/src/offline/timer.ts`)
- Every server response (`/package`, `/answers`, `/heartbeat`) includes `serverNow` and `deadlineAt`.
- The client calculates the offset `serverNow - Date.now()` and keeps the **last five samples**. `clockOffset` uses their **median** to reduce the effect of network latency outliers.
- Estimated server time: `Date.now() + clockOffset`.
- If the device clock jumps by more than **30 seconds** relative to the change in `performance.now()` since the last sample, the client switches to the monotonic clock `lastSample.serverNow + (performance.now() - lastSample.perfNow)`.
- `POST /api/attempts/:id/heartbeat` runs every **15 seconds** to sync the latest `deadlineAt` (for example, after a proctor grants extra time) and attempt status (`in_progress`, `blocked`, `force_submitted`, `submitted`).

## 5. Idempotent submission and grace period (`POST /api/attempts/:id/submit`)
- The client sends `{ reason: "student" | "timeout", finalSeqs: Record<questionId, seq> }`.
- The server runs `flushAnswersNow()` first, then verifies each `finalSeqs` entry against `answers` in SQLite.
- If any question has not reached `client_seq >= finalSeqs[qId]`, the server responds **`202 Accepted`** with `{ status: "pending", missing: [...] }`. The client requeues the missing answers and retries submission.
- If all `finalSeqs` are stored, the server sets `attempts.submitted_at`, `submit_reason`, and `session_participants.status = "submitted"`, then calls the `onAttemptSubmitted(attemptId)` hook. Repeated submit requests are **idempotent** (`200 OK`).
- **Post-submit grace period (60 seconds):** `POST /api/attempts/:id/answers` still accepts delayed answer batches up to 60 seconds after `submitted_at` (then responds with `409`).
- **Offline auto-submit:** If the timer reaches `00:00` while offline, the client locks the screen, stores `pendingSubmit` in IndexedDB, and shows “Menunggu koneksi untuk mengirim” (“Waiting for a connection to submit”). When online again, `SyncEngine` drains the outbox and automatically submits.
- **Local cleanup:** After the server confirms submission (`200`), the client removes the package, answers, outbox, and attempt metadata from IndexedDB.

## 6. Server sweeper (`apps/server/src/modules/attempt/sweeper.ts`)
- Runs every **30 seconds** in production.
- Automatically closes unsubmitted attempts when `now > deadlineAt + 120_000` (120-second grace period) or the exam session is `closed`, with `submitReason = "server_close"`.

## 7. Service worker (`/ujian/sw.js`)
- Vite generates it at build time (`apps/exam/vite.config.ts`) with a precache list for core `/ujian/` assets (excluding KaTeX chunks and fonts to keep the precache small).
- **`/ujian/*` navigation and assets:** cache-first with a fallback to `/ujian/index.html`, allowing offline reloads where a service worker is available (HTTPS or localhost).
- **`/media/*`:** cache-first (`lcbt-media-v1`) for question images and audio.
- **`/api/*`:** network-only; never cached by the service worker.
