import { unzipSync } from "fflate";
import { AppError } from "./http";

export function readBoundedZip(
  bytes: Uint8Array,
  {
    maxEntries,
    maxBytes,
    allowed,
  }: {
    maxEntries: number;
    maxBytes: number;
    allowed?: (name: string) => boolean;
  },
): Record<string, Uint8Array> {
  let total = 0;
  const sizes = new Map<string, number>();
  const entries = unzipSync(bytes, {
    filter: ({ name, size, originalSize, compression }) => {
      const path = name.endsWith("/") ? name.slice(0, -1) : name;
      if (
        /[\\:]/.test(path) ||
        Array.from(path).some((character) => character.charCodeAt(0) < 32) ||
        path
          .split("/")
          .some((part) => !part || part === "." || part === ".." || part === "__proto__") ||
        sizes.has(name) ||
        (compression === 0 && size !== originalSize) ||
        (allowed && !allowed(name))
      )
        throw new AppError(400, "FILE_RUSAK", "Isi ZIP tidak valid.");
      total += originalSize;
      sizes.set(name, originalSize);
      if (sizes.size > maxEntries || total > maxBytes)
        throw new AppError(413, "FILE_BESAR", "Isi ZIP melebihi batas ukuran atau jumlah berkas.");
      return true;
    },
  });
  for (const [name, data] of Object.entries(entries))
    if (data.length !== sizes.get(name))
      throw new AppError(400, "FILE_RUSAK", "Ukuran isi ZIP tidak valid.");
  return entries;
}
