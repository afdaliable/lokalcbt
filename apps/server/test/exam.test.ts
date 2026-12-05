import { beforeAll, expect, test } from "bun:test";
import { type SelectionRule, buildOptionOrder } from "@lokalcbt/shared";
import { eq } from "drizzle-orm";
import { attempts, examSessions, exams, media, sessionParticipants } from "../src/db/schema";
import { buildStudentItems, loadPackageSource } from "../src/lib/package";
import { addUser, call, login, makeApp } from "./helpers";

const ctx = {} as Awaited<ReturnType<typeof makeApp>>;
let teacher: string;
let other: string;
let admin: string;
let studentId: string;

beforeAll(async () => {
  Object.assign(ctx, await makeApp());
  await addUser(ctx, "teacher", "teacher");
  await addUser(ctx, "teacher", "other");
  await addUser(ctx, "admin");
  studentId = await addUser(ctx, "student");
  teacher = await login(ctx, "teacher");
  other = await login(ctx, "other");
  admin = await login(ctx, "admin");
});

const root = "/api/exams";
const metadata = { name: "Ujian", durationMinutes: 45 };
const mcq = {
  type: "mcq",
  stemMd: "Tentukan nilai x.",
  options: [
    { id: "o1", text_md: "A" },
    { id: "o2", text_md: "B" },
  ],
  answerKey: { correct: "o1" },
  defaultPoints: 2,
  tags: ["bab1"],
};

async function posted(path: string, cookie: string, json?: unknown) {
  const response = await call(ctx, "POST", path, { cookie, json });
  expect(response.status).toBe(201);
  return (await response.json()).id as string;
}

const addBank = (cookie = teacher) => posted("/api/banks", cookie, { name: "Bank" });
const addQuestion = (bankId: string, cookie = teacher, payload: unknown = mcq) =>
  posted(`/api/banks/${bankId}/questions`, cookie, payload);
const create = (cookie: string, data: unknown) => posted(root, cookie, data);
const patch = (id: string, data: unknown, cookie = teacher) =>
  call(ctx, "PATCH", `${root}/${id}`, { cookie, json: data });
const exam = async (id: string, cookie = teacher) =>
  (await call(ctx, "GET", `${root}/${id}`, { cookie })).json();
const error = async (response: Response, status: number, code: string) => {
  expect(response.status).toBe(status);
  expect((await response.json()).error.code).toBe(code);
};

test("draft preview uses unsaved values without persisting and shares the student projection", async () => {
  const bank = await addBank();
  const questionId = await addQuestion(bank);
  const foreign = await addQuestion(await addBank(other), other);
  const id = await create(teacher, metadata);
  const preview = (json: unknown) =>
    call(ctx, "POST", `${root}/preview`, { cookie: teacher, json });
  const response = await preview({
    ...metadata,
    name: "Belum disimpan",
    examId: id,
    items: [{ questionId, position: 0 }],
  });
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const draft = await response.json();
  expect(draft.exam.name).toBe("Belum disimpan");
  expect(draft.items[0]).toMatchObject({ questionId, options: mcq.options });
  expect(JSON.stringify(draft)).not.toMatch(/answerKey|scoringJson|correct/);
  expect(await exam(id)).toMatchObject({ name: metadata.name, items: [] });
  expect((await (await preview(metadata)).json()).items).toEqual([]);
  await error(
    await preview({ ...metadata, items: [{ questionId: foreign, position: 0 }] }),
    400,
    "SOAL_TIDAK_VALID",
  );
  const labels = (ids: string[]) =>
    call(ctx, "POST", `${root}/question-labels`, { cookie: teacher, json: { ids } });
  expect(await (await labels([questionId, foreign])).json()).toEqual({
    items: [{ id: questionId, stemMd: mcq.stemMd }],
  });
  expect(await (await labels([])).json()).toEqual({ items: [] });
});

