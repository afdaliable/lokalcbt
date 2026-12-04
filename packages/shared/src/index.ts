import { z } from "zod";

/** Single constant to rename the product. */
export const APP_NAME = "LokalCBT";

export const ROLES = ["admin", "teacher", "proctor", "student"] as const;
export type Role = (typeof ROLES)[number];

/** Characters without look-alikes (no 0/O/1/l/I). */
export const PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const TOKEN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Uniform random string from `alphabet` (rejection sampling, no modulo bias). */
export function randomString(length: number, alphabet: string): string {
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < length) {
    for (const b of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (b < limit && out.length < length) out += alphabet[b % alphabet.length];
    }
  }
  return out;
}

export const generatePassword = (length = 6) => randomString(length, PASSWORD_ALPHABET);

/** Usernames are case-insensitive and trimmed everywhere (import, create, login). */
export const normalizeUsername = (s: string) => s.trim().toLowerCase();

export const loginInput = z.object({
  username: z.string().min(1, "Username wajib diisi"),
  password: z.string().min(1, "Password wajib diisi"),
  deviceId: z.string().max(100).optional(),
});

export const setupInput = z.object({
  schoolName: z.string().trim().min(1, "Nama sekolah wajib diisi"),
  npsn: z.string().trim().optional(),
  level: z.enum(["SD", "SMP", "SMA", "SMK", "MA", "Kursus"]).default("SMA"),
  logoDataUrl: z.string().max(400_000).optional(),
  adminUsername: z.string().trim().min(3, "Username minimal 3 karakter"),
  adminFullName: z.string().trim().default("Administrator"),
  adminPassword: z.string().min(8, "Password minimal 8 karakter"),
  timezone: z.enum(["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"]).default("Asia/Jakarta"),
});

export const userInput = z.object({
  role: z.enum(ROLES),
  username: z.string().trim().min(1, "Username wajib diisi"),
  fullName: z.string().trim().min(1, "Nama wajib diisi"),
  password: z.string().min(6, "Password minimal 6 karakter").optional(),
  nisn: z.string().trim().nullish(),
  nis: z.string().trim().nullish(),
  nip: z.string().trim().nullish(),
  gender: z.enum(["L", "P"]).nullish(),
  classId: z.string().nullish(),
  active: z.boolean().default(true),
});

export const classInput = z.object({
  name: z.string().trim().min(1, "Nama kelas wajib diisi"),
  gradeLevel: z.number().int().nullish(),
  major: z.string().trim().nullish(),
  homeroomTeacherId: z.string().nullish(),
});
export const roomInput = z.object({
  name: z.string().trim().min(1, "Nama ruang wajib diisi"),
  capacity: z.number().int().min(0).default(0),
});
export const subjectInput = z.object({
  code: z.string().trim().min(1, "Kode wajib diisi"),
  name: z.string().trim().min(1, "Nama mapel wajib diisi"),
});

/** Guess grade level from a class name like "X-1" / "XI IPA 2" / "7A". */
export function guessGradeLevel(name: string): number | null {
  const roman: Record<string, number> = {
    XII: 12,
    XI: 11,
    X: 10,
    IX: 9,
    VIII: 8,
    VII: 7,
    VI: 6,
    V: 5,
    IV: 4,
    III: 3,
    II: 2,
    I: 1,
  };
  const m = name
    .trim()
    .toUpperCase()
    .match(/^(XII|XI|X|IX|VIII|VII|VI|V|IV|III|II|I)(?![A-Z])/);
  if (m?.[1]) return roman[m[1]] ?? null;
  const d = name.trim().match(/^(\d{1,2})/);
  return d?.[1] ? Number(d[1]) : null;
}

export * from "./markdown";
export * from "./questions";
export * from "./scoring";
