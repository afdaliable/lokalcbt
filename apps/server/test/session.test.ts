import { beforeAll, expect, test } from "bun:test";
import { fakeClock } from "@lokalcbt/shared";
import { eq } from "drizzle-orm";
import {
  attempts,
  auditLog,
  classes,
  exams,
  loginSessions,
  rooms,
  sessionParticipants,
  users,
} from "../src/db/schema";
import { validateSessionToken } from "../src/modules/session";
import { addUser, call, login, makeApp } from "./helpers";

const clock = fakeClock(Date.now());
const ctx = {} as Awaited<ReturnType<typeof makeApp>>;
const cookie: Record<string, string> = {};
const userIds: Record<string, string> = {};
const root = "/api/sessions";
const scheduled = () => ({
  name: "Sesi pagi",
  examId: "ready",
  roomId: "room",
  startsAt: clock.now() + 60_000,
  endsAt: clock.now() + 3_600_000,
});

beforeAll(async () => {
  Object.assign(ctx, await makeApp({ clock }));
  for (const [role, name] of [
    ["admin", "admin"],
    ["teacher", "teacher"],
    ["teacher", "other"],
    ["proctor", "proctor"],
    ["student", "s1"],
    ["student", "s2"],
    ["student", "s3"],
    ["student", "inactive"],
    ["student", "deleted"],
  ] as const) {
    userIds[name] = await addUser(ctx, role, name);
    if (name !== "inactive" && name !== "deleted") cookie[name] = await login(ctx, name);
  }
  ctx.db.insert(rooms).values({ id: "room", name: "Ruang 1" }).run();
  ctx.db.insert(classes).values({ id: "class", name: "X-1" }).run();
  for (const name of ["s1", "s2", "inactive", "deleted", "teacher"])
    ctx.db
      .update(users)
      .set({
        classId: "class",
        active: name !== "inactive",
        deletedAt: name === "deleted" ? clock.now() : null,
      })
      .where(eq(users.username, name))
      .run();
  ctx.db
    .insert(exams)
    .values([
      {
        id: "ready",
        authorId: userIds.teacher,
        name: "Ujian siap",
        durationMinutes: 45,
        status: "ready",
      },
      { id: "draft", authorId: userIds.teacher, name: "Draf", durationMinutes: 45 },
      {
        id: "other",
        authorId: userIds.other,
        name: "Ujian lain",
        durationMinutes: 45,
        status: "ready",
      },
    ])
    .run();
});

const request = (method: string, suffix = "", json?: unknown, who = "teacher") =>
  call(ctx, method, `${root}${suffix}`, { cookie: cookie[who], json });
async function create(json: unknown, who = "teacher") {
  const response = await request("POST", "", json, who);
  expect(response.status).toBe(201);
  return (await response.json()).id as string;
}
const failure = async (response: Response, status: number, code: string) => {
  expect(response.status).toBe(status);
  expect((await response.json()).error.code).toBe(code);
};
async function participants(id: string, who = "teacher") {
  const response = await request("GET", `/${id}/participants`, undefined, who);
  expect(response.status).toBe(200);
  return (await response.json()).items as { id: string; username: string; status: string }[];
}

test("scheduling options expose the school timezone and only active students in available classes", async () => {
  const options = () => request("GET", "/schedule-options");
  expect(await (await options()).json()).toEqual({
    timezone: "Asia/Jakarta",
    tokenRotationMinutes: 15,
    classes: [{ id: "class", name: "X-1" }],
    students: [
      { id: userIds.s1, username: "s1", fullName: "Test student", classId: "class" },
      { id: userIds.s2, username: "s2", fullName: "Test student", classId: "class" },
    ],
  });
  expect(
    (
      await call(ctx, "PATCH", "/api/settings", {
        cookie: cookie.admin,
        json: { timezone: "Asia/Makassar" },
      })
    ).status,
  ).toBe(200);
  expect((await (await options()).json()).timezone).toBe("Asia/Makassar");
});

test("scheduled CRUD filters sessions and resolves active students with explicit inclusion last", async () => {
  const id = await create({
    ...scheduled(),
    participants: {
      classIds: ["class", "unknown"],
      excludeUserIds: [userIds.s1, userIds.s2],
      includeUserIds: [
        userIds.s2,
        userIds.s3,
        userIds.s3,
        userIds.inactive,
        userIds.deleted,
        userIds.teacher,
      ],
    },
  });
  const other = await create({ ...scheduled(), examId: "other", roomId: null }, "other");
  expect(await participants(other, "proctor")).toEqual([]);
  const detail = await (await request("GET", `/${id}`)).json();
  expect(detail).toMatchObject({
    id,
    name: "Sesi pagi",
    status: "scheduled",
    tokenRotationMinutes: 15,
    requireToken: true,
    token: expect.stringMatching(/^[A-Z]{6}$/),
    tokenRotatedAt: clock.now(),
    roomName: "Ruang 1",
    examName: "Ujian siap",
  });
  expect(detail).not.toHaveProperty("previousToken");
  const list = async (query: string, who = "teacher") =>
    (await (await request("GET", query, undefined, who)).json()).items.map(
      (row: { id: string }) => row.id,
    );
  expect(await list("")).not.toContain(other);
  expect(await list("", "proctor")).toEqual(expect.arrayContaining([id, other]));
  expect(await list("?status=scheduled&roomId=room")).toContain(id);
  expect(await list("?status=open&roomId=room")).not.toContain(id);
  await failure(await request("GET", "?status=invalid"), 400, "VALIDASI");
  const roster = await participants(id, "proctor");
  expect(roster.map(({ username, status }) => [username, status])).toEqual([
    ["s2", "not_started"],
    ["s3", "not_started"],
  ]);
  await failure(await request("GET", `/${id}/participants`, undefined, "other"), 403, "DILARANG");
  await failure(await request("POST", `/${id}/rotate-token`, undefined, "other"), 403, "DILARANG");
  const update = await request("PATCH", `/${id}`, {
    name: "Baru",
    roomId: null,
    requireToken: false,
    participants: { includeUserIds: [userIds.s3] },
  });
  expect(update.status).toBe(200);
  expect(await participants(id)).toEqual(roster.filter(({ username }) => username === "s3"));
  expect(await (await request("GET", `/${id}`)).json()).toMatchObject({
    name: "Baru",
    roomId: null,
    requireToken: false,
    tokenRotationMinutes: 15,
  });
  expect((await request("DELETE", `/${id}`)).status).toBe(200);
  await failure(await request("GET", `/${id}`), 404, "SESI_TIDAK_ADA");
  expect(
    ctx.db.select().from(sessionParticipants).where(eq(sessionParticipants.sessionId, id)).all(),
  ).toEqual([]);
});

