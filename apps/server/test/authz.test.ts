import { beforeAll, describe, expect, test } from "bun:test";
import { addUser, call, login, makeApp } from "./helpers";

// Table-driven: later phases append rows here. Default must be deny.
// [method, path, expected status per role]; "anon" = no cookie.
type Row = [string, string, Record<"anon" | "admin" | "teacher" | "proctor" | "student", number>];
const ALLOW_STAFF = { anon: 401, admin: 200, teacher: 200, proctor: 200, student: 403 };
const ADMIN_ONLY = { anon: 401, admin: 200, teacher: 403, proctor: 403, student: 403 };
const STUDENT_ONLY = { anon: 401, admin: 403, teacher: 403, proctor: 403, student: 200 };
const ANY_USER = { anon: 401, admin: 200, teacher: 200, proctor: 200, student: 200 };
const UNKNOWN_SESSION = { ...ALLOW_STAFF, admin: 404, teacher: 404, proctor: 404 };
const rows: Row[] = [
  ["GET", "/api/auth/me", ANY_USER],
  ["GET", "/api/classes", ALLOW_STAFF],
  ["GET", "/api/rooms", ALLOW_STAFF],
  ["GET", "/api/subjects", ALLOW_STAFF],
  ["POST", "/api/classes", { ...ADMIN_ONLY, admin: 400 }],
  ["POST", "/api/rooms", { ...ADMIN_ONLY, admin: 400 }],
  ["POST", "/api/subjects", { ...ADMIN_ONLY, admin: 400 }],
  ["PATCH", "/api/classes/x", ADMIN_ONLY],
  ["PATCH", "/api/rooms/x", ADMIN_ONLY],
  ["PATCH", "/api/subjects/x", ADMIN_ONLY],
  ["GET", "/api/users", ADMIN_ONLY],
  ["POST", "/api/users", { ...ADMIN_ONLY, admin: 400 }],
  ["PATCH", "/api/users/x", ADMIN_ONLY],
  ["DELETE", "/api/users/x", ADMIN_ONLY],
  ["POST", "/api/users/reset-passwords", { ...ADMIN_ONLY, admin: 400 }],
  ["GET", "/api/users/cards", ADMIN_ONLY],
  ["GET", "/api/users/import/template", ADMIN_ONLY],
  ["POST", "/api/users/import/preview", { ...ADMIN_ONLY, admin: 400 }],
  ["POST", "/api/users/import/commit", { ...ADMIN_ONLY, admin: 400 }],
  ["GET", "/api/banks", { ...ADMIN_ONLY, teacher: 200 }],
  ["POST", "/api/banks", { ...ADMIN_ONLY, teacher: 400, admin: 400 }],
  ["POST", "/api/banks/import-package", { ...ADMIN_ONLY, teacher: 400, admin: 400 }],
  ["GET", "/api/banks/x/questions", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["POST", "/api/banks/x/questions/y/archive", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["POST", "/api/banks/x/questions/y/restore", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["POST", "/api/banks/x/questions/y/move", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["POST", "/api/banks/x/import/preview", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["GET", "/api/banks/x/export", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["GET", "/api/banks/x/export-package", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["GET", "/api/exams", { ...ADMIN_ONLY, teacher: 200 }],
  ["POST", "/api/exams", { ...ADMIN_ONLY, teacher: 400, admin: 400 }],
  ["POST", "/api/exams/candidates", { ...ADMIN_ONLY, teacher: 400, admin: 400 }],
  ["POST", "/api/exams/preview", { ...ADMIN_ONLY, teacher: 400, admin: 400 }],
  ["POST", "/api/exams/question-labels", { ...ADMIN_ONLY, teacher: 400, admin: 400 }],
  ["GET", "/api/exams/x", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["PATCH", "/api/exams/x", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["DELETE", "/api/exams/x", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["POST", "/api/exams/x/duplicate", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["GET", "/api/exams/x/preview", { ...ADMIN_ONLY, teacher: 404, admin: 404 }],
  ["GET", "/api/sessions", ALLOW_STAFF],
  ["GET", "/api/sessions/schedule-options", { ...ADMIN_ONLY, teacher: 200 }],
  ["POST", "/api/sessions", { ...ADMIN_ONLY, admin: 400, teacher: 400 }],
  ["GET", "/api/sessions/x", { ...ALLOW_STAFF, admin: 404, teacher: 404, proctor: 404 }],
  ["PATCH", "/api/sessions/x", { ...ADMIN_ONLY, admin: 404, teacher: 404 }],
  ["DELETE", "/api/sessions/x", { ...ADMIN_ONLY, admin: 404, teacher: 404 }],
  [
    "GET",
    "/api/sessions/x/participants",
    { ...ALLOW_STAFF, admin: 404, teacher: 404, proctor: 404 },
  ],
  ["POST", "/api/sessions/x/open", { ...ALLOW_STAFF, admin: 404, teacher: 404, proctor: 404 }],
  ["POST", "/api/sessions/x/close", { ...ALLOW_STAFF, admin: 404, teacher: 404, proctor: 404 }],
  [
    "POST",
    "/api/sessions/x/rotate-token",
    { ...ALLOW_STAFF, admin: 404, teacher: 404, proctor: 404 },
  ],
  ["POST", "/api/media", { ...ADMIN_ONLY, teacher: 400, admin: 400 }],
  ["GET", "/api/media", ADMIN_ONLY],
  ["DELETE", "/api/media/x", { ...ADMIN_ONLY, admin: 404 }],
  ["GET", "/media/x", { ...ANY_USER, admin: 404, teacher: 404, proctor: 404, student: 404 }],
  ["GET", "/api/settings", ADMIN_ONLY],
  ["PATCH", "/api/settings", ADMIN_ONLY],
  ["GET", "/api/system/lan", ADMIN_ONLY],
  ["GET", "/api/system/lan/qr.svg", ADMIN_ONLY],
  ["GET", "/api/system/info", ADMIN_ONLY],
  ["GET", "/api/system/config", ADMIN_ONLY],
  ["PATCH", "/api/system/config", { ...ADMIN_ONLY, admin: 400 }],
  ["GET", "/api/system/update", ADMIN_ONLY],
  ["POST", "/api/system/backup", { ...ADMIN_ONLY, admin: 201 }],
  ["GET", "/api/system/backups", ADMIN_ONLY],
  ["GET", "/api/system/backups/invalid", { ...ADMIN_ONLY, admin: 404 }],
  ["POST", "/api/system/restore", { ...ADMIN_ONLY, admin: 400 }],
  ["GET", "/api/student/sessions", STUDENT_ONLY],
  ["POST", "/api/student/sessions/x/start", { ...STUDENT_ONLY, student: 400 }],
  ["GET", "/api/student/results", STUDENT_ONLY],
  ["GET", "/api/attempts/x/package", { ...STUDENT_ONLY, student: 404 }],
  ["POST", "/api/attempts/x/answers", { ...STUDENT_ONLY, student: 404 }],
  ["POST", "/api/attempts/x/heartbeat", { ...STUDENT_ONLY, student: 404 }],
  ["POST", "/api/attempts/x/events", { ...STUDENT_ONLY, student: 404 }],
  ["POST", "/api/attempts/x/submit", { ...STUDENT_ONLY, student: 404 }],
  ["GET", "/api/sessions/x/stream", UNKNOWN_SESSION],
  ["POST", "/api/sessions/x/participants/y/reset-login", UNKNOWN_SESSION],
  ["POST", "/api/sessions/x/participants/y/add-time", UNKNOWN_SESSION],
  ["POST", "/api/sessions/x/participants/y/force-submit", UNKNOWN_SESSION],
  ["POST", "/api/sessions/x/participants/y/block", UNKNOWN_SESSION],
  ["POST", "/api/sessions/x/participants/y/unblock", UNKNOWN_SESSION],
  ["POST", "/api/sessions/x/participants/add-time-all", UNKNOWN_SESSION],
  ["POST", "/api/sessions/x/message", UNKNOWN_SESSION],
  ["GET", "/api/sessions/x/participants/y/events", UNKNOWN_SESSION],
  ["GET", "/api/sessions/x/minutes", UNKNOWN_SESSION],
  ["POST", "/api/sessions/x/minutes", UNKNOWN_SESSION],
  ["GET", "/api/sessions/x/minutes/print", UNKNOWN_SESSION],
  ["GET", "/api/grading/sessions/x/essays", { ...ADMIN_ONLY, admin: 404, teacher: 404 }],
  ["POST", "/api/grading/answers", { ...ADMIN_ONLY, admin: 400, teacher: 400 }],
  ["POST", "/api/grading/sessions/x/finalize", { ...ADMIN_ONLY, admin: 404, teacher: 404 }],
  ["GET", "/api/reports/sessions/x/scores", { ...ADMIN_ONLY, admin: 404, teacher: 404 }],
  ["GET", "/api/reports/sessions/x/item-analysis", { ...ADMIN_ONLY, admin: 404, teacher: 404 }],
  [
    "GET",
    "/api/reports/sessions/x/export.xlsx?type=scores",
    { ...ADMIN_ONLY, admin: 404, teacher: 404 },
  ],
];

describe("authorization matrix", () => {
  const ctx = {} as Awaited<ReturnType<typeof makeApp>>;
  const cookies: Record<string, string> = {};
  beforeAll(async () => {
    Object.assign(ctx, await makeApp());
    for (const role of ["admin", "teacher", "proctor", "student"] as const) {
      await addUser(ctx, role);
      cookies[role] = await login(ctx, role);
    }
  });

  for (const [method, path, expected] of rows)
    for (const who of ["anon", "admin", "teacher", "proctor", "student"] as const)
      test(`${method} ${path} as ${who} -> ${expected[who]}`, async () => {
        const r = await call(ctx, method, path, { cookie: cookies[who] });
        expect(r.status).toBe(expected[who]);
      });

  test("unknown api route is 404 JSON", async () => {
    const r = await call(ctx, "GET", "/api/zzz", { cookie: cookies.admin });
    expect(r.status).toBe(404);
  });
});
