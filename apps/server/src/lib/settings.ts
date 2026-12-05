import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { settings } from "../db/schema";

export function getSetting<T>(db: Pick<Db, "select">, key: string, fallback: T): T {
  const r = db.select().from(settings).where(eq(settings.key, key)).get();
  return r ? (JSON.parse(r.valueJson) as T) : fallback;
}

export function setSetting(db: Db, key: string, value: unknown) {
  const valueJson = JSON.stringify(value);
  db.insert(settings)
    .values({ key, valueJson })
    .onConflictDoUpdate({ target: settings.key, set: { valueJson, updatedAt: Date.now() } })
    .run();
}

export const SCHOOL_KEYS = ["schoolName", "npsn", "level", "logoDataUrl", "timezone"] as const;
