import { validateQuestion } from "@lokalcbt/shared";
import { strFromU8, strToU8, zipSync } from "fflate";
import { z } from "zod";
import { AppError } from "./http";
import { sniffMime } from "./media";
import { readBoundedZip } from "./zip";

const shaPattern = /^[a-f0-9]{64}$/;
const sha = z.string().regex(shaPattern);
const subject = z.object({ code: z.string().min(1), name: z.string().min(1) }).nullable();
const meta = z.object({
  name: z.string().trim().min(1),
  subject,
  gradeLevel: z.number().int().nullable(),
  description: z.string().nullable(),
});
const common = z.object({
  id: sha,
  stimulusId: sha.nullable(),
  stemMd: z.string(),
  explanationMd: z.string().nullable(),
  defaultPoints: z.number().positive(),
  scoring: z.object({ mode: z.enum(["all_or_nothing", "proportional"]).optional() }).nullable(),
  difficultyLabel: z.string().nullable(),
  tags: z.array(z.string().min(1)),
});
const option = z.object({ id: z.string(), text_md: z.string(), media_id: sha.optional() });
const question = z.discriminatedUnion("type", [
  common.extend({
    type: z.literal("mcq"),
    options: z.array(option),
    answerKey: z.object({ correct: z.string() }),
  }),
  common.extend({
    type: z.literal("mcq_multi"),
    options: z.array(option),
    answerKey: z.object({ correct: z.array(z.string()) }),
  }),
  common.extend({
    type: z.literal("true_false"),
    options: z.array(z.object({ id: z.string(), statement_md: z.string() })),
    answerKey: z.object({ answers: z.record(z.string(), z.boolean()) }),
  }),
  common.extend({
    type: z.literal("matching"),
    options: z.object({ left: z.array(option), right: z.array(option) }),
    answerKey: z.object({ pairs: z.record(z.string(), z.string()) }),
  }),
  common.extend({
    type: z.literal("short_answer"),
    options: z.null(),
    answerKey: z.object({
      accepted: z.array(z.string()),
      numeric_tolerance: z.number().nonnegative().nullish(),
    }),
  }),
  common.extend({
    type: z.literal("essay"),
    options: z.null(),
    answerKey: z.object({ max_points: z.number().positive(), rubric_md: z.string().nullish() }),
  }),
]);
const bank = meta.extend({
  stimuli: z.array(z.object({ id: sha, title: z.string().min(1), contentMd: z.string().min(1) })),
  questions: z.array(question),
});
const manifest = z.object({
  version: z.literal(1),
  name: meta.shape.name,
  subject,
  questionCount: z.number().int().nonnegative(),
  hash: sha,
});

const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
const MAX_ENTRIES = 1000;
export const hashBytes = (value: Uint8Array | string) =>
  new Bun.CryptoHasher("sha256").update(value).digest("hex");
const canonical = (value: unknown) =>
  JSON.stringify(value, (_, item: unknown) =>
    item !== null && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : item,
  );

export function stableIds<T extends object>(rows: T[]) {
  const counts = new Map<string, number>();
  return rows.map((row) => {
    const content = hashBytes(canonical(row));
    const count = (counts.get(content) ?? 0) + 1;
    counts.set(content, count);
    return { ...row, id: hashBytes(`${content}:${count}`) };
  });
}

type Bank = z.infer<typeof bank>;
type MediaFields = Pick<
  Bank["questions"][number],
  "stemMd" | "explanationMd" | "options" | "answerKey"
>;

export function mapMediaText(value: string, map: (key: string) => string) {
  return value.replace(/\(media:([A-Za-z0-9_-]{1,64})\)/g, (_, id: string) => `(media:${map(id)})`);
}

export function mapQuestionMedia(q: MediaFields, map: (key: string) => string) {
  const markdown = (value: string) => mapMediaText(value, map);
  const remap = (opt: z.infer<typeof option> | { id: string; statement_md: string }) => {
    if ("statement_md" in opt) return { ...opt, statement_md: markdown(opt.statement_md) };
    return {
      ...opt,
      text_md: markdown(opt.text_md),
      ...(opt.media_id ? { media_id: map(opt.media_id) } : {}),
    };
  };
  return {
    stemMd: markdown(q.stemMd),
    explanationMd: q.explanationMd === null ? null : markdown(q.explanationMd),
    options: Array.isArray(q.options)
      ? q.options.map(remap)
      : q.options && { left: q.options.left.map(remap), right: q.options.right.map(remap) },
    answerKey:
      "rubric_md" in q.answerKey && q.answerKey.rubric_md != null
        ? { ...q.answerKey, rubric_md: markdown(q.answerKey.rubric_md) }
        : q.answerKey,
  };
}

