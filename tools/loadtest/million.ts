import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";

const [source, target, sessionId] = Bun.argv.slice(2);
if (!source || !target || !sessionId || existsSync(target))
  throw new Error("Usage: bun tools/loadtest/million.ts <demo.db> <new-million.db> <session-id>");

const original = new Database(source, { readonly: true });
original.query("VACUUM INTO ?").run(target);
original.close();

const db = new Database(target);
db.exec("PRAGMA foreign_keys = ON");
const now = Date.now();
const questions = db
  .query<{ id: string }, [string]>(
    "SELECT question_id AS id FROM exam_items i JOIN exam_sessions s ON s.exam_id = i.exam_id WHERE s.id = ? ORDER BY position",
  )
  .all(sessionId);
if (questions.length !== 40) throw new Error("Expected a 40-question benchmark session.");
db.transaction(() => {
  db.query("UPDATE exam_sessions SET status = 'closed'").run();
  const user = db.query(
    "INSERT INTO users (id, role, username, full_name, password_hash, active, created_at, updated_at) VALUES (?, 'student', ?, 'Benchmark', 'disabled', 0, ?, ?)",
  );
  const participant = db.query(
    "INSERT INTO session_participants (id, session_id, user_id, status, created_at, updated_at) VALUES (?, ?, ?, 'submitted', ?, ?)",
  );
  const attempt = db.query(
    "INSERT INTO attempts (id, participant_id, seed, item_order_json, option_order_json, started_at, deadline_at, submitted_at, created_at, updated_at) VALUES (?, ?, 'benchmark', ?, '{}', ?, ?, ?, ?, ?)",
  );
  const answer = db.query(
    "INSERT INTO answers (attempt_id, question_id, value_json, client_seq, server_ts) VALUES (?, ?, 'null', 1, ?)",
  );
  const itemOrder = JSON.stringify(questions.map(({ id }) => id));
  db.query("DELETE FROM answers").run();
  for (let i = 0; i < 25_000; i++) {
    const id = `benchmark-${i}`;
    user.run(id, id, now, now);
    participant.run(id, sessionId, id, now, now);
    attempt.run(id, id, itemOrder, now, now, now, now, now);
    for (const q of questions) answer.run(id, q.id, now);
  }
})();
console.log(db.query("SELECT count(*) AS answers FROM answers").get());
db.close();
