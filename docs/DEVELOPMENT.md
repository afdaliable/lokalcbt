# Development guide

## Prerequisites

| Tool | Version | Used for |
|---|---|---|
| [Bun](https://bun.sh) | **≥ 1.4.5** | runtime, package manager, unit tests, compiler. Older versions (e.g. 1.1.x) cannot read `bun.lockb` and crash the exam server |
| Node.js | 20+ (22 in CI) | Playwright runs under Node |
| Chromium | Playwright's build | E2E (`node node_modules/@playwright/test/cli.js install chromium`; `CHROMIUM_PATH` overrides) |
| k6 | optional | `bun run loadtest` |
| JDK 21, Android SDK 35 | optional | only for `apps/exam-android` |
| Inno Setup, `hdiutil` | optional | only to build Windows/macOS packages on those OSes |

## Everyday commands

| Command | What it does |
|---|---|
| `bun install --frozen-lockfile` | install workspaces |
| `bun run dev` | server on `:8080` with watch, Vite dev servers for `web` (`:5173`, proxies `/api`) and `exam` |
| `bun run check` | Biome lint + `tsc` in every workspace + unit/integration tests. **Must be green before every commit** |
| `bun run lint` / `typecheck` / `test` | the three parts separately |
| `bun run build` | build both SPAs and compile `dist/lokalcbt-<os>-<arch>` for the host (`.exe` on Windows) |
| `bun run build:all` | compile all five targets |
| `bun run package` | build OS packages for the host into `dist/release/` |
| `bun run test:e2e` | build the binary, then run Playwright journeys (`e2e/phaseN.spec.ts`) |
| `bun run seed -- --students 300` | fill a dev database with demo data |
| `bun run loadtest` | k6 scenario (see [`LOADTEST.md`](LOADTEST.md)) |
| `bun run docs:api` | regenerate [`API.md`](API.md) |
| `bun run notices` | regenerate [`../THIRD-PARTY-NOTICES.md`](../THIRD-PARTY-NOTICES.md) |

Run the binary without a school setup: `./dist/lokalcbt-linux-x64 --demo --data-dir /tmp/lcbt-demo` (only with an empty directory; demo accounts use well-known passwords, never use it for real exams).

## Testing rules

- Unit/integration tests live in `apps/server/test`, `packages/shared/test` and `apps/exam/test`. The root `test` script lists these folders explicitly; **a folder that is not listed runs zero tests while `check` stays green.** When you add one, register it and confirm the test count went up.
- Test first for scoring, sync, timer, shuffle and token logic. Never skip a test to make CI pass.
- Server tests use `makeApp()` (in-memory SQLite, temp media dir). Authorization is table-driven in `authz-matrix.ts`; new routes need a row.
- E2E uses real binaries on dedicated ports (8201–8210, one per spec file; `lan-http.spec.ts` maps `lan.lokalcbt.test` to 127.0.0.1 to get a non-secure origin). `LOKALCBT_FIELD_REHEARSAL=1` enables the heavy 300-student k6 rehearsal; `PHASEn_SCREENSHOTS=<dir>` saves screenshots.
- Check UI at 360×640, 768×1024 and 1366×768, and keep the browser console clean in E2E journeys.

## Database changes

1. Edit `apps/server/src/db/schema.ts`.
2. `cd apps/server && bunx drizzle-kit generate`.
3. `bun tools/build/gen-migrations.ts` (inlines SQL into `migrations.gen.ts`), commit both.
4. Never edit a migration that has shipped; add a new one. In parallel branches, regenerate yours after rebasing (the journal conflicts otherwise).

## Adding an API route

1. Implement it in `apps/server/src/modules/<module>/index.ts` behind `requireRole(...)`; validate input with a Zod schema from `packages/shared`.
2. Write audit entries (`lib/audit.ts`) for any staff mutation.
3. Add a row to `apps/server/test/authz-matrix.ts` and a behavior test.
4. `bun run docs:api`.

## i18n

UI text goes through the dictionaries in `packages/shared/src/i18n` (Indonesian default, English supported). Add keys to both languages; tests fail on missing keys. Some older admin screens still contain Indonesian literals; migrating them is a welcome contribution.

## Android companion

See [`apps/exam-android/README.md`](../apps/exam-android/README.md). CI builds a debug APK on changes under that folder.

## Release (maintainers)

1. Move `[Unreleased]` entries in `CHANGELOG.md` under a new `## [X.Y.Z] - YYYY-MM-DD` heading (the release job reads that exact heading shape) and bump the version in the root `package.json`.
2. `bun run check && bun run test:e2e`.
3. Tag `vX.Y.Z` (or `vX.Y.Z-rc.N` for a pre-release) and push the tag; `release.yml` builds and publishes. Tags with a version that does not match `package.json` fail on purpose.
4. Verify installers on each OS; see "Blocked / not verified" in [`PROGRESS.md`](PROGRESS.md).
