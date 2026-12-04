import * as XLSX from "xlsx";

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
  return XLSX.write(wb, { type: "array", bookType: "xlsx" }) as Uint8Array;
}

/** Read the first sheet into rows keyed by lower-cased header. Cells are always strings. */
export function readSheet(data: ArrayBuffer): Record<string, string>[] {
  const wb = XLSX.read(data, { type: "array" });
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
