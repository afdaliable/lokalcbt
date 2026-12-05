import { apiErrorMessage, currentLanguage } from "@lokalcbt/shared";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(apiErrorMessage(currentLanguage(), code, message));
  }
}

export async function api<T = unknown>(
  path: string,
  init: { method?: string; json?: unknown; form?: FormData } = {},
): Promise<T> {
  const headers: Record<string, string> = { "X-Requested-With": "lokalcbt" };
  let body: BodyInit | undefined;
  if (init.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.json);
  }
  if (init.form) body = init.form;
  const res = await fetch(`/api${path}`, {
    method: init.method ?? (body ? "POST" : "GET"),
    headers,
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok)
    throw new ApiError(
      res.status,
      data?.error?.code ?? "ERR",
      data?.error?.message ?? "Terjadi kesalahan.",
    );
  return data as T;
}

export type Me = {
  id: string;
  role: "admin" | "teacher" | "proctor" | "student";
  fullName: string;
  username: string;
  requiresPasswordChange: boolean;
};
export type Named = { id: string; name: string };