test("exam ownership, draft defaults, ready transition, duplication and soft delete", async () => {
  const bank = await addBank();
  const questionId = await addQuestion(bank);
  const id = await create(teacher, { ...metadata, items: [{ questionId, position: 0 }] });
  const othersId = await create(other, { ...metadata, name: "Ujian lain" });
  expect(await exam(id)).toMatchObject({
    ...metadata,
    status: "draft",
    passingScore: 75,
    allowReview: false,
    selection: { mode: "fixed" },
    items: [{ questionId, position: 0, points: 2 }],
  });
  const ids = async (cookie: string) =>
    (await (await call(ctx, "GET", root, { cookie })).json()).items.map(
      (item: { id: string }) => item.id,
    );
  expect(await ids(teacher)).toContain(id);
  expect(await ids(teacher)).not.toContain(othersId);
  expect(await ids(admin)).toEqual(expect.arrayContaining([id, othersId]));
  const emptyPreview = await call(ctx, "GET", `${root}/${othersId}/preview`, { cookie: other });
  expect(emptyPreview.status).toBe(200);
  expect(await emptyPreview.json()).toMatchObject({ items: [], stimuli: [], media: [] });
  for (const [method, suffix] of [
    ["GET", ""],
    ["PATCH", ""],
    ["DELETE", ""],
    ["POST", "/duplicate"],
    ["GET", "/preview"],
  ] as const)
    expect((await call(ctx, method, `${root}/${id}${suffix}`, { cookie: other })).status).toBe(403);
  await error(await patch(othersId, { status: "ready" }, other), 400, "UJIAN_KOSONG");
  await error(await patch(othersId, { status: "archived" }, other), 409, "STATUS_UJIAN");
  expect((await patch(id, { status: "ready" })).status).toBe(200);
  await error(await patch(id, { status: "draft" }), 409, "STATUS_UJIAN");
  const copy = await posted(`${root}/${id}/duplicate`, teacher);
  expect(await exam(copy)).toMatchObject({
    name: "Ujian (salinan)",
    status: "draft",
    items: [{ questionId, position: 0, points: 2 }],
  });
  expect((await call(ctx, "DELETE", `${root}/${id}`, { cookie: admin })).status).toBe(200);
  expect((await exam(id)).status).toBe("archived");
  await error(await patch(id, { name: "Diubah" }), 409, "STATUS_UJIAN");
});

test("selectable questions and random rules respect ownership, soft deletion, archive, and filters", async () => {
  const bank = await addBank();
  const foreignBank = await addBank(other);
  const deletedBank = await addBank();
  const foreignQuestion = await addQuestion(foreignBank, other);
  const active = await addQuestion(bank);
  const archived = await addQuestion(bank);
  const deleted = await addQuestion(bank);
  const wrongTag = await addQuestion(bank, teacher, { ...mcq, tags: ["bab2"] });
  const wrongType = await addQuestion(bank, teacher, {
    ...mcq,
    type: "essay",
    options: null,
    answerKey: { max_points: 2 },
  });
  expect(
    (
      await call(ctx, "POST", `/api/banks/${bank}/questions/${archived}/archive`, {
        cookie: teacher,
      })
    ).status,
  ).toBe(200);
  expect(
    (await call(ctx, "DELETE", `/api/banks/${bank}/questions/${deleted}`, { cookie: teacher }))
      .status,
  ).toBe(200);
  expect((await call(ctx, "DELETE", `/api/banks/${deletedBank}`, { cookie: teacher })).status).toBe(
    200,
  );
  const post = (json: unknown) => call(ctx, "POST", root, { cookie: teacher, json });
  for (const questionId of [foreignQuestion, archived, deleted, "missing"]) {
    await error(
      await post({ ...metadata, items: [{ questionId, position: 0 }] }),
      400,
      "SOAL_TIDAK_VALID",
    );
  }
  await error(await post({ ...metadata, durationMinutes: 0 }), 400, "VALIDASI");
  await error(await post({ ...metadata, minMinutesBeforeSubmit: -1 }), 400, "VALIDASI");
  await error(await post({ ...metadata, subjectId: "missing" }), 400, "MAPEL_TIDAK_VALID");
  await error(
    await post({
      ...metadata,
      items: [
        { questionId: active, position: 0 },
        { questionId: active, position: 1 },
      ],
    }),
    400,
    "SOAL_DUPLIKAT",
  );

  const id = await create(teacher, metadata);
  await error(
    await patch(id, { items: [{ questionId: foreignQuestion, position: 0 }] }, admin),
    400,
    "SOAL_TIDAK_VALID",
  );
  expect(
    await create(admin, { ...metadata, items: [{ questionId: foreignQuestion, position: 0 }] }),
  ).toBeTruthy();
  const selection = (bankId: string, tags = ["bab1"]) => ({
    mode: "random_from_banks",
    rules: [{ bank_id: bankId, count: 10, tags, types: ["mcq"] }],
  });
  for (const bankId of [foreignBank, deletedBank, "missing"])
    await error(await post({ ...metadata, selection: selection(bankId) }), 400, "BANK_TIDAK_VALID");
  await error(
    await post({ ...metadata, selection: selection(bank, ["missing"]) }),
    400,
    "UJIAN_KOSONG",
  );
  const random = await create(teacher, { ...metadata, selection: selection(bank) });
  expect((await patch(random, { status: "ready" })).status).toBe(200);
  const preview = await call(ctx, "GET", `${root}/${random}/preview`, { cookie: teacher });
  expect(preview.status).toBe(200);
  expect((await preview.json()).items).toEqual([
    expect.objectContaining({ questionId: active, points: 2 }),
  ]);

  const count = (bankId: string, tags = ["bab1", "other"]) =>
    call(ctx, "POST", `${root}/candidates`, {
      cookie: teacher,
      json: { bank_id: bankId, tags, types: ["mcq"] },
    });
  expect(await (await count(bank)).json()).toEqual({ count: 1 });
  expect(await (await count(bank, ["unknown"])).json()).toEqual({ count: 0 });
  await error(await count(foreignBank), 400, "BANK_TIDAK_VALID");
  expect(
    (
      await patch(random, {
        selection: { mode: "fixed" },
        items: [
          { questionId: wrongTag, position: 1 },
          { questionId: wrongType, position: 0 },
        ],
      })
    ).status,
  ).toBe(200);
});

