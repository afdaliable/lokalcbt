# Fase 6 — Penilaian, hasil, analisis butir

**Prasyarat:** Fase 4 (attempts/answers, titik `onAttemptSubmitted`). Bisa paralel dengan fase 5. Modul: `modules/grading/`, `modules/report/`. `scoreAnswer` sudah ada di `packages/shared/src/scoring.ts` (6 tipe, teruji) — **pakai, jangan tulis ulang**.

## Penilaian otomatis
- `onAttemptSubmitted(attemptId)` (sinkron di dalam transaksi submit atau job ringan segera sesudahnya): untuk tiap soal di `item_order_json` hitung `auto_points = scoreAnswer(question, value, maxPoints)` (`maxPoints` = `exam_items.points`, atau `questions.default_points` untuk mode acak). Soal tanpa jawaban → baris `answers` dibuat dengan 0 (atau dihitung 0 saat agregasi — putuskan, konsisten dengan analisis butir). Essay → `auto_points = NULL`.
- `attempts.score_max` = jumlah poin maksimal seluruh soal di attempt (bukan hanya yang dijawab). `grading_status`: `auto_done` jika tidak ada essay; `needs_manual` jika ada essay belum dinilai; `final` setelah semua essay punya `manual_points` / difinalisasi.
- **Nilai akhir** = (poin diperoleh / poin maksimal) × 100, dibulatkan 2 desimal; simpan `score_raw`, `score_max`, `score_final`. Poin essay manual dibatasi `0..max_points` (validasi server). Fungsi murni `computeFinalScore(parts)` di `packages/shared`.

## Koreksi uraian
- `GET /api/grading/sessions/:id/essays?by=question|student` (admin, teacher pemilik ujian). Tampilan **per soal untuk semua siswa** (lebih cepat) atau per siswa; rubrik di samping; jawaban **anonim default** (kode peserta acak stabil), opsi tampilkan nama. Hanya guru pemilik ujian/admin.
- `POST /api/grading/answers` `{attemptId, questionId, points, note}` → set `manual_points`, `grader_id`, `grader_note`; hitung ulang nilai attempt; audit.
- `POST /api/grading/sessions/:id/finalize` → semua attempt sesi `final` (tolak bila essay belum dinilai kecuali `force:true` dengan konfirmasi; essay belum dinilai = 0).

## Hasil
- `GET /api/reports/sessions/:id/scores` — tabel nilai per siswa/kelas, rata-rata, tertinggi, terendah, jumlah tuntas (KKM = `exams.passing_score`, default 75), status penilaian.
- `GET /api/student/results` — siswa melihat nilai bila `show_score_after` dan penilaian `final`/`auto_done`; pembahasan hanya jika guru mengaktifkan `allow_review` pasca-ujian (tampilkan jawaban siswa vs kunci **setelah** sesi `closed`; kunci hanya keluar di endpoint ini, tidak pernah saat ujian).

## Analisis butir (`GET /api/reports/sessions/:id/item-analysis`) — fungsi murni di `packages/shared/src/analysis.ts`
Definisi (wajib persis, dengan komentar perhitungan manual di tes):
- **Tingkat kesukaran** `p = rata-rata poin soal / poin maksimal soal`. Kategori: Mudah `p > 0,7`; Sedang `0,3 ≤ p ≤ 0,7`; Sukar `p < 0,3`.
- **Daya beda** `D = p(kelompok atas 27%) − p(kelompok bawah 27%)`. Kelompok = urutkan peserta menurut total skor (tie-break stabil), ambil `ceil(0.27·N)` teratas/terbawah (N kecil → minimal 1). Kategori: Baik `D ≥ 0,4`; Cukup `0,2 ≤ D < 0,4`; Jelek `D < 0,2`; `D < 0` = bermasalah.
- **Pengecoh** (untuk `mcq`): persentase pemilih tiap opsi (termasuk "tidak menjawab"); tandai pengecoh yang dipilih `< 5%`.
- **Reliabilitas tes:** **KR-20** untuk tes dikotomis: `r = (k/(k−1))·(1 − Σ p_i q_i / σ²_total)` dengan `σ²` = varian populasi skor total; **Cronbach α** bila ada skor parsial: `α = (k/(k−1))·(1 − Σ σ²_i / σ²_total)`. Tangani `k<2` atau `σ²=0` → `null` (jangan NaN/Infinity).
- **Rekomendasi otomatis:** "Pertahankan" (D ≥ 0,2 dan p dalam 0,3–0,7 atau D ≥ 0,4), "Revisi" (D antara 0 dan 0,2, atau pengecoh mati, atau p ekstrem), "Buang" (D < 0). Tuliskan aturan eksak di kode + ADR-nya.
**Tes wajib:** dataset kecil (mis. 10 siswa × 5 soal) dengan hasil **dihitung manual** dan perhitungannya ditulis di komentar tes (p, D, pengecoh, KR-20, α). Termasuk kasus tepi: semua benar, semua salah, N=1, varians nol.

## Export Excel
`GET /api/reports/sessions/:id/export.xlsx?type=scores|answers|items` — `scores`: daftar nilai per kelas (format daftar nilai sekolah: No, NISN, Nama, L/P, nilai, tuntas), satu sheet per kelas; `answers`: detail jawaban per siswa per soal (benar/salah/poin); `items`: analisis butir. Gunakan helper `writeWorkbook` (`lib/xlsx.ts`). Uji dengan membaca balik via SheetJS (header, jumlah baris, tipe sel) **dan** buka di LibreOffice headless (`soffice --headless --convert-to csv`) bila tersedia — catat hasil.

## UI (`apps/web`, guru/admin)
Halaman hasil sesi (tabel + ringkasan + tombol export), halaman koreksi uraian (per soal/per siswa, rubrik, input poin+catatan, anonim toggle, progres koreksi), tab analisis butir (tabel dengan warna kategori + detail pengecoh), tombol finalisasi dengan konfirmasi. Siswa: halaman nilai di `apps/exam`. Empty state & 360×640 diperiksa.

## Carry-over: pembahasan soal (C6)
Tambah kolom `questions.explanation_md` (migrasi), field di editor soal + kolom `Pembahasan` di Excel import/export (update `bank-excel.ts`, `ADR-010`, tes round-trip), tampil di endpoint hasil siswa hanya pasca-sesi bila `allow_review`. Tidak boleh ikut paket soal saat ujian.

## Kriteria penerimaan
Tes analisis butir dengan hitungan manual lulus; scoring otomatis tertaut ke submit (tes: jawaban → submit → `score_*` benar untuk 6 tipe termasuk campuran essay); export terbuka benar di Excel/LibreOffice; matriks authz (guru lain tidak bisa melihat/koreksi ujian guru lain; siswa tidak bisa akses `/grading`/`/reports`); tes bahwa kunci tidak bocor selain di endpoint pembahasan pasca-sesi; `bun run check` hijau; PROGRESS + ADR (aturan rekomendasi, penanganan tanpa jawaban).

## Jebakan
- Hitung analisis dari `answers.auto_points + manual_points`, bukan membandingkan ulang jawaban dengan kunci di tiga tempat berbeda.
- Pembulatan: simpan nilai penuh, bulatkan hanya saat tampil/`score_final`.
- Jangan tampilkan nama saat koreksi kecuali opsi dinyalakan (anonimitas = fitur, ada tes).
