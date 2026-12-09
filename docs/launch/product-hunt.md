# Product Hunt launch kit

Drafts for the maintainer to paste. Nothing here is submitted automatically. Claims match `docs/PROGRESS.md`: the current release is a pre-release, Windows/macOS installers are built in CI but not yet run on real machines, and there has been no school pilot. Do not launch with wording that says otherwise.

## Fields

| Field | Text |
|---|---|
| Name | LokalCBT |
| Tagline (≤ 60) | Run school exams on your LAN. No internet needed. |
| Link | https://github.com/afdaliable/lokalcbt |
| Pricing | Free, open source (AGPL-3.0) |
| Topics | Education, Open Source, Developer Tools |
| Description (≤ 260) | LokalCBT turns one school computer into an exam server. Students sit computer-based tests in a browser over the LAN; answers are saved on their device first and synced later, so Wi-Fi drops don't lose work. One binary, four roles, self-hosted, no telemetry. |

## Maker's first comment

Many Indonesian schools run CBT (ujian berbasis komputer) on unreliable Wi-Fi and little or no internet. LokalCBT is built for that: one program on one computer becomes the server, students open the address (or scan the QR code) in a browser, and every answer is written to the student's device first, then synced with server acknowledgement.

What it does today:
- Question banks with 6 question types, Markdown + math, Excel/Word import
- Scheduled sessions, random selection and per-student shuffling
- Live proctoring (monitor, add time, force submit, event log)
- Automatic scoring, item analysis, Excel export
- Backups and restore, optional Android exam-browser companion

Honest status: this is a 0.1 pre-release. It has automated tests (including network-drop E2E) but no school pilot yet, and the Windows/macOS installers haven't been run on real machines. Feedback from teachers and school IT staff is what I need most. It does not claim to prevent cheating completely; it records and surfaces suspicious events for proctors.

Built with Bun, Hono, SQLite, React. AGPL-3.0.

## Gallery (in order)

1. `docs/screenshots/pantau-sesi.png` — live proctor monitor
2. `docs/screenshots/pratinjau-ujian.png` — student exam view
3. `docs/screenshots/sistem-operator.png` — operator console
4. Still needed: a 30–60 s screen recording (start server → QR → student answers offline → reconnect). 1270×760 thumbnail/gallery size.

## Before launching

- [ ] Run an installer on real Windows and macOS machines, ideally one pilot exam in a school, then cut a stable `v0.1.0` (the current tag is `-rc`).
- [ ] GHCR package set to public; Docker quick start verified.
- [ ] Project contact for `CODE_OF_CONDUCT.md` (not a personal email).
- [ ] Repository social preview image (Settings → General → Social preview, 1280×640; cannot be set via API).
- [ ] A landing page or at least the README as the link; Product Hunt prefers a website.
- [ ] Launch Tue–Thu, 00:01 PT; be ready to answer comments all day.

## Other places (post only when the release is stable)

- Hacker News "Show HN": title `Show HN: LokalCBT – offline-first exam server for school LANs`; link the repo; first comment = maker's comment above.
- Reddit: r/selfhosted, r/opensource, r/indonesia (Indonesian copy), following each sub's self-promotion rules.
- Indonesian communities: teacher and school-IT groups (Facebook, Telegram, WhatsApp); a Bahasa Indonesia post built from `README.id.md`.
- Lists: awesome-selfhosted (needs a stable release and docs), up-for-grabs.net (needs 'good first issue' issues).
- Dev.to / Medium write-up on the outbox + ack sync design (`docs/SYNC-PROTOCOL.md`).
