# Changelog

Notable changes to LokalCBT are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Diubah
- Di LAN HTTP (tanpa Service Worker), halaman ujian meminta konfirmasi sebelum dimuat ulang atau ditutup dan memperingatkan siswa saat server tak terjangkau; E2E baru menguji reload saat server mati pada origin non-localhost.

## [0.1.0] - 2026-12-05

### Added
- Offline installation with a self-contained binary and packages for Windows, macOS, Linux, and Docker.
- System and Settings pages: exam address and QR code, server monitoring, scheduled backups, downloads, and restore.
- Demo mode with 300 students, 90 questions, two ready-to-use exams, and one scheduled session.
- Excel templates for importing students and questions, plus guides for operators, teachers, and proctors.
- Optional update checks without telemetry or automatic installation.
- Word (.docx) multiple-choice import, question bank exchange via `.lokalcbt` packages, and an Android companion app (debug APK).
- Open-source files: AGPL-3.0 license, bilingual README, contributing guide, security policy, code of conduct, issue/PR templates, generated API reference, development and deployment guides, and `THIRD-PARTY-NOTICES.md`.
