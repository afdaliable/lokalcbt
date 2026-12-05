import { eq } from "drizzle-orm";
import { createDb } from "../apps/server/src/db/client";
import { answers, attempts, auditLog } from "../apps/server/src/db/schema";

const [cmd, dbPath, attemptId, arg] = Bun.argv.slice(2);
if (!cmd || !dbPath) throw new Error("Usage: db-helper.ts <cmd> <dbPath> [attemptId] [arg]");

const db = createDb(dbPath);
try {
  if (cmd === "inspect") {
    const attempt = attemptId
      ? db.select().from(attempts).where(eq(attempts.id, attemptId)).get()
      : db.select().from(attempts).all()[0];
    const rows = attempt
      ? db.select().from(answers).where(eq(answers.attemptId, attempt.id)).all()
      : [];
    console.log(JSON.stringify({ attempt, answers: rows }));
  } else if (cmd === "audit") {
    console.log(JSON.stringify(db.select().from(auditLog).all()));
  } else if (cmd === "set-deadline") {
    if (!attemptId || !arg) throw new Error("set-deadline requires attemptId and ms");
    const deadlineAt = Number(arg);
    db.update(attempts).set({ deadlineAt }).where(eq(attempts.id, attemptId)).run();
    console.log(JSON.stringify({ ok: true, deadlineAt }));
  } else if (cmd === "extend-deadline") {
    if (!attemptId || !arg) throw new Error("extend-deadline requires attemptId and deltaMs");
    const row = db.select().from(attempts).where(eq(attempts.id, attemptId)).get();
    if (!row) throw new Error("attempt not found");
    const next = row.deadlineAt + Number(arg);
    db.update(attempts).set({ deadlineAt: next }).where(eq(attempts.id, attemptId)).run();
    console.log(JSON.stringify({ ok: true, deadlineAt: next }));
  } else {
    throw new Error(`Unknown command: ${cmd}`);
  }
} finally {
  db.sqlite.close();
}
