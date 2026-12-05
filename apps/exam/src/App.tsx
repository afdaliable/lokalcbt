import {
  APP_NAME,
  type LanguagePreference,
  applySchoolLanguage,
  languagePreference,
  setLanguagePreference,
  t,
} from "@lokalcbt/shared";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiFetch } from "./api";
import { Md } from "./components/Md";
import { QuestionView } from "./components/QuestionView";
import { Results } from "./components/Results";
import {
  getActiveAttemptId,
  getOrCreateDeviceId,
  loadLocalAttempt,
  saveAnswerLocal,
  saveClockSamples,
  savePackageAndMerge,
} from "./offline/db";
import { type AnswerRecord, isQuestionAnswered } from "./offline/outbox";
import { SyncEngine } from "./offline/sync";
import {
  type TimerState,
  computeRemainingMs,
  estimateServerNow,
  formatRemaining,
  recordClockSample,
  rehydrateClockSamples,
} from "./offline/timer";
import type {
  AttemptRuntimeStatus,
  ConnectionStatus,
  ExamPackage,
  StudentSessionItem,
  StudentUser,
} from "./types";

type Screen =
  | { name: "boot" }
  | { name: "login" }
  | { name: "change_password" }
  | { name: "dashboard" }
  | { name: "results" }
  | { name: "confirm"; session: StudentSessionItem }
  | { name: "downloading"; attemptId: string }
  | { name: "exam"; pkg: ExamPackage }
  | { name: "finished"; queued: boolean; attemptId?: string };

const FONT_SIZES = ["text-sm", "text-base", "text-lg", "text-xl"] as const;
const MEDIA_CACHE = "lcbt-media-v1";

