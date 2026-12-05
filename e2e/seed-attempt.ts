import { randomUUID } from "node:crypto";
import { createDb } from "../apps/server/src/db/client";
import { attempts } from "../apps/server/src/db/schema";

const [dbPath, participantId] = Bun.argv.slice(2);
if (!dbPath || !participantId) throw new Error("Database path and participant ID are required");

const db = createDb(dbPath);
const startedAt = Date.now();
db.insert(attempts)
  .values({
    id: randomUUID(),
    participantId,
    seed: "phase3-lock",
    itemOrderJson: "[]",
    optionOrderJson: "{}",
    startedAt,
    deadlineAt: startedAt + 60_000,
  })
  .run();
db.sqlite.close();
