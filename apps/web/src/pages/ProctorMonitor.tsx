import { t } from "@lokalcbt/shared";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { ApiError, api } from "../api";
import { ErrorText } from "../ui";
import { MonitorDialog, type MonitorPrompt, actionLabels } from "./ProctorDialog";

type Session = {
  id: string;
  name: string;
  roomId: string | null;
  roomName: string | null;
  examName: string;
  token: string;
  requireToken: boolean;
  status: "scheduled" | "open" | "closed";
  rotationAt: number | null;
  serverNow: number;
};

const participantStatus = {
  not_started: "session.notStarted",
  in_progress: "session.inProgress",
  submitted: "session.submitted",
  blocked: "session.blocked",
} as const;

type Participant = {
  id: string;
  fullName: string;
  className: string | null;
  status: keyof typeof participantStatus;
  answered: number;
  total: number;
  deadlineAt: number | null;
  lastSeenAt: number | null;
  online: boolean;
  suspicious: boolean;
  suspiciousCount: number;
};

type Snapshot = { session: Session; participants: Participant[] };
const time = new Intl.DateTimeFormat("id-ID", { timeStyle: "medium" });
const duration = (end: number | null, now: number) => {
  if (end === null) return "—";
  const total = Math.max(0, Math.ceil((end - now) / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

const columns = [
  "name",
  "class",
  "status",
  "progress",
  "remaining",
  "lastSeen",
  "connection",
  "suspicious",
  "actions",
] as const;

export function ProctorMonitor({ id, proctor }: { id: string; proctor: boolean }) {
  const path = `/sessions/${id}`;
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [connected, setConnected] = useState(false);
  const [clockOffset, setClockOffset] = useState(0);
  const [localNow, setLocalNow] = useState(Date.now);
  const [prompt, setPrompt] = useState<MonitorPrompt | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState<unknown>();
  const [actionPending, setActionPending] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const closed = snapshot?.session.status === "closed";

  useEffect(() => {
    const source = new EventSource(`/api${path}/stream`);
    let active = true;
    source.onopen = () => setConnected(true);
    source.onerror = () => {
      setConnected(false);
      if (source.readyState === EventSource.CLOSED) {
        void api(path).catch((err: unknown) => {
          if (active && err instanceof ApiError) {
            setError(err);
            setUnavailable(true);
          }
        });
      }
    };
    source.addEventListener("snapshot", (event) => {
      const next = JSON.parse(event.data) as Snapshot;
      setClockOffset(next.session.serverNow - Date.now());
      setSnapshot(next);
    });
    source.addEventListener("session", (event) => {
      const session = JSON.parse(event.data) as Session;
      if (session.serverNow !== undefined) setClockOffset(session.serverNow - Date.now());
      setSnapshot((old) => old && { ...old, session: { ...old.session, ...session } });
      if (proctor && session.status === "closed") source.close();
    });
    source.addEventListener("participant", (event) => {
      const item = JSON.parse(event.data) as Participant;
      setSnapshot((old) => {
        if (!old) return old;
        const participants = old.participants.some((row) => row.id === item.id)
          ? old.participants.map((row) => (row.id === item.id ? item : row))
          : [...old.participants, item].sort((a, b) => a.fullName.localeCompare(b.fullName, "id"));
        return { ...old, participants };
      });
    });
    return () => {
      active = false;
      source.close();
    };
  }, [path, proctor]);

  useEffect(() => {
    const timer = setInterval(() => setLocalNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  async function sessionAction(action: "open" | "close" | "rotate-token") {
    setActionPending(true);
    setError(undefined);
    setNotice("");
    try {
      await api(`${path}/${action}`, { method: "POST" });
      setNotice(t("proctor.success"));
    } catch (err) {
      setError(err);
    } finally {
      setActionPending(false);
    }
  }

  const session = snapshot?.session;
  const now = localNow + clockOffset;
  return (
    <section className="min-w-0 space-y-4">
      <Link to="/sesi" className="inline-flex min-h-11 items-center underline">
        {t("session.back")}
      </Link>
      <ErrorText error={error} />
      {session && closed && proctor ? (
        <div className="card space-y-2">
          <h1 className="text-xl font-bold">{session.name}</h1>
          <p>
            {t("session.closed")} · {session.examName}
          </p>
          <output className="block">{t("proctor.closed")}</output>
        </div>
      ) : (
        !unavailable && (
          <output className={connected ? "block text-emerald-800" : "block text-amber-800"}>
            {t(connected ? "proctor.connected" : "proctor.connecting")}
          </output>
        )
      )}
      {notice && <output className="block">{notice}</output>}
      {snapshot && session && !(proctor && closed) && (
        <>
          <header className="card space-y-3">
            <h1 className="text-xl font-bold">{session.name}</h1>
            <p>
              {t(`session.${session.status}`)} · {session.examName}
              {session.roomName && ` · ${session.roomName}`}
            </p>
            {session.requireToken && !closed ? (
              <div>
                <p>{t("session.token")}</p>
                <p className="font-mono text-5xl font-bold tracking-widest" aria-live="polite">
                  {session.token}
                </p>
                <p>{t("proctor.rotation", { time: duration(session.rotationAt, now) })}</p>
              </div>
            ) : (
              !session.requireToken && <p>{t("session.tokenOff")}</p>
            )}
            <div className="flex flex-wrap gap-2">
              {session.status === "scheduled" && (
                <button
                  className="btn"
                  type="button"
                  disabled={actionPending}
                  onClick={() => void sessionAction("open")}
                >
                  {t("session.openAction")}
                </button>
              )}
              {session.status === "open" && (
                <button
                  className="btn-danger"
                  type="button"
                  disabled={actionPending}
                  onClick={() => {
                    if (confirm(t("session.confirmClose"))) void sessionAction("close");
                  }}
                >
                  {t("session.closeAction")}
                </button>
              )}
              {!closed && session.requireToken && (
                <button
                  className="btn-ghost"
                  type="button"
                  aria-label={`${t("proctor.rotateNow")} · ${t("session.rotateToken")}`}
                  disabled={actionPending}
                  onClick={() => void sessionAction("rotate-token")}
                >
                  {t("proctor.rotateNow")}
                </button>
              )}
              {!closed && (
                <button
                  className="btn-ghost"
                  type="button"
                  onClick={() => setPrompt({ kind: "add-time-all" })}
                >
                  {t("proctor.addTimeAll")}
                </button>
              )}
              {!closed && (
                <button
                  className="btn-ghost"
                  type="button"
                  onClick={() => setPrompt({ kind: "message" })}
                >
                  {t("proctor.messageAll")}
                </button>
              )}
              <button
                className="btn-ghost"
                type="button"
                onClick={() => setPrompt({ kind: "minutes" })}
              >
                {t("proctor.minutes")}
              </button>
            </div>
          </header>
          <div className="card overflow-x-auto md:px-2">
            <table className="w-full table-fixed border-collapse text-left text-sm md:table-auto">
              <caption className="mb-2 text-left font-semibold">
                {t("proctor.participants")}
              </caption>
              <thead>
                <tr>
                  {columns.map((col) => (
                    <th
                      key={col}
                      scope="col"
                      className={
                        col === "progress"
                          ? "w-18 px-2 py-2 md:w-auto"
                          : col === "actions"
                            ? "w-26 px-2 py-2 md:w-auto"
                            : col === "name"
                              ? "px-2 py-2"
                              : "hidden px-1 py-2 md:table-cell"
                      }
                    >
                      {t(`proctor.${col}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {snapshot.participants.map((row) => (
                  <tr key={row.id} className="border-t border-slate-200 align-top">
                    <th scope="row" className="break-words px-2 py-3 md:min-w-20">
                      {row.fullName}
                      <dl className="mt-1 space-y-1 text-xs font-normal text-slate-700 md:hidden">
                        <div>
                          <dt className="sr-only">{t("proctor.class")}</dt>
                          <dd>{row.className ?? "—"}</dd>
                        </div>
                        <div>
                          <dt className="sr-only">{t("proctor.status")}</dt>
                          <dd>{t(participantStatus[row.status])}</dd>
                        </div>
                        <div>
                          <dt className="sr-only">{t("proctor.connection")}</dt>
                          <dd>{t(row.online ? "proctor.online" : "proctor.offline")}</dd>
                        </div>
                        {row.deadlineAt !== null && (
                          <div>
                            <dt>{t("proctor.remaining")}</dt>
                            <dd>{duration(row.deadlineAt, now)}</dd>
                          </div>
                        )}
                        {row.lastSeenAt !== null && (
                          <div>
                            <dt>{t("proctor.lastSeen")}</dt>
                            <dd>{time.format(row.lastSeenAt)}</dd>
                          </div>
                        )}
                        <div>
                          <dt>{t("proctor.suspicious")}</dt>
                          <dd className={row.suspicious ? "font-bold text-red-900" : ""}>
                            {row.suspiciousCount}
                          </dd>
                        </div>
                      </dl>
                    </th>
                    <td className="hidden px-1 py-3 md:table-cell">{row.className ?? "—"}</td>
                    <td className="hidden px-1 py-3 md:table-cell">
                      {t(participantStatus[row.status])}
                    </td>
                    <td className="whitespace-nowrap px-2 py-3">
                      {row.answered}/{row.total}
                    </td>
                    <td className="hidden px-1 py-3 md:table-cell">
                      {duration(row.deadlineAt, now)}
                    </td>
                    <td className="hidden px-1 py-3 md:table-cell">
                      {row.lastSeenAt === null ? "—" : time.format(row.lastSeenAt)}
                    </td>
                    <td className="hidden px-1 py-3 md:table-cell">
                      {t(row.online ? "proctor.online" : "proctor.offline")}
                    </td>
                    <td className="hidden px-1 py-3 md:table-cell">
                      <span
                        className={
                          row.suspicious
                            ? "rounded bg-red-100 px-2 py-1 font-bold text-red-900"
                            : ""
                        }
                      >
                        {row.suspiciousCount}
                      </span>
                    </td>
                    <td className="px-1 py-2">
                      <details className="group md:min-w-20">
                        <summary className="min-h-11 cursor-pointer rounded px-2 py-3">
                          {t("proctor.actions")}
                        </summary>
                        <div className="hidden grid-cols-1 gap-1 group-open:grid">
                          {(
                            [
                              "log",
                              "reset-login",
                              "add-time",
                              "force-submit",
                              "block",
                              "unblock",
                              "message",
                            ] as const
                          )
                            .filter((kind) => {
                              if (kind === "log") return true;
                              if (closed || row.status === "submitted") return false;
                              if (kind === "block") return row.status !== "blocked";
                              if (kind === "unblock") return row.status === "blocked";
                              if (kind === "force-submit") return row.deadlineAt !== null;
                              return true;
                            })
                            .map((kind) => (
                              <button
                                key={kind}
                                className="btn-ghost min-w-0 px-1"
                                type="button"
                                onClick={() => {
                                  setNotice("");
                                  setPrompt({
                                    kind,
                                    participant: { id: row.id, name: row.fullName },
                                  });
                                }}
                              >
                                {t(actionLabels[kind])}
                              </button>
                            ))}
                        </div>
                      </details>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {prompt && (
            <MonitorDialog
              path={path}
              prompt={prompt}
              roomId={session.roomId}
              roomName={session.roomName}
              onClose={() => setPrompt(null)}
              onSuccess={() => {
                setPrompt(null);
                setNotice(t("proctor.success"));
              }}
            />
          )}
        </>
      )}
    </section>
  );
}