export function App() {
  const [screen, setScreen] = useState<Screen>({ name: "boot" });
  const [preference, setPreference] = useState(languagePreference);
  const [user, setUser] = useState<StudentUser | null>(null);
  const [deviceId, setDeviceId] = useState<string>("");
  const [studentMeta, setStudentMeta] = useState<{
    fullName: string;
    username: string;
    className: string | null;
  } | null>(null);
  const [sessions, setSessions] = useState<StudentSessionItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Active exam state
  const [answersMap, setAnswersMap] = useState<Record<string, AnswerRecord>>({});
  const [deadlineAt, setDeadlineAt] = useState<number>(0);
  const [timerState, setTimerState] = useState<TimerState>({ samples: [] });
  const [remainingMs, setRemainingMs] = useState<number>(0);
  const [connStatus, setConnStatus] = useState<ConnectionStatus>("synced");
  const [pendingCount, setPendingCount] = useState<number>(0);
  const [runtimeStatus, setRuntimeStatus] = useState<AttemptRuntimeStatus>("in_progress");
  const [proctorMessage, setProctorMessage] = useState("");
  const [currentIdx, setCurrentIdx] = useState<number>(0);
  const [fontIdx, setFontIdx] = useState<number>(1);
  const [showGrid, setShowGrid] = useState<boolean>(false);
  const [showStimulus, setShowStimulus] = useState<boolean>(false);
  const [showSummary, setShowSummary] = useState<boolean>(false);
  const [fullscreenWarn, setFullscreenWarn] = useState<boolean>(false);
  const [downloadProgress, setDownloadProgress] = useState<{ done: number; total: number }>({
    done: 0,
    total: 1,
  });
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>("");
  const lastAnnouncedMinuteRef = useRef<number | null>(null);
  const autoSubmittedRef = useRef<boolean>(false);
  const syncRef = useRef<SyncEngine | null>(null);

  const loadDashboard = useCallback(async () => {
    setError(null);
    const data = await apiFetch<{
      student: { fullName: string; username: string; className: string | null };
      sessions: StudentSessionItem[];
    }>("/api/student/sessions");
    setStudentMeta(data.student);
    setSessions(data.sessions);
    setScreen({ name: "dashboard" });
  }, []);

  const enterExam = useCallback(
    (
      pkg: ExamPackage,
      initialAnswers: Record<string, AnswerRecord>,
      initialTimer: TimerState,
      initialDeadline: number,
      devId: string,
      alreadyPendingSubmit: boolean,
    ) => {
      syncRef.current?.stop();
      autoSubmittedRef.current = false;
      setAnswersMap(initialAnswers);
      setTimerState(initialTimer);
      setDeadlineAt(initialDeadline);
      setRemainingMs(
        computeRemainingMs(initialTimer, initialDeadline, Date.now(), performance.now()),
      );
      setRuntimeStatus("in_progress");
      setProctorMessage("");
      setCurrentIdx(0);
      setShowSummary(false);
      setFullscreenWarn(false);

      const engine = new SyncEngine(pkg.attemptId, devId, initialTimer, {
        onStatusChange: (status, count) => {
          setConnStatus(status);
          setPendingCount(count);
        },
        onDeadlineChange: (nextDeadline) => setDeadlineAt(nextDeadline),
        onTimerStateChange: (nextTimer) => setTimerState(nextTimer),
        onRuntimeStatus: (status) => setRuntimeStatus(status),
        onMessage: setProctorMessage,
        onSubmitConfirmed: () => {
          syncRef.current?.stop();
          syncRef.current = null;
          setScreen({ name: "finished", queued: false, attemptId: pkg.attemptId });
        },
      });
      syncRef.current = engine;
      engine.start();

      if (alreadyPendingSubmit) {
        setScreen({ name: "finished", queued: true });
      } else {
        setScreen({ name: "exam", pkg });
      }
    },
    [],
  );

  const downloadAndEnter = useCallback(
    async (attemptId: string, devId: string) => {
      setScreen({ name: "downloading", attemptId });
      setError(null);
      setDownloadProgress({ done: 0, total: 1 });
      try {
        const pkg = await apiFetch<ExamPackage>(`/api/attempts/${attemptId}/package`);
        const total = 1 + pkg.media.length;
        setDownloadProgress({ done: 1, total });

        if (pkg.media.length > 0 && "caches" in window) {
          const cache = await caches.open(MEDIA_CACHE);
          let done = 1;
          for (const m of pkg.media) {
            const hit = await cache.match(m.url);
            if (!hit) {
              const res = await fetch(m.url, { credentials: "same-origin" });
              if (!res.ok) throw new Error(`Gagal mengunduh media (${res.status}).`);
              await cache.put(m.url, res);
            }
            done += 1;
            setDownloadProgress({ done, total });
          }
        }

        const merged = await savePackageAndMerge(pkg);
        const tState = recordClockSample(
          { samples: [] },
          pkg.serverNow,
          Date.now(),
          performance.now(),
        );
        await saveClockSamples(pkg.attemptId, tState.samples);

        // Best-effort fullscreen request
        try {
          if (document.documentElement.requestFullscreen && !document.fullscreenElement) {
            void document.documentElement.requestFullscreen().catch(() => {});
          }
        } catch {
          /* ignore */
        }

        enterExam(pkg, merged, tState, pkg.deadlineAt, devId, false);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Gagal mengunduh paket ujian.");
      }
    },
    [enterExam],
  );

  // Boot: check offline local attempt first if offline, otherwise check /api/auth/me
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const devId = await getOrCreateDeviceId();
      if (cancelled) return;
      setDeviceId(devId);

      const resumeLocal = async () => {
        const activeId = await getActiveAttemptId();
        if (!activeId) return false;
        const local = await loadLocalAttempt(activeId);
        if (!local) return false;
        const tState: TimerState =
          local.clockSamples.length > 0
            ? { samples: rehydrateClockSamples(local.clockSamples) }
            : { samples: [] };
        enterExam(
          local.stored.pkg,
          local.answers,
          tState,
          local.stored.deadlineAt,
          devId,
          Boolean(local.pendingSubmit),
        );
        return true;
      };

      if (!navigator.onLine) {
        if (await resumeLocal()) return;
        setScreen({ name: "login" });
        return;
      }

      try {
        const { authenticated, language } = await apiFetch<{
          authenticated: boolean;
          language: string;
        }>("/api/setup/status");
        if (cancelled) return;
        applySchoolLanguage(language);
        if (!authenticated) {
          setScreen({ name: "login" });
          return;
        }
        const { user: me } = await apiFetch<{ user: StudentUser }>("/api/auth/me");
        if (cancelled) return;
        setUser(me);
        if (me.requiresPasswordChange) {
          setScreen({ name: "change_password" });
          return;
        }
        // If there is an active local attempt (e.g. page reload during exam), resume it immediately!
        if (await resumeLocal()) return;
        await loadDashboard();
      } catch (err) {
        if (cancelled) return;
        // Network error while online flag is stale -> try offline resume
        if (!(err instanceof ApiError)) {
          if (await resumeLocal()) return;
        }
        setScreen({ name: "login" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enterExam, loadDashboard]);

  // Cleanup SyncEngine on unmount
  useEffect(() => () => syncRef.current?.stop(), []);

  // Without a secure context there is no Service Worker, so a reload while the server is
  // unreachable cannot reopen the exam. Ask before leaving; answers stay in IndexedDB.
  const guardReload =
    !window.isSecureContext &&
    (screen.name === "exam" || (screen.name === "finished" && screen.queued));
  useEffect(() => {
    if (!guardReload) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [guardReload]);

  // Countdown timer tick every second while in exam
  useEffect(() => {
    if (screen.name !== "exam" || runtimeStatus !== "in_progress") return;
    const tick = () => {
      const ms = computeRemainingMs(timerState, deadlineAt, Date.now(), performance.now());
      setRemainingMs(ms);

      // Accessible aria-live announcements every 5 minutes and at 1 minute remaining
      const mins = Math.ceil(ms / 60_000);
      if (mins === 1 && lastAnnouncedMinuteRef.current !== 1) {
        lastAnnouncedMinuteRef.current = 1;
        setLiveAnnouncement(t("student.timeAnnounceOneMinute"));
      } else if (mins > 1 && mins % 5 === 0 && lastAnnouncedMinuteRef.current !== mins) {
        lastAnnouncedMinuteRef.current = mins;
        setLiveAnnouncement(t("student.timeAnnounceMinutes", { n: mins }));
      }

      if (ms <= 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        const engine = syncRef.current;
        if (engine) {
          void engine.submitAttempt("timeout").then((res) => {
            if (res === "queued") {
              setScreen({ name: "finished", queued: true });
            }
          });
        }
      }
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [screen.name, timerState, deadlineAt, runtimeStatus]);

  // Anti-cheat event listeners during active exam
  useEffect(() => {
    if (screen.name !== "exam") return;
    const engine = syncRef.current;
    if (!engine) return;

    const onBlur = () => engine.enqueueEvent("blur");
    const onAndroidExit = () => engine.reportAndroidExit();
    const onFocus = () => engine.enqueueEvent("focus");
    const onCopy = () => engine.enqueueEvent("copy");
    const onPaste = () => engine.enqueueEvent("paste");
    const onContext = () => engine.enqueueEvent("contextmenu");
    const onFsChange = () => {
      if (!document.fullscreenElement) {
        setFullscreenWarn(true);
        engine.enqueueEvent("fullscreen_exit");
      } else {
        setFullscreenWarn(false);
      }
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("lokalcbt:android-exit", onAndroidExit);
    window.addEventListener("focus", onFocus);
    document.addEventListener("copy", onCopy);
    document.addEventListener("paste", onPaste);
    document.addEventListener("contextmenu", onContext);
    document.addEventListener("fullscreenchange", onFsChange);
    return () => {
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("lokalcbt:android-exit", onAndroidExit);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("copy", onCopy);
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("contextmenu", onContext);
      document.removeEventListener("fullscreenchange", onFsChange);
    };
  }, [screen.name]);

  // Keyboard arrow navigation during active exam
  useEffect(() => {
    if (screen.name !== "exam" || showSummary || runtimeStatus === "blocked") return;
    const total = screen.pkg.items.length;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowRight") setCurrentIdx((i) => Math.min(total - 1, i + 1));
      else if (e.key === "ArrowLeft") setCurrentIdx((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [screen, showSummary, runtimeStatus]);

  const handleAnswerChange = useCallback(
    async (attemptId: string, questionId: string, nextValue: unknown, flagged: boolean) => {
      // Optimistically update UI state synchronously so controlled inputs stay responsive.
      setAnswersMap((prev) => ({
        ...prev,
        [questionId]: {
          questionId,
          value: nextValue,
          flagged,
          seq: (prev[questionId]?.seq ?? 0) + 1,
        },
      }));
      const { seq } = await saveAnswerLocal(attemptId, questionId, nextValue, flagged);
      setAnswersMap((prev) => {
        const cur = prev[questionId];
        if (!cur || cur.seq > seq) return prev;
        return {
          ...prev,
          [questionId]: { questionId, value: nextValue, flagged, seq },
        };
      });
      syncRef.current?.notifyAnswerQueued();
    },
    [],
  );

  const handleLogout = async () => {
    syncRef.current?.stop();
    syncRef.current = null;
    try {
      await apiFetch("/api/auth/logout", { method: "POST", json: {} });
    } catch {
      /* ignore */
    }
    setUser(null);
    setScreen({ name: "login" });
  };

  // --- Screens ---

  const picker = (
    <LanguagePicker
      value={preference}
      onChange={(value) => {
        setLanguagePreference(value);
        applySchoolLanguage();
        setPreference(value);
        setLiveAnnouncement("");
      }}
    />
  );

  if (screen.name === "boot") {
    return (
      <main className="flex min-h-screen items-center justify-center p-4">
        <p className="text-base text-slate-600">{t("common.loading")}</p>
      </main>
    );
  }

  if (screen.name === "login") {
    return (
      <LoginScreen
        languagePicker={picker}
        busy={busy}
        error={error}
        onSubmit={async (username, password) => {
          setBusy(true);
          setError(null);
          try {
            const devId = deviceId || (await getOrCreateDeviceId());
            setDeviceId(devId);
            const { user: me } = await apiFetch<{ user: StudentUser }>("/api/auth/login", {
              json: { username, password, deviceId: devId },
            });
            setUser(me);
            if (me.requiresPasswordChange) {
              setScreen({ name: "change_password" });
            } else {
              await loadDashboard();
            }
          } catch (err) {
            setError(err instanceof Error ? err.message : "Login gagal.");
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  }

  if (screen.name === "change_password") {
    return (
      <ChangePasswordScreen
        languagePicker={picker}
        busy={busy}
        error={error}
        onSubmit={async (oldPassword, newPassword) => {
          setBusy(true);
          setError(null);
          try {
            await apiFetch("/api/auth/change-password", {
              json: { oldPassword, newPassword },
            });
            setUser((u) =>
              u ? { ...u, mustChangePassword: false, requiresPasswordChange: false } : u,
            );
            await loadDashboard();
          } catch (err) {
            setError(err instanceof Error ? err.message : "Gagal mengganti password.");
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  }

  if (screen.name === "results")
    return <Results languagePicker={picker} onBack={() => void loadDashboard()} />;

  if (screen.name === "dashboard") {
    return (
      <main className="mx-auto max-w-3xl p-4 sm:p-6">
        <header className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{APP_NAME}</h1>
            <p className="text-sm text-slate-600">
              {studentMeta?.fullName ?? user?.fullName}
              {studentMeta?.className ? ` · ${studentMeta.className}` : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {picker}
            <button
              type="button"
              onClick={() => setScreen({ name: "results" })}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {t("grading.myResults")}
            </button>
            <button
              type="button"
              onClick={() => void loadDashboard()}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {t("student.refresh")}
            </button>
            <button
              type="button"
              onClick={() => void handleLogout()}
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {t("student.logout")}
            </button>
          </div>
        </header>

        <h2 className="mb-4 text-lg font-semibold text-slate-900">{t("student.dashboardTitle")}</h2>
        {error && (
          <div className="mb-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {sessions.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-6 text-center">
            <p className="font-medium text-slate-800">{t("student.noSessions")}</p>
            <p className="mt-1 text-sm text-slate-500">{t("student.noSessionsHint")}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {sessions.map((s) => {
              const isSubmitted = s.participantStatus === "submitted" || s.submittedAt !== null;
              const isBlocked = s.participantStatus === "blocked";
              const isInProgress = s.participantStatus === "in_progress" && !isSubmitted;
              return (
                <div
                  key={s.id}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center"
                >
                  <div>
                    <h3 className="text-base font-semibold text-slate-900">{s.examName}</h3>
                    <p className="text-sm text-slate-600">
                      {s.name}
                      {s.subjectName ? ` · ${s.subjectName}` : ""}
                      {s.roomName ? ` · ${s.roomName}` : ""}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {t("common.minutes", { n: s.durationMinutes })} ·{" "}
                      {t(s.itemCount === 1 ? "student.oneQuestion" : "student.questionTotal", {
                        n: s.itemCount,
                      })}
                    </p>
                  </div>
                  <div>
                    {isSubmitted ? (
                      <span className="inline-flex min-h-11 items-center rounded-lg bg-emerald-50 px-4 text-sm font-medium text-emerald-700">
                        {t("student.alreadySubmitted")}
                      </span>
                    ) : isBlocked ? (
                      <span className="inline-flex min-h-11 items-center rounded-lg bg-red-50 px-4 text-sm font-medium text-red-700">
                        {t("student.blockedBadge")}
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setError(null);
                          setScreen({ name: "confirm", session: s });
                        }}
                        className="min-h-11 w-full rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 sm:w-auto"
                      >
                        {isInProgress ? t("student.continueExam") : t("student.chooseSession")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>
    );
  }

  if (screen.name === "confirm") {
    const s = screen.session;
    return (
      <ConfirmScreen
        languagePicker={picker}
        session={s}
        studentName={studentMeta?.fullName ?? user?.fullName ?? ""}
        className={studentMeta?.className ?? null}
        busy={busy}
        error={error}
        onBack={() => {
          setError(null);
          setScreen({ name: "dashboard" });
        }}
        onStart={async (token) => {
          setBusy(true);
          setError(null);
          try {
            const devId = deviceId || (await getOrCreateDeviceId());
            setDeviceId(devId);
            const { attemptId } = await apiFetch<{ attemptId: string }>(
              `/api/student/sessions/${s.id}/start`,
              { json: { token, deviceId: devId } },
            );
            await downloadAndEnter(attemptId, devId);
          } catch (err) {
            setError(err instanceof Error ? err.message : "Gagal memulai ujian.");
          } finally {
            setBusy(false);
          }
        }}
      />
    );
  }

  if (screen.name === "downloading") {
    const pct = Math.round((downloadProgress.done / Math.max(1, downloadProgress.total)) * 100);
    return (
      <main className="flex min-h-screen items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-xs">
          <h1 className="text-lg font-bold text-slate-900">{t("student.downloadingTitle")}</h1>
          <p className="mt-2 text-sm text-slate-600">
            {t("student.downloadingProgress", {
              done: downloadProgress.done,
              total: downloadProgress.total,
            })}
          </p>
          <div className="mt-4 h-3 w-full overflow-hidden rounded-full bg-slate-200">
            <div className="h-full bg-blue-600 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-3 text-xs text-slate-500">{t("student.downloadingHint")}</p>
          <div className="mt-4">{picker}</div>
          {error && (
            <div className="mt-4 space-y-3">
              <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>
              <button
                type="button"
                onClick={() => void downloadAndEnter(screen.attemptId, deviceId)}
                className="min-h-11 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white"
              >
                {t("student.downloadRetry")}
              </button>
            </div>
          )}
        </div>
      </main>
    );
  }

  if (
    screen.name === "finished" ||
    (screen.name === "exam" && runtimeStatus === "force_submitted")
  ) {
    const queued = screen.name !== "finished" || screen.queued;
    return (
      <main className="flex min-h-screen items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center shadow-xs">
          <h1 className="text-xl font-bold text-slate-900">{t("student.finishedTitle")}</h1>
          <div className="mt-4">{picker}</div>
          {runtimeStatus === "force_submitted" && <p>{t("student.forceSubmitted")}</p>}
          {queued ? (
            <div className="mt-4 space-y-2">
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm font-medium text-amber-900">
                {t("student.finishedQueued")}
              </div>
              <p className="text-xs text-slate-600">{t("student.finishedQueuedHint")}</p>
            </div>
          ) : (
            <div className="mt-4 space-y-4">
              <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-base font-medium text-emerald-900">
                {t("student.finishedSaved")}
              </div>
              {screen.attemptId && <Results attemptId={screen.attemptId} />}
              <div className="flex flex-col gap-2 sm:flex-row sm:justify-center">
                <button
                  type="button"
                  onClick={() => setScreen({ name: "results" })}
                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  {t("grading.myResults")}
                </button>
                <button
                  type="button"
                  onClick={() => void loadDashboard()}
                  className="min-h-11 rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                >
                  {t("student.dashboardTitle")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-5 py-2 text-sm font-medium text-slate-700"
                >
                  {t("student.logout")}
                </button>
              </div>
            </div>
          )}
        </div>
      </main>
    );
  }

  // --- Active Exam Screen ---
  const { pkg } = screen;
  return (
    <ExamWorkspace
      languagePicker={picker}
      pkg={pkg}
      answersMap={answersMap}
      currentIdx={currentIdx}
      setCurrentIdx={setCurrentIdx}
      fontIdx={fontIdx}
      setFontIdx={setFontIdx}
      showGrid={showGrid}
      setShowGrid={setShowGrid}
      showStimulus={showStimulus}
      setShowStimulus={setShowStimulus}
      showSummary={showSummary}
      setShowSummary={setShowSummary}
      fullscreenWarn={fullscreenWarn}
      remainingMs={remainingMs}
      timerState={timerState}
      connStatus={connStatus}
      pendingCount={pendingCount}
      runtimeStatus={runtimeStatus}
      proctorMessage={proctorMessage}
      dismissProctorMessage={() => setProctorMessage("")}
      liveAnnouncement={liveAnnouncement}
      busy={busy}
      onAnswerChange={(qId, val, flagged) => {
        void handleAnswerChange(pkg.attemptId, qId, val, flagged);
      }}
      onSubmit={async () => {
        const engine = syncRef.current;
        if (!engine) return;
        setBusy(true);
        try {
          const res = await engine.submitAttempt("student");
          if (res === "queued") {
            setScreen({ name: "finished", queued: true });
          }
        } finally {
          setBusy(false);
        }
      }}
    />
  );
}

function ExamWorkspace({
  languagePicker,
  pkg,
  answersMap,
  currentIdx,
  setCurrentIdx,
  fontIdx,
  setFontIdx,
  showGrid,
  setShowGrid,
  showStimulus,
  setShowStimulus,
  showSummary,
  setShowSummary,
  fullscreenWarn,
  remainingMs,
  timerState,
  connStatus,
  pendingCount,
  runtimeStatus,
  proctorMessage,
  dismissProctorMessage,
  liveAnnouncement,
  busy,
  onAnswerChange,
  onSubmit,
}: {
  languagePicker: ReactNode;
  pkg: ExamPackage;
  answersMap: Record<string, AnswerRecord>;
  currentIdx: number;
  setCurrentIdx: (fn: number | ((prev: number) => number)) => void;
  fontIdx: number;
  setFontIdx: (fn: (prev: number) => number) => void;
  showGrid: boolean;
  setShowGrid: (v: boolean | ((prev: boolean) => boolean)) => void;
  showStimulus: boolean;
  setShowStimulus: (v: boolean | ((prev: boolean) => boolean)) => void;
  showSummary: boolean;
  setShowSummary: (v: boolean) => void;
  fullscreenWarn: boolean;
  remainingMs: number;
  timerState: TimerState;
  connStatus: ConnectionStatus;
  pendingCount: number;
  runtimeStatus: AttemptRuntimeStatus;
  proctorMessage: string;
  dismissProctorMessage: () => void;
  liveAnnouncement: string;
  busy: boolean;
  onAnswerChange: (questionId: string, value: unknown, flagged: boolean) => void;
  onSubmit: () => Promise<void>;
}) {
  const question = pkg.items[currentIdx];
  const stimuliMap = useMemo(() => new Map(pkg.stimuli.map((s) => [s.id, s])), [pkg.stimuli]);
  const stimulus = question?.stimulusId ? stimuliMap.get(question.stimulusId) : undefined;

  const stats = useMemo(() => {
    let answered = 0;
    let flagged = 0;
    for (const item of pkg.items) {
      const rec = answersMap[item.questionId];
      if (rec && isQuestionAnswered(item.type, rec.value)) answered += 1;
      if (rec?.flagged) flagged += 1;
    }
    return { answered, unanswered: pkg.items.length - answered, flagged };
  }, [pkg.items, answersMap]);

  const estimatedNow = estimateServerNow(timerState, Date.now(), performance.now());
  const minSubmitMs = pkg.exam.minMinutesBeforeSubmit * 60_000;
  const canSubmit = minSubmitMs <= 0 || estimatedNow >= pkg.startedAt + minSubmitMs;

  const message = proctorMessage && (
    <div className="relative z-10 flex flex-wrap items-center justify-between gap-2 border-b border-blue-300 bg-blue-50 px-4 py-2 text-blue-900">
      <output className="min-w-0 break-words">
        <strong>{t("student.proctorMessage")}</strong> {proctorMessage}
      </output>
      <button
        type="button"
        className="min-h-11 rounded border border-blue-300 px-3"
        onClick={dismissProctorMessage}
      >
        {t("student.dismissMessage")}
      </button>
    </div>
  );

  if (runtimeStatus === "blocked") {
    return (
      <main className="flex min-h-screen items-center justify-center p-4">
        <div className="w-full max-w-md rounded-xl border border-red-300 bg-white p-6 text-center shadow-xs">
          <h1 className="text-xl font-bold text-red-700">{t("student.blockedTitle")}</h1>
          <p className="mt-3 text-sm text-slate-700">{t("student.blockedMessage")}</p>
          <div className="mt-4">{languagePicker}</div>
          {message}
        </div>
      </main>
    );
  }

  const currentAns = question ? answersMap[question.questionId] : undefined;
  const isFlagged = Boolean(currentAns?.flagged);

  const statusBadge =
    connStatus === "synced"
      ? {
          cls: "bg-emerald-100 text-emerald-800 border-emerald-300",
          label: t("student.statusSynced"),
        }
      : connStatus === "pending"
        ? {
            cls: "bg-amber-100 text-amber-900 border-amber-300",
            label: t("student.statusPending", { n: pendingCount }),
          }
        : { cls: "bg-red-100 text-red-800 border-red-300", label: t("student.statusOffline") };

  return (
    <div className="relative flex min-h-screen flex-col bg-slate-50">
      {/* Subtle watermark */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 flex flex-wrap items-center justify-center gap-16 overflow-hidden opacity-[0.04] select-none"
      >
        {Array.from({ length: 12 }).map((_, idx) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: static repeating watermark grid
            key={idx}
            className="-rotate-24 text-lg font-bold tracking-wider text-slate-900"
          >
            {pkg.student.fullName} · {pkg.student.username}
          </span>
        ))}
      </div>

      {/* Screen-reader timer announcements */}
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Sticky Header */}
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white px-3 py-2 shadow-xs sm:px-5">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold text-slate-900">{pkg.exam.name}</p>
            <p className="truncate text-xs text-slate-600">{pkg.student.fullName}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              data-testid="exam-timer"
              className={`rounded-lg border px-3 py-1.5 font-mono text-base font-bold ${
                remainingMs <= 60_000
                  ? "border-red-400 bg-red-50 text-red-700"
                  : "border-slate-300 bg-slate-100 text-slate-900"
              }`}
            >
              {formatRemaining(remainingMs)}
            </span>

            <span
              data-testid="connection-status"
              data-status={connStatus}
              data-pending={pendingCount}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${statusBadge.cls}`}
            >
              {statusBadge.label}
            </span>

            <div className="flex items-center rounded-lg border border-slate-300 bg-white">
              <button
                type="button"
                aria-label={t("student.fontSmaller")}
                onClick={() => setFontIdx((i) => Math.max(0, i - 1))}
                className="min-h-11 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                A-
              </button>
              <button
                type="button"
                aria-label={t("student.fontLarger")}
                onClick={() => setFontIdx((i) => Math.min(FONT_SIZES.length - 1, i + 1))}
                className="min-h-11 border-l border-slate-300 px-2.5 text-xs font-bold text-slate-700 hover:bg-slate-100"
              >
                A+
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowGrid((v) => !v)}
              aria-expanded={showGrid}
              aria-controls="question-list"
              className="min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 hover:bg-slate-100 lg:hidden"
            >
              {t("student.questionList")}
            </button>
            {languagePicker}
          </div>
        </div>
      </header>

      {message}
      {connStatus === "offline" && !window.isSecureContext && (
        <div
          role="alert"
          data-testid="offline-no-reload"
          className="z-10 border-b border-red-300 bg-red-50 px-4 py-2 text-xs font-medium text-red-800"
        >
          {t("student.offlineNoReload")}
        </div>
      )}
      {fullscreenWarn && (
        <div className="z-10 flex flex-wrap items-center justify-between gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-900">
          <span>{t("student.fullscreenWarn")}</span>
          <button
            type="button"
            onClick={() => {
              void document.documentElement.requestFullscreen?.().catch(() => {});
            }}
            className="rounded border border-amber-400 bg-white px-2.5 py-1 font-semibold text-amber-900"
          >
            {t("student.enterFullscreen")}
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="relative z-10 mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 p-3 sm:p-5 lg:flex-row">
        {/* Left/Center: Stimulus + Question */}
        <div
          className={`flex-1 ${
            stimulus ? "grid grid-cols-1 gap-4 lg:grid-cols-2" : "flex flex-col"
          }`}
        >
          {stimulus && (
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between lg:hidden">
                <h2 className="text-sm font-semibold text-slate-800">{stimulus.title}</h2>
                <button
                  type="button"
                  onClick={() => setShowStimulus((v) => !v)}
                  className="min-h-11 rounded-md border border-slate-300 px-3 text-xs font-medium text-slate-700"
                >
                  {showStimulus ? t("student.stimulusHide") : t("student.stimulusToggle")}
                </button>
              </div>
              <div className={`${showStimulus ? "mt-3 block" : "hidden"} lg:block`}>
                <h2 className="mb-2 hidden text-base font-bold text-slate-900 lg:block">
                  {stimulus.title}
                </h2>
                <div className={`select-none ${FONT_SIZES[fontIdx]}`}>
                  <Md text={stimulus.contentMd} />
                </div>
              </div>
            </section>
          )}

          {question && (
            <section className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-6">
              <div>
                <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
                  <span className="text-sm font-bold text-blue-700">
                    {t("student.questionNumber", { n: question.number, total: pkg.items.length })}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onAnswerChange(question.questionId, currentAns?.value ?? null, !isFlagged)
                    }
                    className={`min-h-11 rounded-lg border px-3 text-xs font-semibold ${
                      isFlagged
                        ? "border-amber-400 bg-amber-100 text-amber-900"
                        : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {isFlagged ? t("student.flagged") : t("student.flag")}
                  </button>
                </div>

                <div className={FONT_SIZES[fontIdx]}>
                  <QuestionView
                    question={question}
                    value={currentAns?.value ?? null}
                    onChange={(nextVal) => onAnswerChange(question.questionId, nextVal, isFlagged)}
                  />
                </div>
              </div>

              {/* Navigation Footer */}
              <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  disabled={currentIdx === 0}
                  onClick={() => setCurrentIdx((i) => Math.max(0, i - 1))}
                  className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-40"
                >
                  {t("student.prev")}
                </button>

                {currentIdx < pkg.items.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => setCurrentIdx((i) => Math.min(pkg.items.length - 1, i + 1))}
                    className="min-h-11 rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                  >
                    {t("student.next")}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!canSubmit}
                    title={
                      canSubmit
                        ? undefined
                        : t("student.minSubmitWait", { n: pkg.exam.minMinutesBeforeSubmit })
                    }
                    onClick={() => setShowSummary(true)}
                    className="min-h-11 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
                  >
                    {t("student.finish")}
                  </button>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Right Sidebar: Question Number Grid */}
        <aside
          id="question-list"
          className={`${
            showGrid ? "block" : "hidden"
          } w-full shrink-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:block lg:w-64`}
        >
          <h2 className="mb-3 text-sm font-bold text-slate-900">{t("student.questionList")}</h2>
          <div className="grid grid-cols-5 gap-2">
            {pkg.items.map((item, idx) => {
              const rec = answersMap[item.questionId];
              const answered = rec ? isQuestionAnswered(item.type, rec.value) : false;
              const flagged = Boolean(rec?.flagged);
              const isCurrent = idx === currentIdx;
              const colorCls = flagged
                ? "bg-amber-400 text-slate-950 border-amber-500"
                : answered
                  ? "bg-blue-600 text-white border-blue-700"
                  : "bg-slate-200 text-slate-800 border-slate-300";
              return (
                <button
                  key={item.questionId}
                  type="button"
                  onClick={() => {
                    setCurrentIdx(idx);
                    setShowGrid(false);
                  }}
                  className={`min-h-11 rounded-lg border text-sm font-bold ${colorCls} ${
                    isCurrent ? "ring-2 ring-slate-900 ring-offset-1" : ""
                  }`}
                >
                  {item.number}
                </button>
              );
            })}
          </div>

          <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded bg-blue-600" />
              <span>
                {t("student.legendAnswered")} ({stats.answered})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded bg-amber-400" />
              <span>
                {t("student.legendFlagged")} ({stats.flagged})
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="h-3 w-3 rounded bg-slate-200 border border-slate-300" />
              <span>
                {t("student.legendUnanswered")} ({stats.unanswered})
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={!canSubmit}
            title={
              canSubmit
                ? undefined
                : t("student.minSubmitWait", { n: pkg.exam.minMinutesBeforeSubmit })
            }
            onClick={() => setShowSummary(true)}
            className="mt-4 min-h-11 w-full rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-40"
          >
            {t("student.finish")}
          </button>
          {!canSubmit && (
            <p className="mt-1.5 text-center text-xs text-slate-500">
              {t("student.minSubmitWait", { n: pkg.exam.minMinutesBeforeSubmit })}
            </p>
          )}
        </aside>
      </main>

      {/* Summary & Submit Confirmation Modal */}
      {showSummary && (
        <dialog
          open
          aria-modal="true"
          className="fixed inset-0 z-30 m-0 flex h-full w-full max-w-none items-center justify-center bg-slate-900/50 p-4"
        >
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-lg">
            <h2 className="text-lg font-bold text-slate-900">{t("student.summaryTitle")}</h2>
            <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-blue-50 p-3">
                <dt className="text-xs text-blue-800">{t("student.summaryAnswered")}</dt>
                <dd className="text-xl font-bold text-blue-900">{stats.answered}</dd>
              </div>
              <div className="rounded-lg bg-slate-100 p-3">
                <dt className="text-xs text-slate-700">{t("student.summaryUnanswered")}</dt>
                <dd className="text-xl font-bold text-slate-900">{stats.unanswered}</dd>
              </div>
              <div className="rounded-lg bg-amber-50 p-3">
                <dt className="text-xs text-amber-800">{t("student.summaryFlagged")}</dt>
                <dd className="text-xl font-bold text-amber-900">{stats.flagged}</dd>
              </div>
            </dl>
            {stats.unanswered > 0 && (
              <p className="mt-3 text-sm text-amber-800">
                {t("student.summaryWarnUnanswered", { n: stats.unanswered })}
              </p>
            )}
            {stats.flagged > 0 && (
              <p className="mt-1 text-sm text-amber-800">
                {t("student.summaryWarnFlagged", { n: stats.flagged })}
              </p>
            )}
            <p className="mt-4 text-sm text-slate-600">{t("student.summaryConfirm")}</p>
            <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowSummary(false)}
                className="min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
              >
                {t("student.backToExam")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void onSubmit()}
                className="min-h-11 rounded-lg bg-emerald-600 px-5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? t("student.submitting") : t("student.submitNow")}
              </button>
            </div>
          </div>
        </dialog>
      )}
    </div>
  );
}

function LanguagePicker({
  value,
  onChange,
}: {
  value: LanguagePreference;
  onChange: (value: LanguagePreference) => void;
}) {
  return (
    <label className="inline-flex max-w-full flex-wrap items-center gap-2 text-sm font-medium text-slate-800">
      {t("common.language")}
      <select
        className="min-h-11 max-w-full rounded-lg border border-slate-300 bg-white px-2"
        value={value}
        onChange={(event) => onChange(event.target.value as LanguagePreference)}
      >
        <option value="school">{t("common.useSchoolLanguage")}</option>
        <option value="id">Bahasa Indonesia</option>
        <option value="en">English</option>
      </select>
    </label>
  );
}

function LoginScreen({
  languagePicker,
  busy,
  error,
  onSubmit,
}: {
  languagePicker: ReactNode;
  busy: boolean;
  error: string | null;
  onSubmit: (username: string, password: string) => Promise<void>;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
        <h1 className="text-2xl font-bold text-slate-900">{APP_NAME}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("student.loginSubtitle")}</p>
        {error && (
          <div className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
            {error}
          </div>
        )}
        <form
          className="mt-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void onSubmit(username, password);
          }}
        >
          <div>
            <label htmlFor="login-username" className="block text-sm font-medium text-slate-800">
              {t("student.username")}
            </label>
            <input
              id="login-username"
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>
          <div>
            <label htmlFor="login-password" className="block text-sm font-medium text-slate-800">
              {t("student.password")}
            </label>
            <input
              id="login-password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="min-h-12 w-full rounded-lg bg-blue-600 px-4 py-3 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? t("student.loggingIn") : t("student.loginButton")}
          </button>
        </form>
        <div className="mt-4">{languagePicker}</div>
      </div>
    </main>
  );
}

function ChangePasswordScreen({
  languagePicker,
  busy,
  error,
  onSubmit,
}: {
  languagePicker: ReactNode;
  busy: boolean;
  error: string | null;
  onSubmit: (oldPassword: string, newPassword: string) => Promise<void>;
}) {
  const [oldPw, setOldPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [localErr, setLocalErr] = useState<string | null>(null);

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xs sm:p-8">
        <h1 className="text-xl font-bold text-slate-900">{t("student.changePasswordTitle")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("student.changePasswordDesc")}</p>
        <div className="mt-4">{languagePicker}</div>
        {(localErr || error) && (
          <div className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
            {localErr || error}
          </div>
        )}
        <form
          className="mt-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (newPw !== confirmPw) {
              setLocalErr(t("student.passwordMismatch"));
              return;
            }
            setLocalErr(null);
            void onSubmit(oldPw, newPw);
          }}
        >
          <div>
            <label htmlFor="cp-old" className="block text-sm font-medium text-slate-800">
              {t("student.oldPassword")}
            </label>
            <input
              id="cp-old"
              type="password"
              required
              value={oldPw}
              onChange={(e) => setOldPw(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-base"
            />
          </div>
          <div>
            <label htmlFor="cp-new" className="block text-sm font-medium text-slate-800">
              {t("student.newPassword")}
            </label>
            <input
              id="cp-new"
              type="password"
              minLength={8}
              required
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-base"
            />
          </div>
          <div>
            <label htmlFor="cp-confirm" className="block text-sm font-medium text-slate-800">
              {t("student.confirmPassword")}
            </label>
            <input
              id="cp-confirm"
              type="password"
              minLength={8}
              required
              value={confirmPw}
              onChange={(e) => setConfirmPw(e.target.value)}
              className="mt-1 min-h-11 w-full rounded-lg border border-slate-300 px-3 py-2 text-base"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="min-h-12 w-full rounded-lg bg-blue-600 px-4 py-3 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {t("student.savePassword")}
          </button>
        </form>
      </div>
    </main>
  );
}

function ConfirmScreen({
  languagePicker,
  session,
  studentName,
  className,
  busy,
  error,
  onBack,
  onStart,
}: {
  languagePicker: ReactNode;
  session: StudentSessionItem;
  studentName: string;
  className: string | null;
  busy: boolean;
  error: string | null;
  onBack: () => void;
  onStart: (token: string) => Promise<void>;
}) {
  const [token, setToken] = useState("");
  return (
    <main className="mx-auto max-w-2xl p-4 sm:p-6">
      <div className="mb-2">{languagePicker}</div>
      <button
        type="button"
        onClick={onBack}
        className="mb-4 min-h-11 text-sm font-medium text-blue-700 hover:underline"
      >
        {t("student.backToDashboard")}
      </button>
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <h1 className="text-xl font-bold text-slate-900">{t("student.confirmTitle")}</h1>
        <p className="mt-1 text-base font-semibold text-blue-800">{session.examName}</p>
        <dl className="mt-4 grid grid-cols-1 gap-3 border-y border-slate-100 py-4 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-slate-500">{t("student.studentName")}</dt>
            <dd className="font-semibold text-slate-900">{studentName}</dd>
          </div>
          {className && (
            <div>
              <dt className="text-slate-500">{t("student.studentClass")}</dt>
              <dd className="font-semibold text-slate-900">{className}</dd>
            </div>
          )}
          {session.subjectName && (
            <div>
              <dt className="text-slate-500">{t("student.subject")}</dt>
              <dd className="font-semibold text-slate-900">{session.subjectName}</dd>
            </div>
          )}
          <div>
            <dt className="text-slate-500">{t("student.duration")}</dt>
            <dd className="font-semibold text-slate-900">
              {t("common.minutes", { n: session.durationMinutes })}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">{t("student.questionCount")}</dt>
            <dd className="font-semibold text-slate-900">{session.itemCount}</dd>
          </div>
        </dl>

        {session.instructionsMd && (
          <div className="mt-4">
            <h2 className="mb-1 text-sm font-semibold text-slate-800">
              {t("student.instructions")}
            </h2>
            <div className="rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
              <Md text={session.instructionsMd} />
            </div>
          </div>
        )}

        {error && (
          <div className="mt-4 rounded-lg border border-red-300 bg-red-50 p-3 text-sm text-red-800">
            {error}
          </div>
        )}

        <form
          className="mt-5 space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void onStart(token);
          }}
        >
          {session.requireToken && (
            <div>
              <label htmlFor="exam-token" className="block text-sm font-medium text-slate-800">
                {t("student.tokenLabel")}
              </label>
              <input
                id="exam-token"
                type="text"
                required
                placeholder={t("student.tokenPlaceholder")}
                value={token}
                onChange={(e) => setToken(e.target.value.toUpperCase())}
                className="mt-1 min-h-12 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-lg tracking-widest uppercase focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>
          )}
          <button
            type="submit"
            disabled={busy}
            className="min-h-12 w-full rounded-lg bg-blue-600 px-5 py-3 text-base font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {busy ? t("student.starting") : t("student.startButton")}
          </button>
        </form>
      </div>
    </main>
  );
}
