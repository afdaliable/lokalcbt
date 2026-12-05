# Original specification and phase plans

This is an English overview of the [original specification](../PROMPT.md) and [archived phase plans](plans/README.md). The Indonesian documents are kept as historical records. For current behavior and open gaps, see the [architecture](ARCHITECTURE.md), [decision records](DECISIONS.md), and [progress log](PROGRESS.md).

## Original specification

- **Product and scope (§1–2):** Run school exams on a local network from a single server without requiring internet during exams. Operators manage the school and sessions, teachers prepare and grade exams, proctors monitor sessions, and students take exams in a browser. Reliability of answers comes first; exam integrity measures detect and log suspicious events rather than guaranteeing prevention.
- **Implementation and data (§3–6):** Bundle the Bun/Hono server and two web apps into one binary. Use SQLite in WAL mode with batched answer writes, question banks with six question types, and deterministic question and option ordering.
- **Exam workflows and offline contract (§7–8):** Schedule classes and rooms with rotating tokens, download a question package without answer keys, save answers locally before syncing, and remove queued changes only after server acknowledgement. Use a server-adjusted timer and idempotent submission. Proctors can monitor progress and grant extra time.
- **Security, targets, and acceptance (§9–16):** Require role-scoped access, local assets at runtime, and tests for answer retention during network disruption. Targets include at least 500 concurrent students, p95 answer and heartbeat latencies below 300 ms and 150 ms respectively, a student bundle below 200 KB gzip excluding KaTeX, and startup below five seconds with one million answers. These are specification targets, not claims that every target has been verified.

## Archived phase plans

Phases 0–2 established the repository and stand-alone binary, database/auth/setup and school data, then question banks and media. The remaining plans built on that work:

| Phase | Planned work |
|---|---|
| [3 — Exams and sessions](plans/phase-3-exams-sessions.md) | Fixed and randomized exams, preview, session scheduling and token rotation, and initial internationalization. |
| [4 — Offline-first student client](plans/phase-4-student-client-offline.md) | Exam launch, answer outbox and batch writes, timer, attempt state, and offline submission testing. |
| [5 — Proctor monitoring](plans/phase-5-proctor-monitoring.md) | Live progress via SSE, proctor controls, audit events, and printable session minutes. |
| [6 — Grading and analysis](plans/phase-6-grading-analysis.md) | Automatic scoring, anonymous essay grading, publication, item analysis, and Excel export. |
| [7 — Release and operations](plans/phase-7-release-ops.md) | Cross-platform packaging, system settings, backups, restore, and demo mode. |
| [8 — Hardening](plans/phase-8-hardening.md) | Security and accessibility review, load testing, and a rehearsal with simulated and browser students under disruption. |
| [9 — Post-MVP](plans/phase-9-post-mvp.md) | Word import, portable bank exchange, the Android companion, and an optional hub design. |

The original dependency order was phases 3 → 4 → 5 and 6 (which could run in parallel) → 7 → 8 → 9. The MVP rehearsal tied the major workflows together, from importing students and questions through disruption recovery, grading, and export, with zero missing answers as the acceptance criterion.
