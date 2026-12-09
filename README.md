# LokalCBT

[![CI](https://github.com/afdaliable/lokalcbt/actions/workflows/ci.yml/badge.svg)](https://github.com/afdaliable/lokalcbt/actions/workflows/ci.yml) [![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE) [![Release](https://img.shields.io/github/v/release/afdaliable/lokalcbt?include_prereleases)](https://github.com/afdaliable/lokalcbt/releases) [![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

**English** · [Bahasa Indonesia](README.id.md)

Offline-first computer-based testing (CBT) for schools. One program on one computer becomes the exam server; students sit the exam in a browser on the school LAN. **No internet is needed while an exam runs**, and answers survive Wi-Fi drops: every answer is saved on the student's device first and synced to the server afterwards.

Built for Indonesian schools (UI in Indonesian, English available), usable anywhere.

![Live proctor monitor](docs/screenshots/pantau-sesi.png)

## Features

- **One binary, no setup hell.** Compiled with Bun: embeds the API, both web apps and SQLite migrations. Packages for Windows, macOS, Linux (systemd) and Docker. Prints the LAN address and a QR code for students on start.
- **Four roles.** Admin (school, users, sessions, backups), teacher (question banks, exams, grading, analysis), proctor (live monitoring and audited actions), student (exam client).
- **Question banks.** Six question types (single/multiple choice, true/false, matching, short answer, essay), stimuli (reading passages), images/audio, Markdown with KaTeX math, tags, archive. Import and export via Excel (+media ZIP), Word (`.docx` multiple choice) and portable `.lokalcbt` packages.
- **Exams and sessions.** Fixed or random selection from banks, deterministic shuffling per student, scheduled sessions per class and room, 6-letter session tokens with rotation, per-student extra time.
- **Offline-first student client.** IndexedDB outbox, server-acknowledged sync with zero answer loss tested under network drops, server-clock-corrected timer. Where the browser allows a service worker (HTTPS or localhost), the exam page and media are cached so a tab can even reload offline; on a plain-HTTP LAN the IndexedDB answer queue still protects every answer while the page stays open.
- **Live proctoring.** Server-sent events, reset login, add time, block, force submit, messages, event log (tab switches, reconnects), printable minutes.
- **Grading and analysis.** Automatic scoring at submit, anonymous essay marking, published results, item analysis (difficulty, discrimination, distractors, KR-20/alpha), Excel exports.
- **Operations.** Scheduled `VACUUM INTO` backups, ZIP backup with media, guarded restore, system info page, opt-in update check (off by default, no telemetry).
- **Android companion (optional).** Capacitor "exam browser" with screen pinning, screenshot blocking and exit reporting.

| Student view | Operator console |
|---|---|
| ![Exam preview](docs/screenshots/pratinjau-ujian.png) | ![System page](docs/screenshots/sistem-operator.png) |

## Status

Pre-1.0, feature complete for the original specification ([`PROMPT.md`](PROMPT.md)). `main` passes 606 unit/integration tests and 11 Playwright journeys, including a rehearsal with 300 simulated plus 3 real students under network disruption (0 lost answers). A 500-VU, 15-minute load test is documented in [`docs/LOADTEST.md`](docs/LOADTEST.md).

Known gaps, stated plainly (details in [`docs/PROGRESS.md`](docs/PROGRESS.md)):

- **No tagged release yet.** The release workflow, GHCR image publishing and signing have not run on GitHub. Windows/macOS installers and ARM64 binaries have not been verified natively.
- Traffic on the LAN is plain HTTP. Use an isolated network. Browsers disable service workers and Cache Storage on plain HTTP (except localhost), so on a typical school LAN a student who **reloads the tab while the server is unreachable** cannot reopen the exam until the connection returns; answers already entered stay safe in IndexedDB. Serve the exam over HTTPS (for example a TLS proxy with a locally trusted certificate) if you need offline reload. The E2E tests run on localhost, so this exact LAN case is not covered by tests.
- English translation is incomplete for some admin screens; Indonesian is complete.
- A school pilot on production devices has not happened. Run one before relying on it for high-stakes exams.
- Android lock-task needs managed devices; physical-camera QR scanning is untested.
- LokalCBT **detects and logs** suspicious behavior. It does not and cannot guarantee that cheating is prevented.

## Quick start (from source)

Requires **Bun ≥ 1.4.5** (older versions cannot read the lockfile).

```sh
git clone https://github.com/afdaliable/lokalcbt.git && cd lokalcbt
bun install --frozen-lockfile
bun run build                                   # writes dist/lokalcbt-<os>-<arch> (.exe on Windows)
./dist/lokalcbt-linux-x64 --demo --data-dir ./demo-data   # your OS/arch name; demo school with 300 students, 90 questions
```

Open the printed address. Demo admin: `admin` / `admin12345` (demo only, never for real data). For development use `bun run dev` and `bun run check`; see [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md).

## Documentation

Start at [`docs/README.md`](docs/README.md): deployment and operations, architecture, HTTP API, sync protocol, security review, load test results, ADRs, and Indonesian guides for operators, teachers and proctors.

## Contributing

Contributions are welcome: bug reports, translations, docs, tests, features. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately per [`SECURITY.md`](SECURITY.md).

## License

[AGPL-3.0-only](LICENSE). Because students use LokalCBT over a network, anyone who modifies it and lets others use that version must offer them the corresponding source (AGPL §13). Third-party components: [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
