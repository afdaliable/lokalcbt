import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { unzipSync, zipSync } from "fflate";
import { sanitizeSvg, sniffMime } from "../src/lib/media";
import { addUser, call, login, makeApp } from "./helpers";

const PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
);
const fileForm = (bytes: Uint8Array, name: string) => {
  const f = new FormData();
  f.set("file", new File([bytes as BlobPart], name));
  return f;
};

type Ctx = Awaited<ReturnType<typeof makeApp>>;
const ctx = {} as Ctx;
const ck: Record<string, string> = {};
beforeAll(async () => {
  Object.assign(ctx, await makeApp());
  const users: { role: "admin" | "teacher"; name: string }[] = [
    { role: "admin", name: "admin" },
    { role: "teacher", name: "guru1" },
    { role: "teacher", name: "guru2" },
  ];
  for (const { role, name } of users) {
    await addUser(ctx, role, name);
    ck[name] = await login(ctx, name);
  }
});

const mkBank = async (cookie: string, name = "Bank") =>
  (await (await call(ctx, "POST", "/api/banks", { cookie, json: { name } })).json()).id as string;

test("previews and imports all 40 Word questions with embedded image, math and stimulus", async () => {
  const ctx = await makeApp();
  await addUser(ctx, "teacher");
  const cookie = await login(ctx, "teacher");
  const id = (
    await (await call(ctx, "POST", "/api/banks", { cookie, json: { name: "Word" } })).json()
  ).id;
  const bytes = readFileSync(new URL("../../../templates/import-soal.docx", import.meta.url));
  const send = (action: string, input: Uint8Array) =>
    call(ctx, "POST", `/api/banks/${id}/import/${action}`, {
      cookie,
      form: fileForm(input, "contoh.docx"),
    });
  const preview = await send("preview", bytes);
  expect(preview.status).toBe(200);
  const parsed = await preview.json();
  expect(parsed.summary).toEqual({ total: 40, valid: 40, error: 0 });
  const stimulus = "Tambahkan satu pada bilangan awal.";
  expect(parsed.rows[0]).toMatchObject({ stimulus });
  expect(parsed.rows[1]).toMatchObject({ stimulus });
  expect(parsed.rows[2].stimulus).toBeUndefined();
  const previewImageId = /\(media:([^)]+)\)/.exec(parsed.rows[0].stem)?.[1];
  expect(parsed.images[previewImageId ?? ""]).toMatch(/^data:image\/png;base64,/);
  expect((await call(ctx, "GET", `/media/${previewImageId}`, { cookie })).status).toBe(404);
  const entries = unzipSync(bytes);
  const text = new TextDecoder().decode(entries["word/document.xml"]);
  entries["word/document.xml"] = new TextEncoder().encode(text.replace("Kunci: B", "Kunci: Z"));
  const malformed = await (await send("preview", zipSync(entries))).json();
  expect(malformed.rows[0]).toMatchObject({ row: 1, status: "error" });
  expect(malformed.summary).toEqual({ total: 40, valid: 39, error: 1 });
  const committed = await send("commit", bytes);
  expect(committed.status).toBe(200);
  expect(await committed.json()).toEqual({ imported: 40, skipped: 0 });
  const { items } = await (await call(ctx, "GET", `/api/banks/${id}/questions`, { cookie })).json();
  expect(items).toHaveLength(40);
  expect(items[0]).toMatchObject({ answerKey: { correct: "b" }, stimulusId: items[1].stimulusId });
  const { items: attached } = await (
    await call(ctx, "GET", `/api/banks/${id}/stimuli`, { cookie })
  ).json();
  expect(attached).toEqual([
    expect.objectContaining({ id: items[0].stimulusId, title: "Aritmetika", contentMd: stimulus }),
  ]);
  expect(items[0].stemMd).toContain("$0+1$");
  const imageId = /\(media:([^)]+)\)/.exec(items[0].stemMd)?.[1];
  expect(imageId).toBeDefined();
  const image = await call(ctx, "GET", `/media/${imageId}`, { cookie });
  expect(image.headers.get("Content-Type")).toBe("image/png");
});

