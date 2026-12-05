# LokalCBT load test

## Reproducing the test

Use Bun 1.4.5+, k6, and an empty data directory. Do not use production school data or accounts.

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

Run the preparation step once the health API is ready. The manifest contains demo credentials; keep it local and delete it with the test data afterward. Linux loopback provides distinct source addresses so the test represents 500 devices rather than 500 clients behind one NAT. Login rate limiting stays enabled. The script fetches a package of 40 questions and 10 assets, sends answers every 5–20 seconds and heartbeats every 15 seconds, and holds submissions from a quarter of the participants during two disruption windows. Pending data is sent when the connection returns. Reconciliation compares answer values, sequence numbers, attempt/question pairs, and submission counts; blank essay rows created by the server are not client submissions.

## Results

- Linux x64 VM: 4 Intel Xeon vCPUs, 15 GiB RAM, no swap, 124 GiB ext4 virtual disk. The Bun 1.4.5 binary and k6 2.4.0 ran on the same VM over loopback. These are not measurements from a school mini PC.
- First run (500 VUs, connection reuse): p95 answer latency **252.68 ms** and heartbeat latency **4.84 ms** in the samples collected before the test was stopped. Several requests disconnected (`read: connection reset by peer`), so these figures do not establish the 15-minute target or answer integrity. The resets' cause was not isolated; the second run disabled connection reuse in k6.
- Second run (500 VUs, 15 minutes of sending per participant, no connection reuse): p95 answer latency **252.86 ms** and heartbeat latency **4.53 ms**; 70,663/70,663 HTTP checks passed. The test logged 250 simulated disconnects/reconnects, 500 submissions, and **20,000** final answers stored exactly as in client logs (0 missing, 0 extra, 0 different). Peak server RAM (`VmHWM`) was **126,800 kB**; final `VmRSS` was **91,468 kB**. The latency difference is consistent with the 250 ms BatchWriter interval, but no profiling has attributed it to that interval.
- Startup with **1,000,000 answers** in a 187 MiB database: **908 ms** from launching the binary to a successful `/api/health`, measured once on the VM above, not with cold caches. Create the fixture with `bun tools/loadtest/million.ts <source-db> <new-db> <fixture-session-id>`.
- The **<15-second** package target for 40 students on 20 Mbps Wi-Fi has not been measured. Small fixture SVGs and loopback do not represent a package approaching 2 MB or Wi-Fi airtime contention.
