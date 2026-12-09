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

Pre-1.0, feature complete for the original specification ([English overview](docs/PROJECT-HISTORY.md) · [Bahasa Indonesia original](PROMPT.md)). `main` passes 606 unit/integration tests and 11 Playwright journeys, including a rehearsal with 300 simulated plus 3 real students under network disruption (0 lost answers). A 500-VU, 15-minute load test is documented in [`docs/LOADTEST.md`](docs/LOADTEST.md).

Known gaps, stated plainly (details in [`docs/PROGRESS.md`](docs/PROGRESS.md)):

- **No tagged release yet.** The release workflow, GHCR image publishing and signing have not run on GitHub. Windows/macOS installers and ARM64 binaries have not been verified natively.
- Traffic on the LAN is plain HTTP. Use an isolated network. Browsers disable service workers and Cache Storage on plain HTTP (except localhost), so on a typical school LAN a student who **reloads the tab while the server is unreachable** cannot reopen the exam until the connection returns; answers already entered stay safe in IndexedDB. On such origins the exam page asks for confirmation before it is left and warns students not to reload while the server is unreachable; `e2e/lan-http.spec.ts` covers this case on a non-localhost origin. Full offline reload needs HTTPS with a certificate the devices trust (see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md#https-and-offline-reload)).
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

## Installation

> **No tagged release yet.** The downloads and Docker image below will be available after the first release. Until then, build from source as shown above. To create packages yourself, run `bun run build:all` for all five binaries and `bun run package` for host-OS packages in `dist/release/`.

### Windows

1. Download `LokalCBT-Setup-x.y.z.exe` from [GitHub Releases](https://github.com/afdaliable/lokalcbt/releases) and verify its SHA-256 against `SHA256SUMS.txt`.
2. Run the installer. If SmartScreen warns you, verify the source and checksum before selecting **More info → Run anyway**.
3. Open **LokalCBT** from the desktop or Start menu. If prompted by Windows Firewall, allow access only on the school's private network.
4. Complete initial setup in the browser on the server. Data is stored in `%ProgramData%\LokalCBT` and is kept when the app is uninstalled.

**Portable option:** Extract `lokalcbt-windows-x64.zip` to a writable folder, including on a USB drive, and open `lokalcbt.exe`. Data is stored in `data` next to the program. Close LokalCBT before removing the drive.

### macOS

1. Check **About This Mac**: Apple silicon uses `arm64`; Intel uses `x64`. Download the matching DMG and verify its SHA-256.
2. Open the DMG and copy **LokalCBT.app** to **Applications**.
3. Open it. If Gatekeeper blocks a package whose source and checksum you have verified, try right-clicking and selecting **Open**. On newer macOS versions, use **System Settings → Privacy & Security → Open Anyway**.
4. Complete initial setup in the browser on the server. Data is stored in `~/Library/Application Support/LokalCBT`.

### Linux (systemd)

1. Download `lokalcbt-linux-x64.tar.gz` or `lokalcbt-linux-arm64.tar.gz` for your processor and verify its SHA-256.
2. Extract the package, open a terminal in the extracted folder, and run `sudo ./install.sh`.
3. Run `journalctl -u lokalcbt -n 40` to see the server address and port. Open the address in a browser and complete initial setup. Data is stored in `/var/lib/lokalcbt`.

To run without a service, run `./lokalcbt` from the extracted directory; data is stored in `data` next to the program. `sudo ./uninstall.sh` removes the service and program but preserves the data.

### Docker (optional)

1. Pull `ghcr.io/afdaliable/lokalcbt:x.y.z` using the release tag (amd64 or arm64). If the registry requires sign-in, use an account with package access.
2. Run the following command, replacing `x.y.z`:

   ```sh
   docker run -d --name lokalcbt --restart unless-stopped -p 8080:8080 \
     -v lokalcbt-data:/data ghcr.io/afdaliable/lokalcbt:x.y.z
   ```

3. Open `http://localhost:8080/` on the server and complete initial setup. Share the **host server's** IP address, not the container's IP address.

### Open an exam, back up data, and troubleshoot

1. Connect the server and student devices to the same school network. In **System → Student exam address** (**Sistem → Alamat ujian siswa**), print the QR code or write `http://SERVER-IP:PORT/ujian/` on the board. Test it from a student device before the exam.
2. In **System** (**Sistem**), create a backup (**Buat cadangan sekarang**) and download the ZIP with media (**Unduh ZIP + media**). Keep a copy on another secure device. Automatic backups run every 30 minutes while a session is open and every 24 hours otherwise.
3. To restore, wait until sessions have ended. In **System**, select the ZIP, type `RESTORE`, and confirm. The Linux service, macOS launcher, and Docker with a restart policy restart automatically. If you launched the binary directly, reopen LokalCBT and reload the browser page.
4. If students cannot connect, check that they are not using a guest network that isolates devices, that the address uses the school's LAN IP, that the private-network firewall allows the app, and that the port matches the one shown in the terminal or **System**. If the server browser does not open, go to `http://localhost:8080/` or use the port printed at startup.
5. If the IP or port changes, reprint the QR code. Do not expose the exam port to the internet. See the [Operator guide](docs/OPERATOR-GUIDE.md) for student browser restrictions and further troubleshooting.

## Documentation

School guides: [Operator](docs/OPERATOR-GUIDE.md) · [Teacher](docs/TEACHER-GUIDE.md) · [Proctor](docs/PROCTOR-GUIDE.md). Templates: [students](templates/import-siswa.xlsx) · [questions](templates/import-soal.xlsx).

See the [documentation index](docs/README.md) for Indonesian guides, deployment, architecture, the HTTP API, the sync protocol, security and load test results, and architecture decisions. See the [changelog](CHANGELOG.md) for release history.

## Contributing

Contributions are welcome: bug reports, translations, docs, tests, features. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately per [`SECURITY.md`](SECURITY.md).

## License

[AGPL-3.0-only](LICENSE). Because students use LokalCBT over a network, anyone who modifies it and lets others use that version must offer them the corresponding source (AGPL §13). Third-party components: [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md).