const examples = (mediaId?: string) => [
  {
    type: "mcq",
    stemMd: `Berapa $1+1$?${mediaId ? ` ![g](media:${mediaId})` : ""}`,
    options: [
      { id: "x1", text_md: "1" },
      { id: "x2", text_md: "2" },
      { id: "x3", text_md: "3" },
    ],
    answerKey: { correct: "x2" },
    defaultPoints: 2,
    tags: ["bab1", "mudah"],
  },
  {
    type: "mcq_multi",
    stemMd: "Pilih prima",
    options: [
      { id: "a", text_md: "2" },
      { id: "b", text_md: "4" },
      { id: "c", text_md: "5" },
    ],
    answerKey: { correct: ["a", "c"] },
    scoring: { mode: "proportional" },
    defaultPoints: 3,
    tags: [],
  },
  {
    type: "true_false",
    stemMd: "Nilai pernyataan",
    options: [
      { id: "s1", statement_md: "Bumi bulat" },
      { id: "s2", statement_md: "Bumi datar" },
    ],
    answerKey: { answers: { s1: true, s2: false } },
    defaultPoints: 2,
    tags: ["ipa"],
  },
  {
    type: "matching",
    stemMd: "Jodohkan",
    options: {
      left: [
        { id: "l1", text_md: "Jakarta" },
        { id: "l2", text_md: "Bandung" },
      ],
      right: [
        { id: "r1", text_md: "Jabar" },
        { id: "r2", text_md: "DKI" },
        { id: "r3", text_md: "Bali" },
      ],
    },
    answerKey: { pairs: { l1: "r2", l2: "r1" } },
    defaultPoints: 2,
    tags: [],
  },
  {
    type: "short_answer",
    stemMd: "Ibu kota?",
    options: null,
    answerKey: { accepted: ["jakarta", "dki jakarta"], numeric_tolerance: null },
    defaultPoints: 1,
    tags: ["geo"],
  },
  {
    type: "short_answer",
    stemMd: "Pi?",
    options: null,
    answerKey: { accepted: ["3.14"], numeric_tolerance: 0.01 },
    defaultPoints: 1,
    tags: [],
  },
  {
    type: "essay",
    stemMd: "Jelaskan",
    options: null,
    answerKey: { rubric_md: "Lengkap", max_points: 10 },
    defaultPoints: 10,
    tags: [],
  },
];