test("empty random filters are unrestricted in counts, validation and preview", async () => {
  const bank = await addBank();
  const tagged = await addQuestion(bank);
  const untagged = await addQuestion(bank, teacher, { ...mcq, tags: [] });
  const essay = await addQuestion(bank, teacher, {
    ...mcq,
    type: "essay",
    options: null,
    answerKey: { max_points: 2 },
  });
  const cases: [Pick<SelectionRule, "tags" | "types">, string[]][] = [
    [{ tags: [], types: ["mcq"] }, [tagged, untagged]],
    [{ tags: ["bab1"], types: [] }, [tagged, essay]],
    [{ tags: [], types: [] }, [tagged, untagged, essay]],
  ];
  for (const [filters, expected] of cases) {
    const candidate = { bank_id: bank, ...filters };
    const count = await call(ctx, "POST", `${root}/candidates`, {
      cookie: teacher,
      json: candidate,
    });
    expect(count.status).toBe(200);
    expect(await count.json()).toEqual({ count: expected.length });

    const id = await create(teacher, {
      ...metadata,
      selection: {
        mode: "random_from_banks",
        rules: [{ ...candidate, count: expected.length }],
      },
    });
    expect((await patch(id, { status: "ready" })).status).toBe(200);
    const preview = await call(ctx, "GET", `${root}/${id}/preview`, { cookie: teacher });
    expect(preview.status).toBe(200);
    const { items } = await preview.json();
    expect(items.map((item: { questionId: string }) => item.questionId).sort()).toEqual(
      expected.sort(),
    );
  }
});

test("ready exam locks item, selection, and duration changes only after a real attempt", async () => {
  const bank = await addBank();
  const questionId = await addQuestion(bank);
  const id = await create(teacher, { ...metadata, items: [{ questionId, position: 0 }] });
  expect((await patch(id, { status: "ready" })).status).toBe(200);
  expect(
    (await patch(id, { durationMinutes: 60, items: [{ questionId, position: 0, points: 3 }] }))
      .status,
  ).toBe(200);
  const sessionId = `session-${id}`;
  const participantId = `participant-${id}`;
  ctx.db
    .insert(examSessions)
    .values({
      id: sessionId,
      examId: id,
      name: "Sesi",
      startsAt: 1,
      endsAt: 2,
      token: "ABCDEF",
      tokenRotatedAt: 1,
    })
    .run();
  ctx.db
    .insert(sessionParticipants)
    .values({ id: participantId, sessionId, userId: studentId })
    .run();
  expect((await patch(id, { durationMinutes: 61 })).status).toBe(200);
  ctx.db
    .insert(attempts)
    .values({
      id: `attempt-${id}`,
      participantId,
      seed: "test",
      itemOrderJson: "[]",
      optionOrderJson: "{}",
      startedAt: 1,
      deadlineAt: 2,
    })
    .run();
  for (const data of [
    { durationMinutes: 62 },
    { items: [{ questionId, position: 0, points: 4 }] },
    { selection: { mode: "random_from_banks", rules: [{ bank_id: bank, count: 1 }] } },
  ]) {
    const response = await patch(id, data);
    expect(response.status).toBe(409);
    expect((await response.json()).error).toMatchObject({
      code: "UJIAN_TERKUNCI",
      message: expect.stringContaining("Duplikat ujian"),
    });
  }
  expect(
    (
      await patch(id, {
        name: "Nama baru",
        instructionsMd: "Petunjuk baru",
        durationMinutes: 61,
        selection: { mode: "fixed" },
        items: [{ questionId, position: 0, points: 3 }],
      })
    ).status,
  ).toBe(200);
  expect(await exam(id)).toMatchObject({
    name: "Nama baru",
    instructionsMd: "Petunjuk baru",
    durationMinutes: 61,
    items: [{ questionId, position: 0, points: 3 }],
  });
});

