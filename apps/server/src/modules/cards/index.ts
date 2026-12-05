import { and, asc, eq, isNull } from "drizzle-orm";
import { Hono } from "hono";
import qrcode from "qrcode-generator";
import { type Env, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import { classes, users } from "../../db/schema";
import { printSecurityPolicy } from "../../lib/security-headers";
import { getSetting } from "../../lib/settings";

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );

export function qrSvg(text: string, margin = 0): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 3, margin, scalable: true });
}

export function cardsRoutes(db: Db) {
  const r = new Hono<Env>();
  r.get("/cards", requireRole("admin"), (c) => {
    const classId = c.req.query("classId");
    const conds = [eq(users.role, "student"), isNull(users.deletedAt)];
    if (classId) conds.push(eq(users.classId, classId));
    const rows = db
      .select({
        name: users.fullName,
        username: users.username,
        password: users.plainInitialPassword,
        className: classes.name,
      })
      .from(users)
      .leftJoin(classes, eq(classes.id, users.classId))
      .where(and(...conds))
      .orderBy(asc(classes.name), asc(users.fullName))
      .all();
    const school = getSetting(db, "schoolName", "Sekolah");
    const logo = getSetting<string | null>(db, "logoDataUrl", null);
    const url = `${new URL(c.req.url).origin}/ujian/`;
    const qr = qrSvg(url);
    const logoImg = logo?.startsWith("data:image/")
      ? `<img class="logo" src="${esc(logo)}" alt="">`
      : "";
    const cards = rows
      .map(
        (s) => `<div class="card">
  <div class="head">${logoImg}<b>${esc(school)}</b></div>
  <div class="body"><dl>
    <dt>Nama</dt><dd>${esc(s.name)}</dd>
    <dt>Kelas</dt><dd>${esc(s.className ?? "-")}</dd>
    <dt>Username</dt><dd class="mono">${esc(s.username)}</dd>
    <dt>Password</dt><dd class="mono">${s.password ? esc(s.password) : "(sudah diganti)"}</dd>
  </dl><div class="qr">${qr}<small>${esc(url)}</small></div></div>
</div>`,
      )
      .join("");
    const css = `
@page{size:A4;margin:8mm}*{box-sizing:border-box}body{margin:0;font:12px system-ui,sans-serif}
.sheet{display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:66mm;gap:4mm}
.card{border:1px solid #333;border-radius:4px;padding:3mm;break-inside:avoid;overflow:hidden}
.head{display:flex;align-items:center;gap:2mm;border-bottom:1px solid #999;padding-bottom:2mm;margin-bottom:2mm}
.logo{height:9mm}.body{display:flex;justify-content:space-between;gap:3mm}
dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:1mm 3mm;align-content:start}dt{color:#555}dd{margin:0;font-weight:600}
.mono{font-family:ui-monospace,monospace;font-size:13px}.qr{width:24mm;text-align:center}.qr svg{width:24mm;height:24mm}.qr small{font-size:6px;word-break:break-all}
.empty{padding:2rem;font-size:14px}
`;
    c.header("Cache-Control", "no-store");
    c.header("Content-Security-Policy", printSecurityPolicy(css));
    return c.html(
      `<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Kartu Peserta</title><link rel="icon" href="data:,"><style>${css}</style></head><body>${rows.length ? `<div class="sheet">${cards}</div>` : '<p class="empty">Belum ada siswa untuk dicetak.</p>'}</body></html>`,
    );
  });
  return r;
}