test("round-trips portable bank content and media across servers and rejects damage or duplicates", async () => {
  const source = await makeApp();
  const target = await makeApp();
  for (const server of [source, target]) await addUser(server, "teacher");
  await addUser(source, "admin");
  const from = await login(source, "teacher");
  const to = await login(target, "teacher");
  const admin = await login(source, "admin");
  const subject = await (
    await call(source, "POST", "/api/subjects", {
      cookie: admin,
      json: { code: "MAT", name: "Matematika" },
    })
  ).json();
  expect(subject.id).toBeDefined();
  const { id } = await (
    await call(source, "POST", "/api/banks", {
      cookie: from,
      json: { name: "Paket", subjectId: subject.id, gradeLevel: 9, description: "Contoh" },
    })
  ).json();
  const uploaded = await (
    await call(source, "POST", "/api/media", {
      cookie: from,
      form: fileForm(PNG, "question.png"),
    })
  ).json();
  expect(uploaded.id).toBeDefined();
  const stim = await (
    await call(source, "POST", `/api/banks/${id}/stimuli`, {
      cookie: from,
      json: { title: "Bacaan", contentMd: `![](media:${uploaded.id})` },
    })
  ).json();
  for (const q of examples(uploaded.id)) {
    const response = await call(source, "POST", `/api/banks/${id}/questions`, {
      cookie: from,
      json: { ...q, stimulusId: stim.id, difficultyLabel: "mudah" },
    });
    expect(response.status).toBe(201);
  }
  const exported = await call(source, "GET", `/api/banks/${id}/export-package`, { cookie: from });
  expect(exported.status).toBe(200);
  expect(exported.headers.get("Content-Disposition")).toContain(".lokalcbt");
  const bytes = new Uint8Array(await exported.arrayBuffer());
  const entries = unzipSync(bytes);
  const hdr = JSON.parse(new TextDecoder().decode(entries["manifest.json"]));
  expect(hdr).toMatchObject({
    version: 1,
    questionCount: 7,
    subject: { code: "MAT", name: "Matematika" },
  });
  const send = (content: Uint8Array) =>
    call(target, "POST", "/api/banks/import-package", {
      cookie: to,
      form: fileForm(content, "bank.lokalcbt"),
    });
  const damaged = await send(zipSync({ ...entries, "bank.json": new TextEncoder().encode("{}") }));
  expect(damaged.status).toBe(400);
  expect((await damaged.json()).error.message).toContain("Checksum");
  const mediaPath = Object.keys(entries).find((key) => key.startsWith("media/")) ?? "";
  const badMedia = await send(zipSync({ ...entries, [mediaPath]: Uint8Array.of(1) }));
  expect(badMedia.status).toBe(400);
  expect((await badMedia.json()).error.code).toBe("PAKET_RUSAK");
  const future = await send(
    zipSync({
      ...entries,
      "manifest.json": new TextEncoder().encode(JSON.stringify({ ...hdr, version: 2 })),
    }),
  );
  expect(future.status).toBe(400);
  expect((await future.json()).error.code).toBe("PAKET_VERSI");
  const imported = await send(bytes);
  expect(imported.status).toBe(201);
  const record = await imported.json();
  expect(record.imported).toBe(7);
  const duplicate = await send(bytes);
  expect(duplicate.status).toBe(409);
  expect((await duplicate.json()).error.code).toBe("PAKET_DUPLIKAT");
  const roundTrip = await call(target, "GET", `/api/banks/${record.id}/export-package`, {
    cookie: to,
  });
  expect(roundTrip.status).toBe(200);
  expect(unzipSync(new Uint8Array(await roundTrip.arrayBuffer()))).toEqual(entries);
});

describe("banks & ownership", () => {
  test("teacher sees only own banks, cannot touch another's; admin sees all", async () => {
    const a = await mkBank(ck.guru1 ?? "", "A");
    await mkBank(ck.guru2 ?? "", "B");
    expect(
      (await (await call(ctx, "GET", "/api/banks", { cookie: ck.guru1 })).json()).items.map(
        (b: { name: string }) => b.name,
      ),
    ).toEqual(["A"]);
    expect(
      (await (await call(ctx, "GET", "/api/banks", { cookie: ck.admin })).json()).items.length,
    ).toBe(2);
    expect((await call(ctx, "GET", `/api/banks/${a}/questions`, { cookie: ck.guru2 })).status).toBe(
      403,
    );
    expect((await call(ctx, "DELETE", `/api/banks/${a}`, { cookie: ck.guru2 })).status).toBe(403);
    expect((await call(ctx, "GET", `/api/banks/${a}/questions`, { cookie: ck.admin })).status).toBe(
      200,
    );
  });
});

