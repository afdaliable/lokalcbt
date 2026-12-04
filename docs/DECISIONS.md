# Decisions (ADR)

## ADR-001 — Lisensi AGPL-3.0
- Konteks: pihak lain bisa menjual versi hosted tanpa berbagi kode.
- Keputusan: AGPL-3.0-only. Pemilik repo boleh menggantinya ke MIT nanti.
- Konsekuensi: modifikasi yang dilayankan lewat jaringan wajib dibuka.

## ADR-002 — Embed SPA lewat generated module
- Konteks: binary harus mandiri tanpa folder `dist` di samping.
- Keputusan: `tools/build/build.ts` membuat `apps/server/src/embedded.gen.ts` (import `with { type: "file" }`) saat compile, lalu mengembalikan stub. Saat dev, aset dibaca dari `apps/*/dist`.
- Konsekuensi: diverifikasi dengan menjalankan binary dari folder kosong setelah `dist` dipindah. Lintas target (5 OS) berhasil di Bun 1.1.33.

## ADR-003 — Vite 6 + React 18
- Konteks: Node lokal 20.13 tidak memenuhi Vite 7/8 (`^20.19`).
- Keputusan: pin Vite 6, React 18 (sesuai spesifikasi). Build dijalankan `bunx --bun vite`.

## ADR-004 — Kolom dan indeks di luar Bagian 6
- `exam_sessions.previous_token` (masa tenggang token lama 2 menit), `exams.passing_score` (KKM, default 75), `settings.created_at/updated_at`.
- Tanpa `updated_at`: `exam_items`, `answers`, `attempt_events`, `audit_log`, `login_sessions` (append/upsert murni; `answers` punya `server_ts`).
- `users.username` dan `classes.name` unik hanya untuk baris non-terhapus (partial unique index) agar soft delete tidak memblokir import ulang. Username dinormalisasi (trim + lowercase) di satu fungsi bersama (`normalizeUsername`).
- `PRAGMA foreign_keys=ON` dipasang di setiap koneksi (tes membaca balik keempat pragma).

## ADR-005 — Migrasi di-inline ke TypeScript
- Konteks: `migrate()` Drizzle membaca folder dari disk, tidak ada di binary.
- Keputusan: `tools/build/gen-migrations.ts` mengubah `migrations/*.sql` menjadi `migrations.gen.ts` (di-commit); migrator sendiri mencatat tag di tabel `_migrations`, tiap migrasi dalam satu transaksi. Jalankan skrip itu setelah `drizzle-kit generate`.

## ADR-006 — Biaya argon2id
- Konteks: 300 hash harus < 3 detik di mini PC; 500 login bersamaan harus muat di RAM.
- Keputusan: staf/admin `m=19456 KiB, t=2` (batas bawah OWASP); siswa `m=4096 KiB, t=1` (password awal acak 6 karakter dan memang dicetak di kartu). Format hash menyimpan parameternya, jadi verifikasi tetap jalan jika diubah.
- Ukur: 300 hash paralel siswa ≈ 0,18 s (16 core); staf-cost ≈ 1,6 s.

## ADR-007 — SheetJS dari tarball resmi, Zod 4
- `xlsx` di npm (0.18.5) punya CVE prototype-pollution/ReDoS; dipakai build 0.20.3 dari `cdn.sheetjs.com` (dipasang sekali; runtime tetap offline).
- Zod terpasang versi 4 (terbaru); API yang dipakai kompatibel.

## ADR-008 — CSRF memakai Host, bukan port tetap
- Origin dibandingkan dengan header `Host` permintaan agar proxy dev Vite (5173) dan binary (8080) sama-sama jalan.

## ADR-009 — Import siswa tanpa state server
- Pratinjau dan commit mengunggah file yang sama; server mem-parse ulang. Commit hanya memasukkan baris valid (error/duplikat dilewati dan dilaporkan), dalam satu transaksi.
