# Security policy

LokalCBT runs school exams on a trusted local network. Please report vulnerabilities privately so a fix can ship before details are public.

## Reporting a vulnerability

- Use GitHub's **private vulnerability reporting**: [Report a vulnerability](https://github.com/afdaliable/lokalcbt/security/advisories/new). Do not open a public issue for anything exploitable.
- Include the version (`/api/health` or the footer), how you run it (binary, Docker, OS), reproduction steps, and impact.
- If private reporting is unavailable, open a public issue that says only "security contact requested" (no details) and a maintainer will follow up.

You can expect an acknowledgement within a few days and a fix or mitigation plan once the issue is confirmed. This is a volunteer-run project; there is no bug bounty and no guaranteed response time.

## Supported versions

Only the latest release receives security fixes. The project is pre-1.0 (`0.x`); upgrade to the newest tag before reporting.

## Scope and threat model

In scope: the server (`apps/server`), the staff and student web apps, the Android companion app, release packaging, and the backup/restore path.

Design assumptions you should know before reporting (details and evidence in [`docs/SECURITY-REVIEW.md`](docs/SECURITY-REVIEW.md)):

- The exam network is a **trusted, isolated LAN over plain HTTP**. Traffic is not encrypted by default; run it on a network you control, or put a TLS-terminating proxy in front. Behind a proxy, per-IP login rate limiting sees the proxy's address: `trustProxy` exists in the code (`createApp`) but is not yet exposed as a runtime setting.
- Answer keys, rubrics and scoring data are never sent to the student browser. A bypass of that rule is a high-severity bug.
- Anti-cheating features (event logging, watermark, optional User-Agent filter, Android companion) are **deterrence and detection, not prevention**. A student defeating them on their own device is not a vulnerability; the project does not claim to stop cheating.
- Printed participant cards contain initial passwords. Treat them as credentials.
- Out of scope: denial of service by a user who already holds valid credentials on the LAN, physical access to the server, social engineering, and findings that need a modified client with the server operator's own admin account.

## Hardening checklist for operators

Never expose the exam port to the internet, keep the host patched, back up before each exam day (see [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md)), restrict the database folder to the service account, and change the seeded demo admin password (`--demo` must never be used in production).
