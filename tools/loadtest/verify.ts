import { Database } from "bun:sqlite";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";

type Answer = { questionId: string; value: unknown; seq: number };
type ClientLog = { attemptId: string; latest: Answer[] };
const [database, manifest, log] = Bun.argv.slice(2);
if (!database || !manifest || !log)
  throw new Error("Usage: bun tools/loadtest/verify.ts <database> <manifest.json> <clients.log>");
const { sessionId, sessionIds, students } = JSON.parse(readFileSync(manifest, "utf8")) as {
  sessionId?: string;
  sessionIds?: string[];
  students: { id: string }[];
};
const sessions = sessionIds ?? (sessionId ? [sessionId] : []);
if (sessions.length === 0) throw new Error("Manifest has no sessions.");
const marks = sessions.map(() => "?").join(", ");
const client = new Map<string, Map<string, Answer>>();
for (const line of readFileSync(log, "utf8").trim().split("\n")) {
  if (!line) continue;
  const k6Message = line.match(/^time=.*?\bmsg=("(?:[^"\\]|\\.)*")(?:\s+source=console)?$/);
  const record = JSON.parse(k6Message ? JSON.parse(k6Message[1]) : line) as ClientLog;
  if (client.has(record.attemptId)) throw new Error("Duplicate client result.");
  client.set(record.attemptId, new Map(record.latest.map((item) => [item.questionId, item])));
}
const db = new Database(database, { readonly: true });
const actual = db
  .query<{ attemptId: string; questionId: string; seq: number; value: string }, string[]>(
    `SELECT t.id AS attemptId, a.question_id AS questionId, a.client_seq AS seq, a.value_json AS value
     FROM answers a JOIN attempts t ON t.id = a.attempt_id
     JOIN session_participants p ON p.id = t.participant_id
     WHERE p.session_id IN (${marks}) AND a.client_seq > 0`,
  )
  .all(...sessions);
const submissions =
  db
    .query<{ count: number }, string[]>(
      `SELECT count(*) AS count FROM attempts t
   JOIN session_participants p ON p.id = t.participant_id
   WHERE p.session_id IN (${marks}) AND t.submitted_at IS NOT NULL`,
    )
    .get(...sessions)?.count ?? 0;
db.close();
let expected = 0;
for (const rows of client.values()) expected += rows.size;
let unexpected = 0;
let different = 0;
for (const row of actual) {
  const rows = client.get(row.attemptId);
  const match = rows?.get(row.questionId);
  if (!match) {
    unexpected++;
    continue;
  }
  rows?.delete(row.questionId);
  if (row.seq !== match.seq || !isDeepStrictEqual(JSON.parse(row.value), match.value)) different++;
}
let missing = 0;
for (const rows of client.values()) missing += rows.size;
console.log(
  JSON.stringify({
    participants: students.length,
    submissions,
    clientAttempts: client.size,
    expected,
    stored: actual.length,
    missing,
    unexpected,
    different,
  }),
);
if (
  submissions !== students.length ||
  client.size !== students.length ||
  missing ||
  unexpected ||
  different
)
  process.exitCode = 1;
