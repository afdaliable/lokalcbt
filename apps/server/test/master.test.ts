import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { users } from "../src/db/schema";
import { addUser, call, login, makeApp } from "./helpers";

test("a profile update cannot assign a new role or credential fields", async () => {
  const ctx = await makeApp();
  await addUser(ctx, "admin");
  const id = await addUser(ctx, "student");
  const cookie = await login(ctx, "admin");
  const before = ctx.db.select().from(users).where(eq(users.id, id)).get();
  const response = await call(ctx, "PATCH", `/api/users/${id}`, {
    cookie,
    json: {
      fullName: "Nama baru",
      role: "admin",
      passwordHash: "unexpected",
      password: "unexpected",
    },
  });
  expect(response.status).toBe(200);
  const after = ctx.db.select().from(users).where(eq(users.id, id)).get();
  expect(after?.fullName).toBe("Nama baru");
  expect(after?.role).toBe("student");
  expect(after?.passwordHash).toBe(before?.passwordHash ?? "");
});

test("classes, rooms and subjects reject duplicate active names on create and patch", async () => {
  const ctx = await makeApp();
  await addUser(ctx, "admin");
  const cookie = await login(ctx, "admin");
  for (const resource of ["classes", "rooms", "subjects"]) {
    const path = `/api/${resource}`;
    const create = (name: string, code: string) =>
      call(ctx, "POST", path, { cookie, json: { name, code } });
    const first = await create("Satu", "1");
    expect(first.status).toBe(201);
    const { id: firstId } = await first.json();
    const second = await create("Dua", "2");
    expect(second.status).toBe(201);
    const { id: secondId } = await second.json();
    const patch = (id: string, name: string) =>
      call(ctx, "PATCH", `${path}/${id}`, { cookie, json: { name } });
    for (const response of [await create(" Satu ", "3"), await patch(secondId, "Satu")]) {
      expect(response.status).toBe(409);
      expect((await response.json()).error).toMatchObject({
        code: "DUPLIKAT",
        message: "Nama sudah dipakai.",
      });
    }
    expect((await patch(firstId, "Satu")).status).toBe(200);
    expect((await call(ctx, "DELETE", `${path}/${firstId}`, { cookie })).status).toBe(200);
    expect((await patch(secondId, "Satu")).status).toBe(200);
  }
});
