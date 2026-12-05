import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { systemClock } from "@lokalcbt/shared";
import { createApp } from "./app";
import { resolveDataDir } from "./config";
import { createDb } from "./db/client";
import { embeddedAssets } from "./embedded.gen";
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
const app = createApp({ db, assets, mediaDir: join(dataDir, "media"), clock: systemClock });
const scheduler = new SessionScheduler(db, systemClock);
const tick = () => {
  try {
    scheduler.tick();
  } catch (error) {
    console.error("Penjadwal sesi gagal.", error);
  }
};
tick();
setInterval(tick, 5000);
Bun.serve({ port, hostname: "0.0.0.0", fetch: app.fetch });
console.log(`LokalCBT berjalan di http://localhost:${port}/  (data: ${dataDir})`);
