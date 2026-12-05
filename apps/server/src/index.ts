import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { systemClock } from "@lokalcbt/shared";
import qrcode from "qrcode-generator";
import { createApp } from "./app";
import { lanAddresses, listenWithFallback, loadConfig, openBrowser } from "./config";
import { createDb } from "./db/client";
import { embeddedAssets } from "./embedded.gen";
import { BatchWriter } from "./lib/batch-writer";
import { AppError } from "./lib/http";
import { logToDirectory } from "./lib/log";
import { AttemptSweeper } from "./modules/attempt";
import { seedDemo } from "./modules/demo";
import { SessionScheduler } from "./modules/session";
import { hasAdmin } from "./modules/setup";
import {
  BackupStore,
  MAX_RESTORE_BYTES,
  RESTORE_EXIT_CODE,
  applyPendingRestore,
} from "./modules/system/backups";
import { diskAssets } from "./static";

const { dataDir, port, browser, demo } = loadConfig();
logToDirectory(join(dataDir, "logs"));
if (applyPendingRestore(dataDir)) console.log("Pemulihan cadangan selesai.");
const db = createDb(join(dataDir, "lokalcbt.db"));
const mediaDir = join(dataDir, "media");
if (demo && (await seedDemo(db, mediaDir, systemClock.now()))) {
  console.log("Data demo tersedia.");
}

const assets =
  Object.keys(embeddedAssets).length > 0
    ? embeddedAssets
    : diskAssets(join(import.meta.dir, "..", "..", ".."));

const batchWriter = new BatchWriter(db);
const backups = new BackupStore(db, dataDir, systemClock);
let restoring = false;
let activeRequests = 0;
const app = createApp({
  db,
  assets,
  mediaDir,
  clock: systemClock,
  batchWriter,
  system: {
    backups,
    dataDir,
    port: () => server.port ?? port,
    preferredPort: () => JSON.parse(readFileSync(join(dataDir, "config.json"), "utf8")).port,
    async restore(stage) {
      if (restoring || activeRequests > 1) {
        rmSync(stage, { recursive: true, force: true });
        throw new AppError(409, "SERVER_SIBUK", "Server masih memproses permintaan. Coba lagi.");
      }
      restoring = true;
      try {
        await batchWriter.close();
        backups.commitRestore(stage);
      } catch (error) {
        restoring = false;
        rmSync(stage, { recursive: true, force: true });
        throw error;
      }
      console.log(
        "Cadangan siap dipulihkan. Jika menjalankan server manual, jalankan kembali LokalCBT.",
      );
      setTimeout(() => {
        server.stop(true);
        db.sqlite.close();
        process.exit(RESTORE_EXIT_CODE);
      }, 500);
    },
  },
});
const scheduler = new SessionScheduler(db, systemClock);
const sweeper = new AttemptSweeper(db, systemClock);
const tick = () => {
  if (restoring) return;
  try {
    scheduler.tick();
  } catch (error) {
    console.error("Penjadwal sesi gagal.", error);
  }
};
const sweep = () => {
  if (restoring) return;
  try {
    sweeper.tick();
  } catch (error) {
    console.error("Sweeper attempt gagal.", error);
  }
};
const server = listenWithFallback(port, (candidate) =>
  Bun.serve({
    port: candidate,
    hostname: "0.0.0.0",
    maxRequestBodySize: MAX_RESTORE_BYTES + 8192,
    async fetch(request, server) {
      if (restoring) return new Response("Server sedang memulihkan cadangan.", { status: 503 });
      activeRequests++;
      try {
        const response = await app.fetch(request, server);
        if (response.headers.get("Content-Type") === "text/event-stream")
          server.timeout(request, 0);
        return response;
      } finally {
        activeRequests--;
      }
    },
  }),
);
const backupTick = () => {
  if (restoring) return;
  try {
    backups.tick();
  } catch (error) {
    console.error("Pencadangan otomatis gagal.", error);
  }
};
tick();
sweep();
setInterval(tick, 5000);
setInterval(sweep, 30_000);
setInterval(backupTick, 60_000);
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    void batchWriter.close().finally(() => {
      server.stop(true);
      db.sqlite.close();
      process.exit(0);
    });
  });
}
const lan = lanAddresses(server.port ?? port);
console.log(`LokalCBT berjalan di http://localhost:${lan.port}/  (data: ${dataDir})`);
for (const ip of lan.ips) {
  const url = `http://${ip}:${lan.port}/ujian/`;
  const qr = qrcode(0, "M");
  qr.addData(url);
  qr.make();
  console.log(`${url}\n${qr.createASCII()}`);
}
if (browser) openBrowser(`http://localhost:${lan.port}${hasAdmin(db) ? "/" : "/setup"}`);