test("preview returns the student view without stored keys, even inside option objects", async () => {
  const bank = await addBank();
  const hidden = "PRIVATE_MARKER";
  const sha256 = "e".repeat(64);
  const mediaId = "exam-test-media";
  ctx.db.insert(media).values({ id: mediaId, sha256, mime: "image/png", size: 37 }).run();
  const stimulusId = await posted(`/api/banks/${bank}/stimuli`, teacher, {
    title: "Bacaan",
    contentMd: "Teks.",
  });
  const foreignBank = await addBank(other);
  const foreignStimulus = await posted(`/api/banks/${foreignBank}/stimuli`, other, {
    title: "Teks privat",
    contentMd: hidden,
  });
  const questionIds = [];
  const maliciousOptions = [
    { id: "o1", text_md: "A", correct: hidden },
    { id: "o2", text_md: "B", media_id: mediaId, metadata: { scoring: hidden } },
    { id: "o3", text_md: "C" },
    { id: "o4", text_md: "D" },
  ];
  for (const payload of [
    { ...mcq, options: maliciousOptions, stimulusId, scoring: { mode: "all_or_nothing" } },
    {
      ...mcq,
      type: "essay",
      options: { correct: hidden },
      answerKey: { rubric_md: hidden, max_points: 3 },
      stimulusId: foreignStimulus,
    },
    {
      ...mcq,
      type: "short_answer",
      options: null,
      answerKey: { accepted: [hidden], numeric_tolerance: 2 },
      stimulusId,
    },
    {
      ...mcq,
      type: "true_false",
      options: [{ id: "s", statement_md: "Klaim.", answers: hidden }],
      answerKey: { answers: { s: true } },
    },
    {
      ...mcq,
      type: "matching",
      options: {
        left: [
          { id: "l1", text_md: "Satu" },
          { id: "l2", text_md: "Dua", pairs: hidden },
        ],
        right: [
          { id: "r1", text_md: "A" },
          { id: "r2", text_md: "B" },
        ],
      },
      answerKey: { pairs: { l1: "r1", l2: "r2" } },
    },
  ])
    questionIds.push(await addQuestion(bank, teacher, payload));
  const id = await create(teacher, {
    ...metadata,
    shuffleOptions: true,
    instructionsMd: `![Gambar](media:${sha256})`,
    items: questionIds.map((questionId, position) => ({
      questionId,
      position,
      points: position + 4,
    })),
  });
  const previousAttempts = ctx.db.select().from(attempts).all().length;
  const preview = await call(ctx, "GET", `${root}/${id}/preview`, { cookie: teacher });
  expect(preview.status).toBe(200);
  expect(preview.headers.get("cache-control")).toBe("no-store");
  const serialized = await preview.text();
  for (const forbidden of [
    "correct",
    "answers",
    "pairs",
    "accepted",
    "rubric_md",
    "max_points",
    "numeric_tolerance",
    "scoring",
    "answer_key_json",
    hidden,
  ])
    expect(serialized).not.toContain(forbidden);
  const view = JSON.parse(serialized);
  expect(view.stimuli).toEqual([{ id: stimulusId, title: "Bacaan", contentMd: "Teks." }]);
  expect(view.media).toEqual([{ id: mediaId, url: `/media/${sha256}`, size: 37 }]);
  expect(
    view.items.map((item: { questionId: string; number: number; points: number }) => [
      item.questionId,
      item.number,
      item.points,
    ]),
  ).toEqual([
    [questionIds[0], 1, 4],
    [questionIds[2], 2, 6],
    [questionIds[1], 3, 5],
    [questionIds[3], 4, 7],
    [questionIds[4], 5, 8],
  ]);
  expect(view.items[2].stimulusId).toBeNull();
  expect(ctx.db.select().from(attempts).all().length).toBe(previousAttempts);
  const row = ctx.db.select().from(exams).where(eq(exams.id, id)).get();
  if (!row) throw new Error("Exam not found");
  const source = loadPackageSource(ctx.db, row);
  const pack = buildStudentItems(source, "seed-a");
  expect(pack).toEqual(buildStudentItems(source, "seed-a"));
  expect(pack.optionOrder[questionIds[0] ?? ""]).toEqual(
    buildOptionOrder(
      { questionId: questionIds[0] ?? "", type: "mcq", options: maliciousOptions },
      { shuffleOptions: true },
      "seed-a",
    ),
  );
  expect(await (await call(ctx, "GET", "/api/media", { cookie: admin })).json()).toMatchObject({
    items: expect.arrayContaining([
      expect.objectContaining({
        id: mediaId,
        references: expect.arrayContaining([{ kind: "exam", examId: id }]),
      }),
    ]),
  });
});
