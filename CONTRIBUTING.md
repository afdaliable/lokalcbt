# Contributing to LokalCBT

Thanks for helping. LokalCBT is an offline-first exam system for schools; reliability during an exam matters more than features. Please read this page, [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) and the [Code of Conduct](CODE_OF_CONDUCT.md) before your first pull request.

## Ground rules

- **Language:** UI strings in Indonesian (English via the i18n dictionaries); code, comments, commits and PR text in English. Docs may be English or Indonesian; user guides for schools are Indonesian.
- **Commits:** [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, `test:`, `chore:` …), one logical change each.
- **Tests first** for scoring, answer sync, timer, shuffling and token logic. No skipped or deleted tests to get green.
- **Decisions:** anything that changes the stack or core data model needs an ADR in [`docs/DECISIONS.md`](docs/DECISIONS.md) (context → decision → consequences). Use the next free number.
- **Spec:** [`PROMPT.md`](PROMPT.md) is the original specification; if code and spec disagree, record the difference in an ADR.

## Hard rules (a PR that breaks one is rejected)

1. Never send answer keys, rubrics or `scoring_json` to the student browser.
2. Never delete an outbox item before the server acknowledged it; never write answers per request without the `BatchWriter`.
3. No plaintext passwords (only `plain_initial_password` for printed cards).
4. No CDN, telemetry or internet access at runtime. The opt-in update check is the only outbound call and is off by default.
5. No heavy dependencies (Redis, Postgres, Electron, Next.js, large UI kits) without an ADR.
6. Do not claim the app "prevents cheating". Features detect, log and deter.

## Getting started

```sh
bun --version              # must be >= 1.4.5 (older Bun cannot read bun.lockb)
bun install --frozen-lockfile
bun run check              # biome + typecheck + unit tests, must be green
bun run dev                # server + web + exam dev servers
```

End-to-end tests need Node and Chromium: `bun run test:e2e` (see [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md)).

## Pull request checklist

- [ ] `bun run check` passes locally (CI runs it plus `build` and Playwright E2E).
- [ ] New logic has tests; a new test folder is added to the root `test` script and the test count went up (an unlisted folder silently runs zero tests).
- [ ] New API routes have a row in `apps/server/test/authz-matrix.ts`; regenerate `docs/API.md` with `bun run docs:api`.
- [ ] Schema change → `drizzle-kit generate`, then `bun tools/build/gen-migrations.ts`; commit both. Never edit an applied migration.
- [ ] Dependency change → `bun run notices` to refresh `THIRD-PARTY-NOTICES.md`.
- [ ] User-visible strings go through the i18n dictionaries; UI checked at 360×640.
- [ ] Docs and `CHANGELOG.md` (`[Unreleased]`) updated.

## Working in parallel

Use one branch (or git worktree) per change and merge in dependency order. Parallel schema changes conflict in `meta/_journal.json`: on merge, delete your generated migration, rebase on `main` and generate it again. ADR numbers are assigned at merge time.

## Forks and deployments (AGPL-3.0)

LokalCBT is licensed under **AGPL-3.0-only**. If you modify it and let people use it over a network (for example a school LAN), section 13 requires you to offer those users the corresponding source of your modified version. Simplest way: keep your fork public and link it from your deployment.

Forks should also change the hard-coded upstream repository in `apps/server/src/modules/system/updates.ts` (used by the opt-in update check) and the image/owner names in `.github/workflows/release.yml` and the docs.

## Reporting bugs and security issues

Bugs and ideas: GitHub issues (templates provided). Vulnerabilities: privately, see [`SECURITY.md`](SECURITY.md).