describe("questions CRUD, validation, filters", () => {
  test("invalid question rejected with readable reason; valid saved, edited, filtered, duplicated", async () => {
    const bank = await mkBank(ck.guru1 ?? "");
    const bad = await call(ctx, "POST", `/api/banks/${bank}/questions`, {
      cookie: ck.guru1,
      json: { ...examples()[0], answerKey: { correct: "zzz" } },
    });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.message).toContain("Kunci tidak ada di opsi");
    for (const q of examples())
      expect(
        (await call(ctx, "POST", `/api/banks/${bank}/questions`, { cookie: ck.guru1, json: q }))
          .status,
      ).toBe(201);
    const list = async (qs: string) =>
      (
        await (
          await call(ctx, "GET", `/api/banks/${bank}/questions${qs}`, { cookie: ck.guru1 })
        ).json()
      ).items;
    expect((await list("")).length).toBe(7);
    expect((await list("?type=short_answer")).length).toBe(2);
    expect((await list("?tag=ipa")).length).toBe(1);
    expect((await list("?q=prima")).length).toBe(1);
    const tags = (
      await (await call(ctx, "GET", `/api/banks/${bank}/tags`, { cookie: ck.guru1 })).json()
    ).items;
    expect(tags.map((t: { tag: string }) => t.tag).sort()).toEqual(["bab1", "geo", "ipa", "mudah"]);
    const first = (await list(""))[0];
    const put = await call(ctx, "PUT", `/api/banks/${bank}/questions/${first.id}`, {
      cookie: ck.guru1,
      json: { ...first, stemMd: "Diubah" },
    });
    expect((await put.json()).version).toBe(2);
    await call(ctx, "POST", `/api/banks/${bank}/questions/${first.id}/duplicate`, {
      cookie: ck.guru1,
    });
    expect((await list("")).length).toBe(8);
    await call(ctx, "DELETE", `/api/banks/${bank}/questions/${first.id}`, { cookie: ck.guru1 });
    expect((await list("")).length).toBe(7);
  });
});

