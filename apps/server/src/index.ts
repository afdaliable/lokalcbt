import { join } from "node:path";
import { createApp } from "./app";
import { embeddedAssets } from "./embedded.gen";
import { diskAssets } from "./static";

const assets =
  Object.keys(embeddedAssets).length > 0
    ? embeddedAssets
    : diskAssets(join(import.meta.dir, "..", "..", ".."));

const port = Number(process.env.PORT ?? 8080);
const app = createApp(assets);
Bun.serve({ port, hostname: "0.0.0.0", fetch: app.fetch });
console.log(`LokalCBT berjalan di http://localhost:${port}/`);
