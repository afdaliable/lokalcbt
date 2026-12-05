# Uji beban LokalCBT

## Reproduksi

Gunakan Bun 1.4.5+, k6, dan direktori data yang kosong. Jangan memakai data atau akun sekolah produksi.

```sh
bun run build
export LOKALCBT_DATA_DIR="$HOME/lokalcbt-benchmark/data"
export LOADTEST_MANIFEST="$HOME/lokalcbt-benchmark/fixture.json"
export BASE_URL=http://127.0.0.1:8208
bun run seed --students 500
PORT=8208 dist/lokalcbt-linux-x64 --no-browser &
server=$!
bun tools/loadtest/prepare.ts
bun run loadtest --local-ips 127.1.0.1-127.1.1.244 \
  --console-output "$HOME/lokalcbt-benchmark/clients.log" \
  --summary-export "$HOME/lokalcbt-benchmark/summary.json"
bun tools/loadtest/verify.ts "$LOKALCBT_DATA_DIR/lokalcbt.db" \
  "$LOADTEST_MANIFEST" "$HOME/lokalcbt-benchmark/clients.log"
grep VmHWM "/proc/$server/status"
kill "$server"
```

Jalankan persiapan setelah health API siap. Manifest memuat kredensial demo; simpan lokal dan hapus bersama data uji setelah selesai. Linux loopback menyediakan alamat sumber berbeda agar pengujian mewakili 500 perangkat, bukan 500 klien di balik satu NAT. Pembatas login tetap aktif. Skrip mengambil paket 40 soal dan 10 aset, menjawab setiap 5–20 detik, heartbeat setiap 15 detik, dan menahan pengiriman seperempat peserta pada dua jendela gangguan. Data yang tertunda dikirim saat sambungan pulih. Rekonsiliasi membandingkan nilai, nomor urut, pasangan attempt/soal, dan jumlah submit; baris uraian kosong yang dibuat server bukan kiriman klien.

## Hasil

- VM Linux x64: 4 vCPU Intel Xeon, RAM 15 GiB, tanpa swap, disk virtual ext4 124 GiB. Binary Bun 1.4.5 dan k6 2.4.0 berjalan pada VM yang sama melalui loopback. Ini bukan hasil pada mini PC sekolah.
- Percobaan pertama (500 VU, pemakaian ulang sambungan): p95 jawaban **252,68 ms** dan heartbeat **4,84 ms** pada sampel sebelum pengujian dihentikan. Sejumlah permintaan terputus (`read: connection reset by peer`), sehingga angka ini tidak membuktikan target selama 15 menit atau integritas jawaban. Penyebab reset belum diisolasi; percobaan kedua mematikan pemakaian ulang sambungan di k6.
- Percobaan kedua (500 VU, 15 menit pengiriman per peserta, tanpa pemakaian ulang sambungan): p95 jawaban **252,86 ms** dan heartbeat **4,53 ms**; 70.663/70.663 pemeriksaan HTTP berhasil. Pengujian mencatat 250 simulasi putus sambung, 500 submit, serta **20.000** jawaban terakhir yang tersimpan persis seperti log klien (0 hilang, 0 tambahan, 0 berbeda). Puncak RAM proses server (`VmHWM`) **126.800 kB**; `VmRSS` akhir **91.468 kB**. Perbedaan latensi jawaban dan heartbeat konsisten dengan interval BatchWriter 250 ms, tetapi belum diprofilkan untuk atribusi.
- Startup basis data **1.000.000 jawaban**, ukuran 187 MiB: **908 ms** dari spawn binary sampai `/api/health` sukses, satu kali pada VM di atas, bukan pengukuran cold-cache. Buat salinannya dengan `bun tools/loadtest/million.ts <db-sumber> <db-baru> <id-sesi-fixture>`.
- Target paket **<15 detik** untuk 40 siswa pada Wi-Fi 20 Mbps belum diukur. Aset SVG fixture kecil dan pengujian loopback tidak merepresentasikan beban paket mendekati 2 MB atau kompetisi airtime.