describe("question archive and order", () => {
  const cookie = () => ck.guru1 ?? "";
  const create = async (base: string, stemMd: string) => {
    const response = await call(ctx, "POST", base, {
      cookie: cookie(),
      json: { ...examples()[0], stemMd },
    });
    expect(response.status).toBe(201);
    return (await response.json()).id as string;
  };
  const list = async (base: string, query = "") => {
    const response = await call(ctx, "GET", `${base}${query}`, { cookie: cookie() });
    expect(response.status).toBe(200);
    return (await response.json()).items as { id: string; archivedAt: number | null }[];
  };
  const action = (base: string, id: string, name: string, json?: unknown) =>
    call(ctx, "POST", `${base}/${id}/${name}`, { cookie: cookie(), json });

  test("admin bank list counts only active questions in each bank", async () => {
    const bank = await mkBank(cookie(), "Hitungan soal");
    const otherBank = await mkBank(ck.guru2 ?? "", "Bank lain");
    const base = `/api/banks/${bank}/questions`;
    const archived = await create(base, "Soal dipulihkan");
    const staysArchived = await create(base, "Soal tetap diarsipkan");
    const deleted = await create(base, "Soal dihapus");
    await create(base, "Soal aktif");
    const otherQuestion = await call(ctx, "POST", `/api/banks/${otherBank}/questions`, {
      cookie: ck.guru2,
      json: examples()[0],
    });
    expect(otherQuestion.status).toBe(201);
    expect((await action(base, archived, "archive")).status).toBe(200);
    expect((await action(base, staysArchived, "archive")).status).toBe(200);
    expect((await call(ctx, "DELETE", `${base}/${deleted}`, { cookie: cookie() })).status).toBe(
      200,
    );

    const counts = async () => {
      const response = await call(ctx, "GET", "/api/banks", { cookie: ck.admin });
      expect(response.status).toBe(200);
      const { items } = await response.json();
      return [bank, otherBank].map(
        (id) => items.find((b: { id: string }) => b.id === id)?.questionCount,
      );
    };
    expect(await counts()).toEqual([1, 1]);
    expect((await action(base, archived, "restore")).status).toBe(200);
    expect(await counts()).toEqual([2, 1]);
  });

  test("archive is owner-scoped, filtered out of active views and exports, and reversible", async () => {
    const bank = await mkBank(cookie(), "Arsip");
    const base = `/api/banks/${bank}/questions`;
    const id = await create(base, "Soal arsip");
    expect(await list(base, "?archived=true")).toEqual([]);
    expect((await call(ctx, "POST", `${base}/${id}/archive`, { cookie: ck.guru2 })).status).toBe(
      403,
    );
    expect((await action(base, "missing", "restore")).status).toBe(404);
    expect((await action(base, id, "archive")).status).toBe(200);
    expect(await list(base)).toEqual([]);
    const archived = await list(base, "?archived=true&tag=bab1");
    expect(archived).toEqual([expect.objectContaining({ id, archivedAt: expect.any(Number) })]);
    expect((await action(base, id, "archive")).status).toBe(200);
    expect(await list(base, "?archived=true")).toEqual(archived);
    expect((await call(ctx, "GET", `${base}?archived=oops`, { cookie: cookie() })).status).toBe(
      400,
    );
    const bankItems = (await (await call(ctx, "GET", "/api/banks", { cookie: cookie() })).json())
      .items as { id: string; questionCount: number }[];
    expect(bankItems.find((b) => b.id === bank)?.questionCount).toBe(0);
    const tags = async (query = "") =>
      (
        await (
          await call(ctx, "GET", `/api/banks/${bank}/tags${query}`, { cookie: cookie() })
        ).json()
      ).items;
    expect(await tags()).toEqual([]);
    expect(await tags("?archived=true")).toHaveLength(2);
    const response = await call(ctx, "GET", `/api/banks/${bank}/export`, { cookie: cookie() });
    expect(response.status).toBe(200);
    const preview = await call(ctx, "POST", `/api/banks/${bank}/import/preview`, {
      cookie: cookie(),
      form: fileForm(new Uint8Array(await response.arrayBuffer()), "export.zip"),
    });
    expect((await preview.json()).summary.total).toBe(0);
    expect((await action(base, id, "restore")).status).toBe(200);
    expect(await list(base, "?archived=false")).toEqual([
      expect.objectContaining({ id, archivedAt: null }),
    ]);
  });

  test("moves among active siblings and appends created, duplicated and imported questions", async () => {
    const bank = await mkBank(cookie(), "Urutan");
    const base = `/api/banks/${bank}/questions`;
    const ids = async () => (await list(base)).map(({ id }) => id);
    const first = await create(base, "Pertama");
    const second = await create(base, "Kedua");
    const third = await create(base, "Ketiga");
    expect(await ids()).toEqual([first, second, third]);
    expect((await action(base, first, "move", { direction: "up" })).status).toBe(200);
    expect(await ids()).toEqual([first, second, third]);
    expect((await action(base, second, "archive")).status).toBe(200);
    expect((await action(base, second, "move", { direction: "up" })).status).toBe(409);
    expect((await action(base, first, "move", { direction: "sideways" })).status).toBe(400);
    expect((await action(base, first, "move", { direction: "down" })).status).toBe(200);
    expect(await ids()).toEqual([third, first]);
    expect((await action(base, second, "restore")).status).toBe(200);
    expect(await ids()).toEqual([third, second, first]);
    const fourth = await create(base, "Keempat");
    const duplicate = await action(base, third, "duplicate");
    expect(duplicate.status).toBe(201);
    const { id: fifth } = await duplicate.json();
    const response = await call(ctx, "GET", `/api/banks/${bank}/export`, { cookie: cookie() });
    const imported = await call(ctx, "POST", `/api/banks/${bank}/import/commit`, {
      cookie: cookie(),
      form: fileForm(new Uint8Array(await response.arrayBuffer()), "export.zip"),
    });
    expect(await imported.json()).toEqual({ imported: 5, skipped: 0 });
    const all = await ids();
    expect(all.slice(0, 5)).toEqual([third, second, first, fourth, fifth]);
    expect(new Set(all).size).toBe(10);
  });
});

