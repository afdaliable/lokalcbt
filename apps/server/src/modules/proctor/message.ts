import { and, desc, eq, isNull, or } from "drizzle-orm";
import type { Db } from "../../db/client";
import { sessionMessages } from "../../db/schema";

export function latestSessionMessage(db: Db, sessionId: string, participantId: string) {
  return db
    .select({ id: sessionMessages.id, text: sessionMessages.text })
    .from(sessionMessages)
    .where(
      and(
        eq(sessionMessages.sessionId, sessionId),
        or(isNull(sessionMessages.participantId), eq(sessionMessages.participantId, participantId)),
      ),
    )
    .orderBy(desc(sessionMessages.id))
    .get();
}
