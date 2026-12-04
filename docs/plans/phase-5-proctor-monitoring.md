# Fase 5 — Monitoring pengawas

**Prasyarat:** Fase 4 (attempt, heartbeat, events). Bisa paralel dengan fase 6. Modul: `apps/server/src/modules/proctor/`, `lib/sse-hub.ts`; UI di `apps/web` (peran `proctor` saat ini hanya melihat pesan placeholder di `Shell` — ganti dengan halaman pengawas).

## Tujuan
Pengawas melihat ruang secara realtime (≤3 detik), mengelola token, dan menindak peserta; semua aksi tercatat di `audit_log`.

## Server
- **SSE hub** (in-memory, `lib/sse-hub.ts`): `subscribe(sessionId) → ReadableStream`, `publish(sessionId, event)`. Event: `participant` (snapshot satu peserta), `session` (token, status, sisa rotasi), `snapshot` (penuh, dikirim saat connect/reconnect). Kirim komentar `: ping` tiap 15 detik; bersihkan pelanggan saat koneksi putus (`request.signal.abort`). Simpan `Last-Event-ID` sederhana atau cukup kirim `snapshot` ulang. Agregasi: gabungkan perubahan per peserta dan kirim paling cepat tiap 1 detik (batasi beban saat 500 peserta × heartbeat).
- `GET /api/sessions/:id/stream` — SSE; admin, teacher, proctor. `GET /sessions/:id/participants` (sudah dijanjikan fase 3) kini juga memuat progres.
- **Data per peserta:** nama, kelas, status, `answered/total` (hitung dari `answers` — pakai query agregat/materialisasi di memori dari BatchWriter, **jangan** N+1), sisa waktu (`deadlineAt − now`), `last_seen_at`, status koneksi (online bila `last_seen_at` < 45 detik), jumlah peristiwa mencurigakan (`blur`+`fullscreen_exit`; tandai merah setelah **N kali, default 3**, atur di `settings.suspiciousThreshold`).
- **Aksi** (tiap aksi → `audit(db, actorId, action, "participant", pid, payload)` dan `publish`), peran admin/teacher/proctor:
  - `POST /sessions/:id/participants/:pid/reset-login` — cabut `login_sessions` aktif siswa itu (`revokeUserSessions`) dan kosongkan `device_id`; jawaban tetap aman; siswa bisa login dari perangkat baru dan lanjut attempt yang sama.
  - `POST …/add-time` `{minutes}` (+5/+10/+15/kustom) — naikkan `extra_minutes` dan `attempts.deadline_at`; heartbeat berikutnya membawa `deadlineAt` baru (siswa melihat ≤20 detik).
  - `POST …/force-submit` — submit `reason:"proctor"` memakai jawaban tersimpan; heartbeat siswa → `force_submitted`.
  - `POST …/block` / `unblock` — status peserta `blocked` ↔ sebelumnya; heartbeat → `blocked` (layar terkunci).
  - `POST /sessions/:id/participants/add-time-all` `{minutes, roomId?}` — massal; transaksi tunggal.
  - `POST /sessions/:id/message` `{participantId?, text}` — pesan opsional yang dibawa heartbeat (`message`).
  - `GET /sessions/:id/participants/:pid/events` — log peristiwa.
  - `/open`, `/close`, `/rotate-token` dari fase 3 dipakai di UI pengawas.
- **Berita acara:** tabel baru `session_minutes(id, session_id UNIQUE, supervisor_name, notes, created_at, updated_at, updated_by)` → migrasi baru (ikuti alur migrasi di README) + ADR (nomor bebas berikutnya). `GET/POST /sessions/:id/minutes` menyimpan catatan; **hadir/tidak hadir dihitung otomatis** (peserta dengan attempt vs tanpa). Halaman cetak HTML `GET /sessions/:id/minutes/print` (A4, logo & nama sekolah, tabel hadir/tidak hadir, catatan, tanda tangan) — pola sama seperti `modules/cards`.
- Otorisasi: pengawas hanya untuk sesi yang boleh ia akses (admin/guru: semua; pengawas: semua sesi `open|scheduled` — catat keputusan; opsi: tautkan ke ruang). Siswa 403 pada semua endpoint ini. Tambahkan ke matriks authz.

## Sisi client siswa (tambahan ke `apps/exam`)
Pastikan event anti-curang, watermark, dan tampilan `blocked/force_submitted/message` dari heartbeat bekerja end-to-end (sebagian dibuat di fase 4; lengkapi bila belum).

## UI pengawas (`apps/web`)
Login pengawas → pilih sesi (filter ruang) → halaman monitor: **token besar** + hitung mundur rotasi + tombol "Rotasi sekarang"; tabel realtime (nama, kelas, status, progres x/y, sisa waktu, terakhir terlihat, koneksi, peristiwa mencurigakan — merah di atas ambang); aksi per baris dengan **dialog konfirmasi berteks jelas** untuk paksa selesai/blokir; aksi massal; panel log peristiwa; tombol berita acara (form + cetak). Reconnect SSE otomatis (EventSource sudah otomatis + tampilkan indikator "terputus, menyambung ulang"). Responsif (tablet 768×1024 utama, HP 360×640 tetap bisa dipakai), aksesibel (tabel punya header, tombol bernama jelas).

## Tes dan kriteria penerimaan
- Unit: SSE hub (subscribe/publish/cleanup), agregasi throttle, ambang peristiwa.
- E2E (`e2e/phase5.spec.ts`): pengawas melihat progres siswa berubah **≤3 detik**; reset login membuat siswa di perangkat kedua bisa masuk; tambah waktu mengubah timer siswa ≤20 detik; paksa selesai & blokir bekerja (siswa melihat layar yang benar) dan **semuanya tercatat di `audit_log`**; SSE **pulih otomatis setelah putus** (matikan/hidupkan koneksi atau restart handler uji); berita acara tercetak (PDF/screenshot diperiksa).
- Matriks authz diperluas; `bun run check` hijau; PROGRESS + ADR (tabel `session_minutes`, aturan akses pengawas).

## Jebakan
- Jangan hitung progres dengan `COUNT(*)` per peserta tiap event; 500 peserta × refresh akan melumpuhkan SQLite. Simpan agregat di memori (diperbarui oleh BatchWriter saat flush) atau satu query `GROUP BY attempt_id` yang di-cache 1–2 detik.
- Reset login ≠ hapus jawaban. Tes: jawaban sebelum reset masih ada setelah login baru.
- SSE melalui proxy/gzip: matikan buffering (header `Cache-Control: no-cache`, `X-Accel-Buffering: no`), jangan kompres stream.
