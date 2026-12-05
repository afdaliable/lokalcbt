import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { systemClock } from "@lokalcbt/shared";
import { createApp } from "./app";
import { resolveDataDir } from "./config";
import { createDb } from "./db/client";
import { embeddedAssets } from "./embedded.gen";
import { BatchWriter } from "./lib/batch-writer";
import { AttemptSweeper } from "./modules/attempt";
import { SessionScheduler } from "./modules/session";
import { diskAssets } from "./static";

const dataDir = resolveDataDir();
mkdirSync(dataDir, { recursive: true });
const db = createDb(join(dataDir, "lokalcbt.db"));

const assets =
  Object.keys(embeddedAssets).length > 0
    ? embeddedAssets
    : diskAssets(join(import.meta.dir, "..", "..", ".."));

const port = Number(process.env.PORT ?? 8080);
const batchWriter = new BatchWriter(db);
const app = createApp({
  db,
  assets,
  mediaDir: join(dataDir, "media"),
  clock: systemClock,
  batchWriter,
});
const scheduler = new SessionScheduler(db, systemClock);
const sweeper = new AttemptSweeper(db, systemClock);
const tick = () => {
  try {
    scheduler.tick();
  } catch (error) {
    console.error("Penjadwal sesi gagal.", error);
  }
};
const sweep = () => {
  try {
    sweeper.tick();
  } catch (error) {
    console.error("Sweeper attempt gagal.", error);
  }
};
tick();
sweep();
setInterval(tick, 5000);
setInterval(sweep, 30_000);
const server = Bun.serve({
  port,
  hostname: "0.0.0.0",
  async fetch(request, server) {
    const response = await app.fetch(request, server);
    if (response.headers.get("Content-Type") === "text/event-stream") server.timeout(request, 0);
    return response;
  },
});
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    void batchWriter.close().finally(() => {
      server.stop();
      process.exit(0);
    });
  });
}
console.log(`LokalCBT berjalan di http://localhost:${port}/  (data: ${dataDir})`);
