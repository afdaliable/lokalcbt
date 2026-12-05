import { zipSync } from "fflate";
import * as XLSX from "xlsx";
import { AppError } from "./http";
import { readBoundedZip } from "./zip";

function readXlsx(input: ArrayBuffer | Uint8Array) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4)
    throw new AppError(400, "FILE_RUSAK", "File bukan lembar kerja XLSX.");
  const entries = readBoundedZip(bytes, { maxEntries: 512, maxBytes: 64 * 1024 * 1024 });
  if (!Object.hasOwn(entries, "[Content_Types].xml"))
    throw new AppError(400, "FILE_RUSAK", "File bukan lembar kerja XLSX.");
  return XLSX.read(zipSync(entries, { level: 0 }), { type: "array" });
}

export const STUDENT_HEADERS = [
  "NISN",
  "NIS",
  "Nama",
  "L/P",
  "Kelas",
  "Username",
  "Password",
] as const;

export function studentTemplate(): Uint8Array {
  const ws = XLSX.utils.aoa_to_sheet([
    [...STUDENT_HEADERS],
    ["0012345678", "1001", "Contoh Siswa", "L", "X-1", "", ""],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Siswa");
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

/** Read the first sheet into rows keyed by lower-cased header. Cells are always strings. */
export function readSheet(data: ArrayBuffer): Record<string, string>[] {
  const wb = readXlsx(data);
  const name = wb.SheetNames[0];
  const ws = name ? wb.Sheets[name] : undefined;
  if (!ws) return [];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "" });
  const header = (rows[0] ?? []).map((h) => String(h).trim().toLowerCase());
  return rows.slice(1).map((r) => {
    const o: Record<string, string> = {};
    header.forEach((h, i) => {
      o[h] = String(r[i] ?? "").trim();
    });
    return o;
  });
}

/** All sheets of a workbook as rows keyed by lower-cased header (cells as trimmed strings). */
export function readWorkbook(
  data: ArrayBuffer | Uint8Array,
): Record<string, Record<string, string>[]> {
  const wb = readXlsx(data);
  const out: Record<string, Record<string, string>[]> = {};
  for (const name of wb.SheetNames) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "" });
    const header = (rows[0] ?? []).map((h) => String(h).trim().toLowerCase());
    out[name] = rows.slice(1).map((r) => {
      const o: Record<string, string> = {};
      header.forEach((h, i) => {
        o[h] = String(r[i] ?? "").trim();
      });
      return o;
    });
  }
  return out;
}

export function writeWorkbook(sheets: Record<string, (string | number)[][]>): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const [name, aoa] of Object.entries(sheets))
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(aoa), name);
  return new Uint8Array(XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}
