import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { eq, or } from "drizzle-orm";
import { ulid } from "ulid";
import type { Db } from "../db/client";
import { media } from "../db/schema";
import { AppError } from "./http";
import { getSetting } from "./settings";

export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
export const mediaLimit = (db: Pick<Db, "select">) =>
  getSetting(db, "maxMediaBytes", MAX_MEDIA_BYTES);

const startsWith = (b: Uint8Array, sig: number[], off = 0) => sig.every((v, i) => b[off + i] === v);
const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.slice(from, to));

/** Detect the real type from magic bytes; the declared type/extension is never trusted. */
export function sniffMime(b: Uint8Array): { mime: string; ext: string } | null {
  if (startsWith(b, [0x89, 0x50, 0x4e, 0x47])) return { mime: "image/png", ext: "png" };
  if (startsWith(b, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg" };
  if (ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP")
    return { mime: "image/webp", ext: "webp" };
  if (ascii(b, 0, 4) === "GIF8") return { mime: "image/gif", ext: "gif" };
  if (ascii(b, 0, 3) === "ID3" || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0))
    return { mime: "audio/mpeg", ext: "mp3" };
  if (ascii(b, 0, 4) === "OggS") return { mime: "audio/ogg", ext: "ogg" };
  if (ascii(b, 4, 8) === "ftyp") return { mime: "audio/mp4", ext: "m4a" };
  const head = new TextDecoder().decode(b.slice(0, 512)).toLowerCase();
  if (head.includes("<svg")) return { mime: "image/svg+xml", ext: "svg" };
  return null;
}

/** Remove active content from SVG. Served additionally with a sandboxing CSP. */
export function sanitizeSvg(svg: string): string {
  return svg
    .replace(
      /<\s*(script|foreignObject|iframe|object|embed|audio|video|use)\b[\s\S]*?<\s*\/\s*\1\s*>/gi,
      "",
    )
    .replace(/<\s*(script|foreignObject|iframe|object|embed|use)\b[^>]*\/?>/gi, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /(href|xlink:href)\s*=\s*("\s*(javascript|data):[^"]*"|'\s*(javascript|data):[^']*')/gi,
      "",
    )
    .replace(/<!ENTITY[\s\S]*?>/gi, "");
}

const sha256 = (b: Uint8Array) => new Bun.CryptoHasher("sha256").update(b).digest("hex");

/** Validate, dedupe by sha256 and write to disk. Sync so imports can run in a DB transaction. */
export function storeMedia(
  db: Pick<Db, "select" | "insert">,
  mediaDir: string,
  input: Uint8Array,
  originalName: string,
  maxBytes = mediaLimit(db),
) {
  if (input.byteLength > maxBytes)
    throw new AppError(
      413,
      "MEDIA_BESAR",
      `File "${originalName}" lebih dari ${Math.round(maxBytes / 1048576)} MB.`,
    );
  const kind = sniffMime(input);
  if (!kind)
    throw new AppError(
      400,
      "MEDIA_TIPE",
      `File "${originalName}" bukan gambar (png/jpg/webp/gif/svg) atau audio (mp3/ogg/m4a).`,
    );
  const bytes =
    kind.mime === "image/svg+xml"
      ? new TextEncoder().encode(sanitizeSvg(new TextDecoder().decode(input)))
      : input;
  const sha = sha256(bytes);
  const existing = db.select().from(media).where(eq(media.sha256, sha)).get();
  if (existing) return { id: existing.id, sha, mime: existing.mime, ext: kind.ext };
  mkdirSync(mediaDir, { recursive: true });
  const path = join(mediaDir, sha);
  if (!existsSync(path)) writeFileSync(path, bytes);
  const id = ulid();
  db.insert(media)
    .values({ id, sha256: sha, mime: kind.mime, size: bytes.byteLength, originalName })
    .run();
  return { id, sha, mime: kind.mime, ext: kind.ext };
}

export function findMedia(db: Db, key: string) {
  return db
    .select()
    .from(media)
    .where(or(eq(media.sha256, key), eq(media.id, key)))
    .get();
}
