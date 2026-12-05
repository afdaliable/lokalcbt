import { Database } from "bun:sqlite";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { resolveDataDir } from "../../apps/server/src/config";

const baseUrl = process.env.BASE_URL ?? "http://127.0.0.1:8208";
const manifest = process.env.LOADTEST_MANIFEST;
const vus = Number(process.env.LOADTEST_VUS ?? 500);
if (!manifest || !Number.isSafeInteger(vus) || vus < 1)
  throw new Error("Set LOADTEST_MANIFEST and a positive LOADTEST_VUS.");

const db = new Database(join(resolveDataDir(), "lokalcbt.db"), { readonly: true });
const students = db
  .query<{ id: string; username: string; password: string }, [number]>(
    "SELECT id, username, plain_initial_password AS password FROM users WHERE role = 'student' AND plain_initial_password IS NOT NULL ORDER BY username LIMIT ?",
  )
  .all(vus);
const questions = db
  .query<{ id: string; bankId: string; stemMd: string }, []>(
    "SELECT id, bank_id AS bankId, stem_md AS stemMd FROM questions WHERE deleted_at IS NULL AND archived_at IS NULL AND stem_md NOT LIKE '%(media:%' ORDER BY sort_order, id LIMIT 40",
  )
  .all();
db.close();
if (students.length !== vus || questions.length !== 40)
  throw new Error("Seed a dedicated load-test database before preparing the exam.");

let cookie = "";
async function request<T>(path: string, method = "GET", json?: unknown): Promise<T> {
  const response = await fetch(`${baseUrl}/api${path}`, {
    method,
    headers: {
      "X-Requested-With": "XMLHttpRequest",
      Origin: baseUrl,
      ...(json instanceof FormData ? {} : { "Content-Type": "application/json" }),
      Cookie: cookie,
    },
    body: json instanceof FormData ? json : json === undefined ? undefined : JSON.stringify(json),
  });
  if (!response.ok)
    throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
  cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
  return response.json() as Promise<T>;
}

const { user } = await request<{ user: { requiresPasswordChange: boolean } }>(
  "/auth/login",
  "POST",
  {
    username: "admin",
    password: process.env.LOADTEST_ADMIN_PASSWORD ?? "admin12345",
  },
);
if (user.requiresPasswordChange)
  await request("/auth/change-password", "POST", {
    oldPassword: "admin12345",
    newPassword: "admin-local-benchmark-8208",
  });
for (const [index, question] of questions.slice(0, 10).entries()) {
  const form = new FormData();
  const label = `Figure ${index + 1}`;
  form.set(
    "file",
    new Blob(
      [
        `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" fill="#e2e8f0"/><text x="20" y="80">${label}</text></svg>`,
      ],
      { type: "image/svg+xml" },
    ),
    `figure-${index + 1}.svg`,
  );
  const { id } = await request<{ id: string }>("/media", "POST", form);
  const questionPath = `/banks/${question.bankId}/questions/${question.id}`;
  const draft = await request<Record<string, unknown>>(questionPath);
  await request(questionPath, "PUT", {
    ...draft,
    stemMd: `${question.stemMd}\n\n![${label}](media:${id})`,
  });
}
const { id: examId } = await request<{ id: string }>("/exams", "POST", {
  name: "Benchmark 40 soal",
  durationMinutes: 30,
  items: questions.map(({ id }, position) => ({ questionId: id, position })),
});
await request(`/exams/${examId}`, "PATCH", { status: "ready" });
const { id: sessionId } = await request<{ id: string }>("/sessions", "POST", {
  examId,
  name: "Benchmark k6",
  startsAt: Date.now() - 1000,
  endsAt: Date.now() + 45 * 60_000,
  tokenRotationMinutes: 60,
  participants: { includeUserIds: students.map(({ id }) => id) },
});
const { token, startsAt } = await request<{ token: string; startsAt: number }>(
  `/sessions/${sessionId}/open`,
  "POST",
);
writeFileSync(manifest, JSON.stringify({ baseUrl, sessionId, token, startsAt, students }), {
  mode: 0o600,
  flag: "wx",
});
console.log(
  `Fixture: ${students.length} students, ${questions.length} questions, session ${sessionId}`,
);
