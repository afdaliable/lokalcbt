// Demo data: 1 school, 6 classes x 50 students, 3 teachers, 2 proctors, 3 rooms. Later phases add banks/exams.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { generatePassword, guessGradeLevel } from "@lokalcbt/shared";
import { ulid } from "ulid";
import { hashPassword } from "../../apps/server/src/auth/password";
import { resolveDataDir } from "../../apps/server/src/config";
import { createDb } from "../../apps/server/src/db/client";
import { classes, rooms, users } from "../../apps/server/src/db/schema";
import { setSetting } from "../../apps/server/src/lib/settings";

const dir = resolveDataDir();
mkdirSync(dir, { recursive: true });
const db = createDb(join(dir, "lokalcbt.db"));
if (db.select().from(users).limit(1).get()) {
  console.error("Database sudah berisi data. Hapus folder data/ dulu untuk seed ulang.");
  process.exit(1);
}

type Row = typeof users.$inferInsert;
const people: Row[] = [];
const add = async (
  role: Row["role"],
  username: string,
  fullName: string,
  extra: Partial<Row> = {},
) => {
  const pw =
    role === "admin" ? "admin12345" : role === "student" ? generatePassword() : "guru12345";
  people.push({
    id: ulid(),
    role,
    username,
    fullName,
    passwordHash: await hashPassword(role, pw),
    plainInitialPassword: role === "student" ? pw : null,
    mustChangePassword: role === "admin",
    ...extra,
  });
};

await add("admin", "admin", "Administrator");
for (let i = 1; i <= 3; i++) await add("teacher", `guru${i}`, `Guru ${i}`, { nip: `1980000${i}` });
for (let i = 1; i <= 2; i++) await add("proctor", `pengawas${i}`, `Pengawas ${i}`);
const classRows = ["X-1", "X-2", "XI-1", "XI-2", "XII-1", "XII-2"].map((name) => ({
  id: ulid(),
  name,
  gradeLevel: guessGradeLevel(name),
}));
for (const cl of classRows)
  await Promise.all(
    Array.from({ length: 50 }, (_, i) =>
      add(
        "student",
        `${cl.name.toLowerCase().replace("-", "")}${String(i + 1).padStart(2, "0")}`,
        `Siswa ${cl.name} ${i + 1}`,
        {
          classId: cl.id,
          gender: i % 2 ? "L" : "P",
          nis: `${cl.name}-${i + 1}`,
        },
      ),
    ),
  );

db.transaction((tx) => {
  setSetting(tx as never, "schoolName", "SMA Negeri Contoh");
  setSetting(tx as never, "timezone", "Asia/Jakarta");
  for (const c of classRows) tx.insert(classes).values(c).run();
  for (const n of ["Ruang 1", "Ruang 2", "Ruang 3"])
    tx.insert(rooms).values({ id: ulid(), name: n, capacity: 40 }).run();
  for (const p of people) tx.insert(users).values(p).run();
});
console.log(`Seed selesai di ${dir}: ${people.length} pengguna. Login admin: admin / admin12345`);
