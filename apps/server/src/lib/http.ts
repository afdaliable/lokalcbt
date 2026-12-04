import type { Context } from "hono";
import type { ZodType } from "zod";

export class AppError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const first = r.error.issues[0];
  throw new AppError(400, "VALIDASI", first?.message ?? "Data tidak valid.", r.error.issues);
}

export async function body<T>(c: Context, schema: ZodType<T>): Promise<T> {
  return parse(schema, await c.req.json().catch(() => ({})));
}

export function errorBody(code: string, message: string, details?: unknown) {
  return { error: { code, message, details } };
}