type PackageContent = z.input<typeof meta> & {
  questions: unknown[];
  stimuli: Bank["stimuli"];
};

export function writeBankPackage(input: PackageContent, files: Map<string, Uint8Array>) {
  const data = bank.parse(input);
  const json = strToU8(canonical(data));
  const info = manifest.parse({
    version: 1,
    name: data.name,
    subject: data.subject,
    questionCount: data.questions.length,
    hash: hashBytes(json),
  });
  const header = strToU8(canonical(info));
  let size = json.length + header.length;
  for (const bytes of files.values()) size += bytes.length;
  if (files.size + 2 > MAX_ENTRIES || size > MAX_PACKAGE_BYTES)
    throw new AppError(
      413,
      "FILE_BESAR",
      "Paket bank soal melebihi batas ukuran atau jumlah berkas.",
    );
  return zipSync(
    {
      "manifest.json": header,
      "bank.json": json,
      ...Object.fromEntries([...files].map(([hash, bytes]) => [`media/${hash}`, bytes])),
    },
    { level: 1 },
  );
}

export function readBankPackage(bytes: Uint8Array, maxMedia: number) {
  const invalid = (message: string) => new AppError(400, "PAKET_RUSAK", message);
  try {
    const entries = readBoundedZip(bytes, {
      maxEntries: MAX_ENTRIES,
      maxBytes: MAX_PACKAGE_BYTES,
      allowed: (name) =>
        name === "manifest.json" || name === "bank.json" || /^media\/[a-f0-9]{64}$/.test(name),
    });
    const header = entries["manifest.json"];
    const json = entries["bank.json"];
    if (!header || !json) throw invalid("Manifest atau isi bank soal tidak ditemukan.");
    const raw = JSON.parse(strFromU8(header));
    if (Number.isInteger(raw?.version) && raw.version !== 1)
      throw new AppError(400, "PAKET_VERSI", "Versi paket bank soal ini belum didukung.");
    const info = manifest.parse(raw);
    if (hashBytes(json) !== info.hash) throw invalid("Checksum isi bank soal tidak cocok.");
    const data = bank.parse(JSON.parse(strFromU8(json)));
    if (
      data.questions.length !== info.questionCount ||
      data.name !== info.name ||
      canonical(data.subject) !== canonical(info.subject)
    )
      throw invalid("Manifest tidak cocok dengan isi bank soal.");

    const media = new Map<string, Uint8Array>();
    const addMedia = (key: string) => {
      if (media.has(key)) return key;
      const file = entries[`media/${key}`];
      if (!shaPattern.test(key) || !file || hashBytes(file) !== key || !sniffMime(file))
        throw invalid("Media paket hilang, rusak, atau tidak didukung.");
      if (file.length > maxMedia)
        throw new AppError(413, "MEDIA_BESAR", "Media paket melebihi batas ukuran.");
      media.set(key, file);
      return key;
    };
    const stimulusIds = new Set(data.stimuli.map((item) => item.id));
    const questionIds = new Set(data.questions.map((q) => q.id));
    if (stimulusIds.size !== data.stimuli.length || questionIds.size !== data.questions.length)
      throw invalid("ID soal atau stimulus dobel.");
    for (const item of data.stimuli) mapMediaText(item.contentMd, addMedia);
    for (const q of data.questions) {
      if ((q.stimulusId && !stimulusIds.has(q.stimulusId)) || validateQuestion(q).length)
        throw invalid("Soal atau tautan stimulus dalam paket tidak valid.");
      mapQuestionMedia(q, addMedia);
    }
    if (Object.keys(entries).length !== media.size + 2)
      throw invalid("Paket memuat media tak terpakai.");
    return { data, hash: hashBytes(canonical(data)), media };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw invalid("Paket bank soal tidak dapat dibaca.");
  }
}