describe("media", () => {
  test("sniff by magic bytes; reject disguised file; dedupe by sha; svg sanitized; serve immutable + sandbox CSP", async () => {
    expect(sniffMime(PNG)?.mime).toBe("image/png");
    const fake = await call(ctx, "POST", "/api/media", {
      cookie: ck.guru1,
      form: fileForm(new TextEncoder().encode("MZ not an image"), "evil.png"),
    });
    expect(fake.status).toBe(400);
    const up1 = await (
      await call(ctx, "POST", "/api/media", { cookie: ck.guru1, form: fileForm(PNG, "a.png") })
    ).json();
    const up2 = await (
      await call(ctx, "POST", "/api/media", { cookie: ck.guru1, form: fileForm(PNG, "b.png") })
    ).json();
    expect(up2.id).toBe(up1.id);
    const r = await call(ctx, "GET", `/media/${up1.sha256}`, { cookie: ck.guru1 });
    expect(r.headers.get("content-type")).toBe("image/png");
    expect(r.headers.get("cache-control")).toContain("immutable");
    expect(r.headers.get("content-security-policy")).toContain("sandbox");
    expect((await call(ctx, "GET", `/media/${up1.id}`, { cookie: ck.guru1 })).status).toBe(200); // by id too
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" onload="x()"><script>alert(1)</script><a href="javascript:alert(1)"><circle r="1" onclick="y()"/></a></svg>';
    const clean = sanitizeSvg(svg);
    expect(clean).not.toMatch(/script|onload|onclick|javascript:/i);
    expect(clean).toContain("<circle");
  });
  test("oversize rejected", async () => {
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(PNG);
    expect(
      (await call(ctx, "POST", "/api/media", { cookie: ck.guru1, form: fileForm(big, "big.png") }))
        .status,
    ).toBe(413);
  });

  test("inventory includes stem, option, and stimulus references and deletes only unused media", async () => {
    const app = await makeApp();
    await addUser(app, "admin");
    await addUser(app, "teacher");
    const admin = await login(app, "admin");
    const teacher = await login(app, "teacher");
    const list = async () => {
      const response = await call(app, "GET", "/api/media", { cookie: admin });
      expect(response.status).toBe(200);
      return (await response.json()).items;
    };
    expect(await list()).toEqual([]);
    const upload = await call(app, "POST", "/api/media", {
      cookie: teacher,
      form: fileForm(PNG, "pilihan.png"),
    });
    expect(upload.status).toBe(201);
    const { id, sha256 } = await upload.json();
    const path = join(app.mediaDir, sha256);
    expect(existsSync(path)).toBe(true);
    expect(await list()).toEqual([
      expect.objectContaining({ id, size: PNG.byteLength, references: [] }),
    ]);
    const { id: bankId } = await (
      await call(app, "POST", "/api/banks", { cookie: teacher, json: { name: "Media" } })
    ).json();
    const root = `/api/banks/${bankId}`;
    const { id: stimulusId } = await (
      await call(app, "POST", `${root}/stimuli`, {
        cookie: teacher,
        json: { title: "Stimulus", contentMd: `![gambar](media:${sha256})` },
      })
    ).json();
    const create = await call(app, "POST", `${root}/questions`, {
      cookie: teacher,
      json: {
        ...examples()[0],
        stemMd: `![gambar](media:${id}) ![same](media:${sha256})`,
        options: [
          { id: "x1", text_md: `![pilihan](media:${id})` },
          { id: "x2", text_md: "", media_id: id },
        ],
      },
    });
    expect(create.status).toBe(201);
    const { id: questionId } = await create.json();
    const question = `${root}/questions/${questionId}`;
    expect((await call(app, "POST", `${question}/archive`, { cookie: teacher })).status).toBe(200);
    expect(await list()).toEqual([
      expect.objectContaining({
        id,
        references: [
          { kind: "question", bankId, questionId },
          { kind: "option", bankId, questionId, optionId: "x1" },
          { kind: "option", bankId, questionId, optionId: "x2" },
          { kind: "stimulus", bankId, stimulusId },
        ],
      }),
    ]);
    const remove = () => call(app, "DELETE", `/api/media/${id}`, { cookie: admin });
    const inUse = await remove();
    expect(inUse.status).toBe(409);
    expect((await inUse.json()).error.code).toBe("MEDIA_DIPAKAI");
    expect(existsSync(path)).toBe(true);
    expect(
      (await call(app, "PUT", question, { cookie: teacher, json: examples()[0] })).status,
    ).toBe(200);
    expect(
      (
        await call(app, "PATCH", `${root}/stimuli/${stimulusId}`, {
          cookie: teacher,
          json: { contentMd: "Teks saja" },
        })
      ).status,
    ).toBe(200);
    expect((await remove()).status).toBe(200);
    expect(await list()).toEqual([]);
    expect(existsSync(path)).toBe(false);
    expect((await remove()).status).toBe(404);
  });
});

