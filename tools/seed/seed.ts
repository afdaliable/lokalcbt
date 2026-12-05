import { join } from "node:path";
import { loadConfig } from "../../apps/server/src/config";
import { createDb } from "../../apps/server/src/db/client";
import { seedDemo } from "../../apps/server/src/modules/demo";

const { dataDir } = loadConfig();
const db = createDb(join(dataDir, "lokalcbt.db"));
try {
  if (await seedDemo(db, join(dataDir, "media"))) {
    console.log(`Data demo tersedia di ${dataDir}.`);
  } else {
    console.error("Database sudah berisi data; seed demo dibatalkan.");
    process.exitCode = 1;
  }
} finally {
  db.sqlite.close();
}
