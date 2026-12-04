import { ulid } from "ulid";
import type { Db } from "../db/client";
import { auditLog } from "../db/schema";

export function audit(
  db: Pick<Db, "insert">,
  actorId: string | null,
  action: string,
  entity: string,
  entityId?: string | null,
  payload?: unknown,
) {
  db.insert(auditLog)
    .values({
      id: ulid(),
      actorId,
      action,
      entity,
      entityId: entityId ?? null,
      payloadJson: payload === undefined ? null : JSON.stringify(payload),
      at: Date.now(),
    })
    .run();
}