// biome-ignore lint/suspicious/noExplicitAny: test helper over loose JSON
type AnyQ = Record<string, any>;

/** Compare banks ignoring ids: options by position, keys by position, media by sha. */
async function canon(cookie: string, bank: string) {
  const qs = (await (await call(ctx, "GET", `/api/banks/${bank}/questions`, { cookie })).json())
    .items;
  const st = (await (await call(ctx, "GET", `/api/banks/${bank}/stimuli`, { cookie })).json())
    .items as { id: string; title: string; contentMd: string }[];
  const mediaSha = async (text: string) => {
    let out = text;
    for (const m of text.matchAll(/\(media:([^)\s]+)\)/g)) {
      const r = await call(ctx, "GET", `/media/${m[1]}`, { cookie });
      out = out.replace(
        m[1] ?? "",
        `sha:${new Bun.CryptoHasher("sha256").update(new Uint8Array(await r.arrayBuffer())).digest("hex")}`,
      );
    }
    return out;
  };
  const out = await Promise.all(
    qs.map(async (q: AnyQ) => {
      const k = q.answerKey;
      const o = q.options;
      let key: unknown = k;
      if (q.type === "mcq") key = o.findIndex((x: { id: string }) => x.id === k.correct);
      if (q.type === "mcq_multi")
        key = k.correct.map((c: string) => o.findIndex((x: { id: string }) => x.id === c));
      if (q.type === "true_false") key = o.map((s: { id: string }) => k.answers[s.id]);
      if (q.type === "matching")
        key = o.left.map((l: { id: string }) =>
          o.right.findIndex((r: { id: string }) => r.id === k.pairs[l.id]),
        );
      const texts = Array.isArray(o)
        ? o.map((x: { text_md?: string; statement_md?: string }) => x.text_md ?? x.statement_md)
        : o
          ? [
              o.left.map((x: { text_md: string }) => x.text_md),
              o.right.map((x: { text_md: string }) => x.text_md),
            ]
          : null;
      return {
        type: q.type,
        stem: await mediaSha(q.stemMd),
        explanation: q.explanationMd ? await mediaSha(q.explanationMd) : null,
        texts,
        key,
        mode: q.scoring?.mode ?? null,
        points: q.defaultPoints,
        tags: [...q.tags].sort(),
        stimulus: q.stimulusId ? st.find((s) => s.id === q.stimulusId)?.title : null,
      };
    }),
  );
  // Import orders rows by sheet, so compare as a set.
  return out.sort((a, b) => `${a.type}${a.stem}`.localeCompare(`${b.type}${b.stem}`));
}

