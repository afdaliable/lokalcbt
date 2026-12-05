import { type Clock, systemClock } from "@lokalcbt/shared";
import { type ErrorHandler, Hono, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import pkg from "../../../package.json";
import type { RateLimiter } from "./auth/rate-limit";
import { type Env, authenticate, csrf } from "./auth/session";
import type { Db } from "./db/client";
import { type AnswerBatchWriter, BatchWriter } from "./lib/batch-writer";
import { requestIp } from "./lib/client-ip";
import { AppError, errorBody } from "./lib/http";
import { mediaLimit } from "./lib/media";
import { contentSecurityPolicy } from "./lib/security-headers";
import { checkStudentAgent } from "./lib/student-agent";
import { type AttemptSubmittedHook, attemptRoutes, studentRoutes } from "./modules/attempt";
import { authRoutes } from "./modules/auth";
import { bankRoutes } from "./modules/bank";
import { cardsRoutes } from "./modules/cards";
import { examRoutes } from "./modules/exam";
import { gradingRoutes } from "./modules/grading";
import { importRoutes } from "./modules/import";
import { masterRoutes } from "./modules/master";
import { mediaApiRoutes, mediaServeRoutes } from "./modules/media";
import { proctorRoutes } from "./modules/proctor";
import { SessionMonitor } from "./modules/proctor/monitor";
import { reportRoutes } from "./modules/report";
import { sessionRoutes } from "./modules/session";
import { settingsRoutes } from "./modules/settings";
import { setupRoutes } from "./modules/setup";
import { type SystemOptions, systemRoutes } from "./modules/system";
import { type AssetMap, serveStatic } from "./static";

export const VERSION: string = pkg.version;
const CSP = contentSecurityPolicy();
const MiB = 1024 * 1024;

const onError: ErrorHandler = (err, c) => {
  if (err instanceof AppError)
    return c.json(errorBody(err.code, err.message, err.details), err.status);
  console.error(err);
  return c.json(errorBody("SERVER", "Terjadi kesalahan di server."), 500);
};

const enforceStaffPasswordChange: MiddlewareHandler<Env> = async (c, next) => {
  const user = c.get("user");
  if (
    user &&
    user.role !== "student" &&
    user.mustChangePassword &&
    ![
      "/api/auth/me",
      "/api/auth/change-password",
      "/api/auth/logout",
      "/api/auth/login",
      "/api/setup/status",
      "/api/health",
    ].includes(c.req.path)
  )
    throw new AppError(403, "GANTI_PASSWORD", "Ganti password sebelum melanjutkan.");
  await next();
};

export function createApp(deps: {
  db: Db;
  assets: AssetMap;
  mediaDir: string;
  loginLimiter?: RateLimiter;
  clock?: Clock;
  batchWriter?: AnswerBatchWriter;
  trustProxy?: boolean;
  onAttemptSubmitted?: AttemptSubmittedHook;
  system?: Omit<SystemOptions, "connections">;
}) {
  const { db, assets, mediaDir } = deps;
  const clock = deps.clock ?? systemClock;
  const batchWriter = deps.batchWriter ?? new BatchWriter(db);
  const trustProxy = deps.trustProxy ?? false;
  const app = new Hono();
  const monitor = new SessionMonitor(db, clock);
  let requests = 0;
  app.use("*", async (c, next) => {
    requests++;
    try {
      await next();
      if (!c.res.headers.has("Content-Security-Policy")) c.header("Content-Security-Policy", CSP);
      c.header("X-Content-Type-Options", "nosniff");
      c.header("Referrer-Policy", "same-origin");
    } finally {
      requests--;
    }
  });

  const api = new Hono<Env>();
  api.use("*", csrf, authenticate(db), enforceStaffPasswordChange);
  api.use("*", (c, next) => {
    if (!c.req.raw.body) return next();
    c.set("socketIp", requestIp(c));
    const path = c.req.path;
    if (path === "/api/system/restore") return next();
    const maxSize =
      path === "/api/media"
        ? mediaLimit(db) + 8192
        : path === "/api/banks/import-package" ||
            /^\/api\/banks\/[^/]+\/import\/(preview|commit)$/.test(path)
          ? 64 * MiB + 8192
          : /^\/api\/users\/import\/(preview|commit)$/.test(path)
            ? 5 * MiB + 8192
            : 2 * MiB;
    return bodyLimit({
      maxSize,
      onError: (c) => c.json(errorBody("FILE_BESAR", "Ukuran kiriman melebihi batas."), 413),
    })(c, next);
  });
  api.use("*", async (c, next) => {
    if (/^\/api\/(student|attempts)(\/|$)/.test(c.req.path))
      checkStudentAgent(db, c.req.header("user-agent"));
    await next();
  });
  api.get("/health", (c) => c.json({ ok: true, version: VERSION }));
  api.route("/setup", setupRoutes(db));
  api.route("/auth", authRoutes(db, deps.loginLimiter, { trustProxy }));
  api.route("/settings", settingsRoutes(db));
  if (deps.system)
    api.route(
      "/system",
      systemRoutes(db, VERSION, {
        ...deps.system,
        connections: () => requests + monitor.activeConnections(),
      }),
    );
  // Import/cards routes must be registered before master's /users/:id routes.
  api.route("/users", importRoutes(db));
  api.route("/users", cardsRoutes(db));
  api.route("/media", mediaApiRoutes(db, mediaDir));
  api.route("/", bankRoutes(db, mediaDir));
  api.route("/exams", examRoutes(db));
  api.route("/sessions", sessionRoutes(db, clock));
  api.route("/sessions", proctorRoutes(db, clock, batchWriter, deps.onAttemptSubmitted, monitor));
  api.route("/grading", gradingRoutes(db, clock));
  api.route("/reports", reportRoutes(db));
  api.route("/student", studentRoutes(db, clock, { trustProxy }));
  api.route(
    "/attempts",
    attemptRoutes(db, clock, batchWriter, { onAttemptSubmitted: deps.onAttemptSubmitted }),
  );
  api.route("/", masterRoutes(db));
  api.all("*", (c) => c.json(errorBody("NOT_FOUND", "Alamat API tidak ditemukan."), 404));
  api.onError((err, c) => {
    if (err instanceof AppError)
      return c.json(errorBody(err.code, err.message, err.details), err.status);
    console.error(err);
    return c.json(errorBody("SERVER", "Terjadi kesalahan di server."), 500);
  });
  app.route("/api", api);
  const media = new Hono<Env>();
  media.use("*", authenticate(db), enforceStaffPasswordChange);
  media.onError(onError);
  media.route("/", mediaServeRoutes(db, mediaDir));
  app.route("/media", media);

  app.get("/favicon.ico", (c) => c.body(null, 204));
  app.get("/ujian", (c) => c.redirect("/ujian/"));
  app.get("/ujian/*", (c) =>
    serveStatic(assets, "exam", new URL(c.req.url).pathname.slice("/ujian/".length), c),
  );
  app.get("*", (c) => serveStatic(assets, "web", new URL(c.req.url).pathname, c));
  return app;
}
