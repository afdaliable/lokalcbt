# Deployment and operations

For step-by-step school instructions, see the [Operator guide](OPERATOR-GUIDE.md) ([Bahasa Indonesia](PANDUAN-OPERATOR.md)). This page is the technical reference.

> There is **no tagged release yet** (first planned: `v0.1.0`). Until a tag is published, build from source (`bun run build`, see [`DEVELOPMENT.md`](DEVELOPMENT.md)) or use the packaging commands below. The release workflow has not run on GitHub; installers for Windows and macOS have not been verified natively (see [`PROGRESS.md`](PROGRESS.md)).

## Topology

One computer (the **server**) runs LokalCBT. Student and staff devices join the same LAN/Wi-Fi and open `http://<server-ip>:<port>/ujian/` (students) or `/` (staff). Internet is not required. Do **not** publish the port to the internet; traffic is plain HTTP, so use an isolated or trusted network (or terminate TLS in a proxy you control).

Sizing used in testing (see [`LOADTEST.md`](LOADTEST.md)): 500 simulated students, p95 answer write ≈ 253 ms, heartbeat ≈ 5 ms, peak RSS ≈ 127 MB on the test VM. Measure on your own hardware and network before a large exam day.

## Flags, environment and files

| Setting | Flag | Env | Default |
|---|---|---|---|
| Data directory | `--data-dir <path>` | `LOKALCBT_DATA_DIR` | `data/` next to the binary |
| Port | `--port <n>` | `PORT` | `config.json` → `8080`; if busy tries `8081`–`8090` |
| Demo data (empty DB only) | `--demo` | | off |
| Don't open a browser | `--no-browser` | | opens `/setup` or `/` on the server machine |

The data directory contains `lokalcbt.db` (+WAL files), `media/`, `backups/`, `logs/`, `config.json`. Keep it owner-only; it contains student data and password hashes (and initial passwords until changed).

## Installation options

| Platform | Artifact (from a release) | Data location |
|---|---|---|
| Windows | `LokalCBT-Setup-x.y.z.exe` or portable `lokalcbt-windows-x64.zip` | `%ProgramData%\LokalCBT` / `data` next to the exe |
| macOS | `LokalCBT-x.y.z-arm64.dmg` or `-x64.dmg` | `~/Library/Application Support/LokalCBT` |
| Linux | `lokalcbt-linux-{x64,arm64}.tar.gz` → `sudo ./install.sh` (systemd unit `lokalcbt`, user `lokalcbt`, `Restart=always`) | `/var/lib/lokalcbt` |
| Docker | `ghcr.io/<owner>/lokalcbt:x.y.z` (amd64+arm64) | volume mounted at `/data` |

```sh
docker run -d --name lokalcbt --restart unless-stopped -p 8080:8080 \
  -v lokalcbt-data:/data ghcr.io/<owner>/lokalcbt:x.y.z
```

Verify downloads against `SHA256SUMS.txt`. Packages are unsigned unless the release job had signing secrets; Windows SmartScreen / macOS Gatekeeper will warn (ADR-026).

Build packages yourself: `bun run build:all` (five binaries) and `bun run package` (host-OS packages into `dist/release/`).

## First run

Open the server URL, complete the setup wizard (school, time zone, admin account), import students from the Excel template (`templates/import-siswa.xlsx`), create staff, rooms and subjects, print participant cards, then teachers build banks and exams and the admin schedules sessions. In **Sistem** print the student URL/QR.

## Backup and restore

- Automatic `VACUUM INTO` snapshots: every 30 minutes while a session is open, every 24 hours otherwise, newest 48 kept in `backups/`.
- **Sistem → Buat cadangan** creates one on demand; download the ZIP (database + media) and store a copy off the server.
- **Restore** (admin, type `RESTORE`, extra confirmation if a session is open): the file is validated, a safety copy is made, the server exits with code 75 and must be restarted by its supervisor (systemd, Docker restart policy and the macOS launcher do this; for a directly launched binary start it again and reload the page).
- Test a restore periodically on a spare machine.

## Upgrading

Stop the service (or let a quiet period pass), take a backup, install the new version over the old one, start it. Migrations run automatically on start and are one transaction each. Don't upgrade during an open session. Downgrades are not supported; restore the pre-upgrade backup instead.

## HTTPS and offline reload

Browsers only enable the exam Service Worker in a secure context (HTTPS, or `localhost`). On plain-HTTP LAN addresses:

- Answers are kept in IndexedDB and sent once the server is reachable again, without a reload.
- The exam page asks for confirmation before it is reloaded or closed, and shows a "do not reload" warning while the server is unreachable.
- If a student reloads anyway while the server is down, the browser shows a connection error. Open `/ujian/` again once the server is back: the attempt resumes on the same device with its saved answers. Do not clear browser data.

For full offline reload, serve the exam over HTTPS with a certificate every student device trusts (for example a local CA installed on managed devices). LokalCBT has no built-in TLS yet. If you terminate TLS in a reverse proxy, forward the original `Host` header (the CSRF check compares it with `Origin`). The proxy also makes every student share the proxy's IP for the login limit of 10 attempts per 5 minutes per IP, because `X-Forwarded-For` is not trusted, so a full class cannot log in at once through it.

## Optional features

- **Update check** (Pengaturan): off by default; when on, reads the latest GitHub release and shows a notice. Never installs anything, no telemetry.
- **Student User-Agent filter** (`allowed_user_agent_contains`): lets you require e.g. the Android companion app (`LokalCBTExamAndroid`). It is a client claim, not device authentication.
- **Android companion**: [`apps/exam-android`](../apps/exam-android/README.md).

## Troubleshooting

| Symptom | Check |
|---|---|
| Students can't open the URL | Same network (not a guest network that isolates clients), use the LAN IP printed at startup or shown in **Sistem**, allow the app through the private-network firewall, check the port the server actually chose |
| Browser doesn't open on the server | Go to `http://localhost:<port>/` manually; headless servers use `--no-browser` |
| IP/port changed | Reprint the QR from **Sistem** |
| Server won't start, "port in use" | Another instance is running; it will try 8081–8090 automatically |
| Exam server crashes on an old build | Binaries must be built with Bun ≥ 1.4.5 |
| After restore nothing happens | The process exited by design; restart it (see above) |
| Lost admin password | No email reset exists; another admin account can reset it from the staff page, otherwise restore a backup |

Logs: `logs/` in the data directory (and `journalctl -u lokalcbt` on Linux).
