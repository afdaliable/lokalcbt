import type { Role } from "@lokalcbt/shared";

// Students get a lighter argon2id cost: 300 imports must hash in seconds on a mini PC, and 500
// concurrent logins must fit the RAM budget. Initial passwords are random and printed on cards anyway.
const STAFF = { algorithm: "argon2id", memoryCost: 19456, timeCost: 2 } as const;
const STUDENT = { algorithm: "argon2id", memoryCost: 4096, timeCost: 1 } as const;

export const hashPassword = (role: Role, pw: string) =>
  Bun.password.hash(pw, role === "student" ? STUDENT : STAFF);
export const verifyPassword = (pw: string, hash: string) => Bun.password.verify(pw, hash);
