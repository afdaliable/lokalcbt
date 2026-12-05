import type { Db } from "../db/client";
import { AppError } from "./http";
import { getSetting } from "./settings";

export function checkStudentAgent(db: Db, agent: string | undefined) {
  const allowed = getSetting(db, "allowed_user_agent_contains", "");
  if (allowed && !agent?.includes(allowed))
    throw new AppError(
      403,
      "BROWSER_SISWA",
      "Browser ini tidak diizinkan untuk ujian. Hubungi pengawas.",
    );
}
