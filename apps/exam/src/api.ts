import { apiErrorMessage, currentLanguage } from "@lokalcbt/shared";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(apiErrorMessage(currentLanguage(), code, message));
  }
}

export async function apiFetch<T>(
  path: string,
  opts: { method?: string; json?: unknown; keepalive?: boolean; signal?: AbortSignal } = {},
): Promise<T> {
  const headers: Record<string, string> = { "X-Requested-With": "fetch" };
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  }
  const res = await fetch(path, {
    method: opts.method ?? (opts.json !== undefined ? "POST" : "GET"),
    headers,
    body,
    credentials: "same-origin",
    keepalive: opts.keepalive,
    signal: opts.signal,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-json */
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(
      res.status,
      err?.code ?? "HTTP_ERROR",
      err?.message ?? `Permintaan gagal (${res.status}).`,
    );
  }
  return data as T;
}

export async function apiFetchWithStatus<T>(
  path: string,
  opts: { method?: string; json?: unknown; keepalive?: boolean } = {},
): Promise<{ status: number; data: T }> {
  const headers: Record<string, string> = { "X-Requested-With": "fetch" };
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  }
  const res = await fetch(path, {
    method: opts.method ?? (opts.json !== undefined ? "POST" : "GET"),
    headers,
    body,
    credentials: "same-origin",
    keepalive: opts.keepalive,
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* non-json */
  }
  if (res.status >= 400) {
    const err = (data as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(
      res.status,
      err?.code ?? "HTTP_ERROR",
      err?.message ?? `Permintaan gagal (${res.status}).`,
    );
  }
  return { status: res.status, data: data as T };
}
