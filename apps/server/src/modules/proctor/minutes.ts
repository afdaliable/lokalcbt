import type { Clock } from "@lokalcbt/shared";
import { asc, eq } from "drizzle-orm";
import { ulid } from "ulid";
import { z } from "zod";
import type { Db } from "../../db/client";
import { attempts, classes, sessionMinutes, sessionParticipants, users } from "../../db/schema";
import { getSetting } from "../../lib/settings";

export const minutesInput = z.object({
  supervisorName: z.string().trim().min(1).max(200),
  notes: z.string().trim().max(10_000),
});

export const minutesCss =
  "@page{size:A4;margin:16mm}body{font:14px system-ui,sans-serif;max-width:180mm;margin:1rem auto;padding:0 1rem}header{display:flex;align-items:center;gap:1rem;border-bottom:2px solid}header img{width:56px;height:56px;object-fit:contain}table{width:100%;border-collapse:collapse}th,td{padding:.45rem;text-align:left;border:1px solid #555}tr,footer{break-inside:avoid}.notes{white-space:pre-wrap;overflow-wrap:anywhere}footer{margin:2rem 0 1rem auto;width:50%;text-align:center}footer p{padding-top:3rem;border-bottom:1px solid}@media print{body{padding:0;margin:0}.screen{display:none}}";

export function minutesData(db: Db, id: string, fullName: string) {
  const saved = db.select().from(sessionMinutes).where(eq(sessionMinutes.sessionId, id)).get();
  const roster = db
    .select({
      fullName: users.fullName,
      className: classes.name,
      attemptId: attempts.id,
    })
    .from(sessionParticipants)
    .innerJoin(users, eq(users.id, sessionParticipants.userId))
    .leftJoin(classes, eq(classes.id, users.classId))
    .leftJoin(attempts, eq(attempts.participantId, sessionParticipants.id))
    .where(eq(sessionParticipants.sessionId, id))
    .orderBy(asc(users.fullName), asc(users.username))
    .all();
  const present = roster.filter((row) => row.attemptId !== null).length;
  return {
    supervisorName: saved?.supervisorName ?? fullName,
    notes: saved?.notes ?? "",
    present,
    absent: roster.length - present,
    roster,
  };
}

export function saveMinutes(
  db: Pick<Db, "insert">,
  sessionId: string,
  actorId: string,
  clock: Clock,
  input: z.infer<typeof minutesInput>,
) {
  const now = clock.now();
  const entry = { ...input, updatedAt: now, updatedBy: actorId };
  db.insert(sessionMinutes)
    .values({ id: ulid(), sessionId, createdAt: now, ...entry })
    .onConflictDoUpdate({ target: sessionMinutes.sessionId, set: entry })
    .run();
}

const escapeHtml = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );

export function printMinutes(
  db: Db,
  sessionName: string,
  roomName: string | null,
  data: ReturnType<typeof minutesData>,
) {
  const school = escapeHtml(getSetting(db, "schoolName", "Sekolah"));
  const logo = getSetting<string | null>(db, "logoDataUrl", null);
  const logoImg = logo?.startsWith("data:image/") ? `<img src="${escapeHtml(logo)}" alt="">` : "";
  const rows = data.roster
    .map(
      ({ fullName, className, attemptId }) =>
        `<tr><td>${escapeHtml(fullName)}</td><td>${escapeHtml(className ?? "—")}</td><td>${attemptId ? "Hadir" : "Tidak hadir"}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Berita Acara Ujian</title>
<style>${minutesCss}</style></head>
<body><header>${logoImg}<div><strong>${school}</strong><h1>Berita Acara Ujian</h1></div></header>
<p class="screen">Gunakan menu Cetak pada browser untuk mencetak atau menyimpan PDF.</p>
<h2>${escapeHtml(sessionName)}</h2><p>Ruang: ${escapeHtml(roomName ?? "—")}</p>
<p>Hadir: ${data.present} · Tidak hadir: ${data.absent}</p>
<table><thead><tr><th>Nama peserta</th><th>Kelas</th><th>Kehadiran</th></tr></thead><tbody>${rows}</tbody></table>
<h2>Catatan kejadian</h2><p class="notes">${escapeHtml(data.notes || "—")}</p>
<footer>Tanda tangan pengawas<p>${escapeHtml(data.supervisorName)}</p></footer></body></html>`;
}