test("sessions reject invalid schedules and protect a scheduled roster if attempts already exist", async () => {
  for (const [change, code] of [
    [{ examId: "draft" }, "UJIAN_BELUM_SIAP"],
    [{ examId: "other" }, "UJIAN_TIDAK_VALID"],
    [{ examId: "missing" }, "UJIAN_TIDAK_VALID"],
    [{ roomId: "missing" }, "RUANG_TIDAK_VALID"],
    [{ endsAt: scheduled().startsAt }, "WAKTU_SESI"],
    [{ tokenRotationMinutes: 0 }, "VALIDASI"],
  ] as const)
    await failure(await request("POST", "", { ...scheduled(), ...change }), 400, code);
  const id = await create({ ...scheduled(), participants: { includeUserIds: [userIds.s1] } });
  const roster = await participants(id);
  const participant = roster[0];
  if (!participant) throw new Error("Missing participant");
  ctx.db
    .insert(attempts)
    .values({
      id: "existing-attempt",
      participantId: participant.id,
      seed: "seed",
      itemOrderJson: "[]",
      optionOrderJson: "{}",
      startedAt: clock.now(),
      deadlineAt: clock.now() + 60_000,
    })
    .run();
  await failure(await request("DELETE", `/${id}`), 409, "SESI_SUDAH_DIKERJAKAN");
  await failure(
    await request("PATCH", `/${id}`, { participants: {} }),
    409,
    "SESI_SUDAH_DIKERJAKAN",
  );
  expect(await participants(id)).toEqual(roster);
});

test("proctor can open, rotate and close with audit; manual close uses the injected clock", async () => {
  const settings = () => call(ctx, "GET", "/api/settings", { cookie: cookie.admin });
  expect((await (await settings()).json()).clearInitialPasswordsAfterFirstSession).toBe(false);
  expect(
    (
      await call(ctx, "PATCH", "/api/settings", {
        cookie: cookie.admin,
        json: { clearInitialPasswordsAfterFirstSession: true },
      })
    ).status,
  ).toBe(200);
  expect((await (await settings()).json()).clearInitialPasswordsAfterFirstSession).toBe(true);
  ctx.db
    .update(users)
    .set({ plainInitialPassword: "initial" })
    .where(eq(users.username, "s2"))
    .run();
  const id = await create(
    { ...scheduled(), participants: { includeUserIds: [userIds.s2] } },
    "admin",
  );
  const action = (suffix: string) => request("POST", `/${id}/${suffix}`, undefined, "proctor");
  await failure(await action("close"), 409, "STATUS_SESI");
  const opened = await action("open");
  expect(opened.status).toBe(200);
  const open = await opened.json();
  expect(open.status).toBe("open");
  expect((await action("open")).status).toBe(200);
  await failure(await request("PATCH", `/${id}`, { name: "Gagal" }), 409, "STATUS_SESI");
  await failure(await request("DELETE", `/${id}`), 409, "STATUS_SESI");
  clock.advance(1000);
  const rotated = await action("rotate-token");
  expect(rotated.status).toBe(200);
  const fresh = await rotated.json();
  expect(fresh.token).not.toBe(open.token);
  expect(fresh.tokenRotatedAt).toBe(clock.now());
  expect(validateSessionToken(ctx.db, clock, id, open.token)).toBe(true);
  const closed = await action("close");
  expect(closed.status).toBe(200);
  expect((await closed.json()).status).toBe("closed");
  expect((await action("close")).status).toBe(200);
  await failure(await action("rotate-token"), 409, "STATUS_SESI");
  const target = userIds.s2;
  if (!target) throw new Error("Missing student");
  expect(
    ctx.db.select().from(loginSessions).where(eq(loginSessions.userId, target)).get()?.expiresAt,
  ).toBe(clock.now() + 3_600_000);
  expect(
    ctx.db.select().from(users).where(eq(users.id, target)).get()?.plainInitialPassword,
  ).toBeNull();
  expect(
    ctx.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.entityId, id))
      .all()
      .map(({ action, actorId }) => [action, actorId]),
  ).toEqual([
    ["create", userIds.admin ?? ""],
    ["open", userIds.proctor ?? ""],
    ["rotate_token", userIds.proctor ?? ""],
    ["close", userIds.proctor ?? ""],
  ]);
});
