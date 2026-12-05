import { type Clock, systemClock } from "@lokalcbt/shared";
import { type ErrorHandler, Hono } from "hono";
import pkg from "../../../package.json";
import type { RateLimiter } from "./auth/rate-limit";
import { type Env, authenticate, csrf } from "./auth/session";
import type { Db } from "./db/client";
import { type AnswerBatchWriter, BatchWriter } from "./lib/batch-writer";
import { AppError, errorBody } from "./lib/http";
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
import { reportRoutes } from "./modules/report";
import { sessionRoutes } from "./modules/session";
import { settingsRoutes } from "./modules/settings";
import { setupRoutes } from "./modules/setup";
import { type AssetMap, serveStatic } from "./static";

export const VERSION: string = pkg.version;

const onError: ErrorHandler = (err, c) => {
  if (err instanceof AppError)
    return c.json(errorBody(err.code, err.message, err.details), err.status);
  console.error(err);
  return c.json(errorBody("SERVER", "Terjadi kesalahan di server."), 500);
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
}) {
  const { db, assets, mediaDir } = deps;
  const clock = deps.clock ?? systemClock;
  const batchWriter = deps.batchWriter ?? new BatchWriter(db);
  const trustProxy = deps.trustProxy ?? false;
  const app = new Hono();

  const api = new Hono<Env>();
  api.use("*", csrf, authenticate(db));
  api.get("/health", (c) => c.json({ ok: true, version: VERSION }));
  api.route("/setup", setupRoutes(db));
  api.route("/auth", authRoutes(db, deps.loginLimiter, { trustProxy }));
  api.route("/settings", settingsRoutes(db));
  // Import/cards routes must be registered before master's /users/:id routes.
  api.route("/users", importRoutes(db));
  api.route("/users", cardsRoutes(db));
  api.route("/media", mediaApiRoutes(db, mediaDir));
  api.route("/", bankRoutes(db, mediaDir));
  api.route("/exams", examRoutes(db));
  api.route("/sessions", sessionRoutes(db, clock));
  api.route("/sessions", proctorRoutes(db, clock, batchWriter, deps.onAttemptSubmitted));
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
  media.use("*", authenticate(db));
  media.onError(onError);
  media.route("/", mediaServeRoutes(db, mediaDir));
  app.route("/media", media);

  app.use("*", async (c, next) => {
    await next();
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "same-origin");
  });
  app.get("/ujian", (c) => c.redirect("/ujian/"));
  app.get("/ujian/*", (c) =>
    serveStatic(assets, "exam", new URL(c.req.url).pathname.slice("/ujian/".length), c),
  );
  app.get("*", (c) => serveStatic(assets, "web", new URL(c.req.url).pathname, c));
  return app;
}
