import { generatePassword, generateToken, guessGradeLevel } from "@lokalcbt/shared";
import { ulid } from "ulid";
import { hashPassword } from "../auth/password";
import type { Db } from "../db/client";
import {
  classes,
  examItems,
  examSessions,
  exams,
  questionBanks,
  questions,
  rooms,
  sessionParticipants,
  stimuli,
  subjects,
  users,
} from "../db/schema";
import { mathQuestions, readingQuestions, scienceQuestions } from "../lib/example-questions";
import { storeMedia } from "../lib/media";

function isEmpty(db: Db) {
  return db.sqlite
    .query<{ name: string }, []>(
      "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '_migrations'",
    )
    .all()
    .every(
      ({ name }) =>
        db.sqlite.query(`SELECT 1 FROM "${name.replaceAll('"', '""')}" LIMIT 1`).get() === null,
    );
}

const illustration =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 160" width="200" height="160"><path fill="#eee4d0" d="M0 100h200v60H0z"/><path fill="none" stroke="#755232" stroke-width="4" d="m100 97 0 38m0-19-22 25m22-15 20 20"/><path fill="none" stroke="#24743d" stroke-width="6" d="M100 101V23"/><path fill="#45a45c" d="M100 58Q49 67 33 21q59 0 67 37m0 20q29-45 64-30-16 37-64 30"/></svg>';

export async function seedDemo(db: Db, mediaDir: string, now = Date.now(), studentCount = 300) {
  if (!isEmpty(db)) return false;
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
  for (let i = 1; i <= 3; i++)
    await add("teacher", `guru${i}`, `Guru ${i}`, { nip: `1980000${i}` });
  for (let i = 1; i <= 2; i++) await add("proctor", `pengawas${i}`, `Pengawas ${i}`);
  const classRows = ["X-1", "X-2", "XI-1", "XI-2", "XII-1", "XII-2"].map((name) => ({
    id: ulid(),
    name,
    gradeLevel: guessGradeLevel(name),
  }));
  for (const [index, cl] of classRows.entries())
    await Promise.all(
      Array.from(
        {
          length:
            Math.floor(studentCount / classRows.length) +
            Number(index < studentCount % classRows.length),
        },
        (_, i) =>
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

  return db.sqlite
    .transaction(() => {
      if (!isEmpty(db)) return false;
      const setting = db.sqlite.query(
        "INSERT INTO settings (key, value_json, created_at, updated_at) VALUES (?, ?, ?, ?)",
      );
      setting.run("schoolName", JSON.stringify("SMA Negeri Contoh"), now, now);
      setting.run("timezone", JSON.stringify("Asia/Jakarta"), now, now);
      db.insert(classes).values(classRows).run();
      const roomRows = [1, 2, 3].map((n) => ({ id: ulid(), name: `Ruang ${n}`, capacity: 50 }));
      db.insert(rooms).values(roomRows).run();
      for (const p of people) db.insert(users).values(p).run();
      const image = storeMedia(db, mediaDir, new TextEncoder().encode(illustration), "tanaman.svg");
      const banks = [
        { code: "MAT", name: "Matematika" },
        { code: "BIN", name: "Bahasa Indonesia" },
        { code: "IPA", name: "IPA" },
      ];
      const examIds: string[] = [];
      for (const [i, { code, name }] of banks.entries()) {
        const subjectId = ulid();
        const ownerId = people.find((p) => p.username === `guru${i + 1}`)?.id;
        const bankId = ulid();
        db.insert(subjects).values({ id: subjectId, code, name }).run();
        db.insert(questionBanks)
          .values({ id: bankId, subjectId, ownerId, name, gradeLevel: 10 })
          .run();
        const items: { id: string; points: number }[] = [];
        for (const [j, reader] of ["Rani", "Dimas", "Sari", "Nadia", "Bima"].entries()) {
          const plant = ["kacang", "jagung", "cabai", "tomat", "bunga matahari"][j] ?? "kacang";
          const stimulusId = i === 1 ? ulid() : undefined;
          if (stimulusId)
            db.insert(stimuli)
              .values({
                id: stimulusId,
                bankId,
                title: `Kegiatan ${reader}`,
                contentMd: `${reader} mengajak teman membaca buku di perpustakaan. Setelah itu mereka kembali ke kelas untuk menulis rangkuman.`,
              })
              .run();
          const drafts =
            i === 0
              ? mathQuestions(j + 2)
              : i === 1
                ? readingQuestions(reader)
                : scienceQuestions(plant, `![Ilustrasi tanaman](media:${image.id})`);
          for (const draft of drafts) {
            const id = ulid();
            db.insert(questions)
              .values({
                id,
                bankId,
                stimulusId,
                type: draft.type,
                stemMd: draft.stemMd,
                optionsJson: JSON.stringify(draft.options),
                answerKeyJson: JSON.stringify(draft.answerKey),
                scoringJson: draft.scoring ? JSON.stringify(draft.scoring) : null,
                defaultPoints: draft.defaultPoints,
                sortOrder: items.length,
              })
              .run();
            items.push({ id, points: draft.defaultPoints });
          }
        }
        if (i < 2) {
          const examId = ulid();
          db.insert(exams)
            .values({
              id: examId,
              authorId: ownerId,
              subjectId,
              name: `Latihan ${name}`,
              durationMinutes: 45,
              status: "ready",
            })
            .run();
          db.insert(examItems)
            .values(
              items
                .slice(0, 18)
                .map(({ id, points }, position) => ({ examId, questionId: id, position, points })),
            )
            .run();
          examIds.push(examId);
        }
      }
      const day = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Jakarta",
        dateStyle: "short",
      }).format(now);
      const startsAt = Math.min(now + 15 * 60_000, Date.parse(`${day}T23:59:59.999+07:00`));
      const examId = examIds[0];
      if (!examId) throw new Error("Ujian demo tidak tersedia.");
      const sessionId = ulid();
      db.insert(examSessions)
        .values({
          id: sessionId,
          examId,
          roomId: roomRows[0]?.id,
          name: "Latihan kelas X-1",
          startsAt,
          endsAt: startsAt + 60 * 60_000,
          token: generateToken(),
          tokenRotatedAt: now,
        })
        .run();
      for (const p of people)
        if (p.classId === classRows[0]?.id && p.id) {
          db.insert(sessionParticipants).values({ id: ulid(), sessionId, userId: p.id }).run();
        }
      return true;
    })
    .immediate();
}