describe("excel round trip", () => {
  test("export -> import into new bank is identical (all 6 types, media, stimulus, tags)", async () => {
    const cookie = ck.guru1 ?? "";
    const src = await mkBank(cookie, "Sumber");
    const png = await (
      await call(ctx, "POST", "/api/media", { cookie, form: fileForm(PNG, "gambar.png") })
    ).json();
    const stim = await (
      await call(ctx, "POST", `/api/banks/${src}/stimuli`, {
        cookie,
        json: { title: "Teks A", contentMd: `Bacaan **tebal** ![g](media:${png.id})` },
      })
    ).json();
    for (const [i, q] of examples(png.id).entries())
      await call(ctx, "POST", `/api/banks/${src}/questions`, {
        cookie,
        json: {
          ...q,
          ...(i === 4 ? { stimulusId: stim.id } : {}),
          explanationMd: `Pembahasan **${i}** ![gambar](media:${png.id})`,
        },
      });

    const zip = new Uint8Array(
      await (await call(ctx, "GET", `/api/banks/${src}/export`, { cookie })).arrayBuffer(),
    );
    const entries = Object.keys(unzipSync(zip));
    expect(entries).toContain("soal.xlsx");
    expect(entries.some((n) => n.startsWith("media/") && n.endsWith(".png"))).toBe(true);

    const dst = await mkBank(cookie, "Tujuan");
    const prev = await (
      await call(ctx, "POST", `/api/banks/${dst}/import/preview`, {
        cookie,
        form: fileForm(zip, "bank.zip"),
      })
    ).json();
    expect(prev.summary).toEqual({ total: 7, valid: 7, error: 0 });
    const done = await (
      await call(ctx, "POST", `/api/banks/${dst}/import/commit`, {
        cookie,
        form: fileForm(zip, "bank.zip"),
      })
    ).json();
    expect(done).toEqual({ imported: 7, skipped: 0 });
    expect(await canon(cookie, dst)).toEqual(await canon(cookie, src));
  });

  test("preview flags row-level problems and commit skips them", async () => {
    const cookie = ck.guru1 ?? "";
    const bank = await mkBank(cookie);
    const XLSX = await import("xlsx");
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ["Soal", "A", "B", "C", "D", "E", "F", "G", "H", "Kunci", "Poin", "Tag", "Stimulus"],
        ["Ok?", "x", "y", "", "", "", "", "", "", "A", "1", "t", ""],
        ["Kunci hilang?", "x", "y", "", "", "", "", "", "", "D", "1", "", ""],
        ["Opsi kurang?", "x", "", "", "", "", "", "", "", "A", "1", "", ""],
        ["Gambar?", "![](media:tidakada.png)", "y", "", "", "", "", "", "", "A", "abc", "", "Nope"],
      ]),
      "PG",
    );
    const xlsx = new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
    const p = await (
      await call(ctx, "POST", `/api/banks/${bank}/import/preview`, {
        cookie,
        form: fileForm(xlsx, "s.xlsx"),
      })
    ).json();
    expect(p.summary).toEqual({ total: 4, valid: 1, error: 3 });
    expect(p.rows[1].errors).toContain("Kunci tidak ada di opsi");
    expect(p.rows[2].errors).toContain("Minimal 2 opsi");
    const msgs = p.rows[3].errors.join("|");
    expect(msgs).toContain("Media tidak ditemukan");
    expect(msgs).toContain("Poin harus berupa angka");
    expect(msgs).toContain('Stimulus "Nope"');
    expect(p.rows[3].row).toBe(5);
    expect(
      (
        await (
          await call(ctx, "POST", `/api/banks/${bank}/import/commit`, {
            cookie,
            form: fileForm(xlsx, "s.xlsx"),
          })
        ).json()
      ).imported,
    ).toBe(1);
  });

  test("zip without xlsx and garbage file are rejected cleanly", async () => {
    const cookie = ck.guru1 ?? "";
    const bank = await mkBank(cookie);
    const z = zipSync({ "media/a.png": PNG });
    expect(
      (
        await call(ctx, "POST", `/api/banks/${bank}/import/preview`, {
          cookie,
          form: fileForm(z, "x.zip"),
        })
      ).status,
    ).toBe(400);
    const junk = await call(ctx, "POST", `/api/banks/${bank}/import/preview`, {
      cookie,
      form: fileForm(new Uint8Array([1, 2, 3]), "x.xlsx"),
    });
    expect([200, 400]).toContain(junk.status);
  });
});
