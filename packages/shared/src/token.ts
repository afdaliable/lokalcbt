import { randomString } from "./credentials";

export const TOKEN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TOKEN_LENGTH = 6;
const TOKEN_LETTERS = TOKEN_ALPHABET.replace(/[0-9]/g, "");

export function generateToken(): string {
  return randomString(TOKEN_LENGTH, TOKEN_LETTERS);
}

function equalToken(a: string, b: string): boolean {
  const normalized = b.trim().toUpperCase();
  let mismatch = a.length ^ normalized.length;
  for (let i = 0; i < TOKEN_LENGTH; i++) mismatch |= a.charCodeAt(i) ^ normalized.charCodeAt(i);
  return mismatch === 0;
}

export function isTokenValid(
  {
    token,
    previousToken,
    rotatedAt,
    now,
    graceMs = 120_000,
  }: {
    token: string;
    previousToken?: string | null;
    rotatedAt: number;
    now: number;
    graceMs?: number;
  },
  input: string,
): boolean {
  const trimmed = input.trim();
  if (!/^[a-zA-Z0-9]{6}$/.test(trimmed)) return false;
  const normalized = trimmed.toUpperCase();
  const currentMatch = equalToken(normalized, token);
  const previousMatch = equalToken(normalized, previousToken ?? "");
  return currentMatch || (previousMatch && now - rotatedAt <= graceMs);
}
