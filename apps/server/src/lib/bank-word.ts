import { parseWordQuestions } from "@lokalcbt/shared";
import { zipSync } from "fflate";
import mammoth from "mammoth";
import type { ParsedBank } from "./bank-excel";
import { AppError } from "./http";
import { readBoundedZip } from "./zip";

const entities: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  "#39": "'",
};

export async function extractWordBank(bytes: Uint8Array) {
  const files = new Map<string, Uint8Array | null>();
  const prefix = `word-${crypto.randomUUID()}-`;
  try {
    const entries = readBoundedZip(bytes, { maxEntries: 1000, maxBytes: 64 * 1024 * 1024 });
    if (!entries["word/document.xml"]) throw new Error("Missing document");
    const doc = await mammoth.convertToHtml(
      { buffer: Buffer.from(zipSync(entries, { level: 0 })) },
      {
        includeEmbeddedStyleMap: false,
        externalFileAccess: false,
        convertImage: mammoth.images.imgElement(async (image) => {
          const src = `${prefix}${files.size}`;
          files.set(src, null);
          files.set(src, await image.readAsBuffer().catch(() => null));
          return { src };
        }),
      },
    );
    const text = doc.value
      .replace(/<img\b[^>]*\bsrc="([^"]+)"[^>]*>/g, (_, src: string) => `![](media:${src})`)
      .replace(/<li\b[^>]*>/gi, "")
      .replace(/<\/\s*(?:p|li|h[1-6]|tr)\s*>|<br\s*\/?>/gi, "\n")
      .replace(/<[^>]*>/g, "")
      .replace(/&(amp|lt|gt|quot|apos|#39);/g, (match, name: string) => entities[name] ?? match);
    const result = parseWordQuestions(text);
    if (!result.questions.length)
      throw new AppError(400, "FILE_RUSAK", "Tidak ada soal bernomor dalam dokumen Word.");
    const parsed: ParsedBank = {
      questions: result.questions.map((q) => ({ ...q, sheet: "Word" })),
      stimuli: result.stimuli,
    };
    return { parsed, files };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError(400, "FILE_RUSAK", "Dokumen Word tidak bisa dibaca. Gunakan templat soal.");
  }
}
