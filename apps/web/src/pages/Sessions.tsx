import { t } from "@lokalcbt/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { type Named, api } from "../api";
import { Empty, ErrorText, Field } from "../ui";
import type { Exam } from "./Exams";

const statusKeys = {
  scheduled: "session.scheduled",
  open: "session.open",
  closed: "session.closed",
} as const;
type Status = keyof typeof statusKeys;
type Session = {
  id: string;
  name: string;
  examName: string;
  roomName: string | null;
  startsAt: number;
  endsAt: number;
  status: Status;
  token: string;
  tokenRotatedAt: number;
  requireToken: boolean;
  timezone: string;
};
type Student = { id: string; fullName: string; username: string; classId: string };
type Options = {
  timezone: string;
  tokenRotationMinutes: number;
  classes: Named[];
  students: Student[];
};
const readList = <T,>(path: string) => api<{ items: T[] }>(path);
const sessionDate = (time: number, timeZone: string) =>
  new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone }).format(
    time,
  );
function parseWallTime(value: string, timeZone: string) {
  const utc = Date.parse(`${value}:00Z`);
  if (!Number.isFinite(utc)) return Number.NaN;
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    format.formatToParts(utc).map(({ type, value }) => [type, value]),
  );
  const shownAsUtc = Date.parse(
    `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`,
  );
  return utc - (shownAsUtc - utc);
}
const canSchedule = (role: string) => role === "admin" || role === "teacher";

export function Sessions({ role }: { role: string }) {
  const [status, setStatus] = useState<Status | "">("");
  const [roomId, setRoomId] = useState("");
  const sessions = useQuery({
    queryKey: ["sessions", status, roomId],
    refetchInterval: 5000,
    queryFn: () => {
      const query = new URLSearchParams();
      if (status) query.set("status", status);
      if (roomId) query.set("roomId", roomId);
      return readList<Session>(`/sessions?${query}`);
    },
  });
  const rooms = useQuery({ queryKey: ["session-rooms"], queryFn: () => readList<Named>("/rooms") });
  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{t("session.title")}</h1>
        {canSchedule(role) && (
          <Link to="/sesi/baru" className="btn">
            {t("session.new")}
          </Link>
        )}
      </header>
      <div className="card grid gap-2 sm:grid-cols-2">
        <Field label={t("common.status")}>
          <select
            className="input"
            value={status}
            onChange={(e) => setStatus(e.target.value as Status | "")}
          >
            <option value="">{t("common.all")}</option>
            {Object.entries(statusKeys).map(([k, label]) => (
              <option key={k} value={k}>
                {t(label)}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("session.room")}>
          <select className="input" value={roomId} onChange={(e) => setRoomId(e.target.value)}>
            <option value="">{t("common.all")}</option>
            {rooms.data?.items.map((room) => (
              <option key={room.id} value={room.id}>
                {room.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <ErrorText error={sessions.error ?? rooms.error} />
      {sessions.isLoading && <p>{t("common.loading")}</p>}
      {sessions.data?.items.length === 0 && (
        <Empty>
          {t(
            status || roomId
              ? "session.noMatches"
              : canSchedule(role)
                ? "session.empty"
                : "session.emptyProctor",
          )}
        </Empty>
      )}
      <div className="space-y-4">
        {Object.entries(statusKeys).map(([key, label]) => {
          const rows = sessions.data?.items.filter((row) => row.status === key);
          if (!rows?.length) return null;
          return (
            <section key={key}>
              <h2 className="mb-2 font-semibold">{t(label)}</h2>
              <ul className="space-y-2">
                {rows.map((row) => (
                  <li
                    key={row.id}
                    className="card flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <b>{row.name}</b>
                      <p>
                        {row.examName}
                        {row.roomName && <> · {row.roomName}</>}
                      </p>
                    </div>
                    <Link className="btn-ghost" to="/sesi/$id" params={{ id: row.id }}>
                      {t("common.detail")}
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>
    </section>
  );
}

export function ScheduleSession() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const options = useQuery({
    queryKey: ["session-options"],
    queryFn: () => api<Options>("/sessions/schedule-options"),
  });
  const exams = useQuery({ queryKey: ["exams"], queryFn: () => readList<Exam>("/exams") });
  const rooms = useQuery({ queryKey: ["session-rooms"], queryFn: () => readList<Named>("/rooms") });
  const [examId, setExam] = useState("");
  const [roomId, setRoom] = useState("");
  const [name, setName] = useState("");
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");
  const [rotationOverride, setRotation] = useState<number>();
  const rotation = rotationOverride ?? options.data?.tokenRotationMinutes ?? 15;
  const [requireToken, setRequireToken] = useState(true);
  const [classIds, setClasses] = useState<string[]>([]);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [studentSearch, setStudentSearch] = useState("");
  const timezone = options.data?.timezone ?? "Asia/Jakarta";
  const ready = exams.data?.items.filter((exam) => exam.status === "ready");
  const roster = options.data?.students.filter((row) => classIds.includes(row.classId)) ?? [];
  const filtered = roster.filter((row) =>
    `${row.fullName} ${row.username}`.toLowerCase().includes(studentSearch.trim().toLowerCase()),
  );
  const save = useMutation({
    mutationFn: () => {
      const startsAt = parseWallTime(starts, timezone);
      const endsAt = parseWallTime(ends, timezone);
      if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt)
        throw new Error(t("session.invalidTime"));
      return api<{ id: string }>("/sessions", {
        json: {
          examId,
          roomId: roomId || null,
          name,
          startsAt,
          endsAt,
          tokenRotationMinutes: rotation,
          requireToken,
          participants: {
            classIds,
            excludeUserIds: excluded.filter((id) => roster.some((s) => s.id === id)),
            includeUserIds: [],
          },
        },
      });
    },
    onSuccess: async ({ id }) => {
      await qc.invalidateQueries({ queryKey: ["sessions"] });
      await nav({ to: "/sesi/$id", params: { id } });
    },
  });
  const toggle = (ids: string[], id: string) =>
    ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
  return (
    <section className="space-y-4">
      <Link to="/sesi" className="inline-flex items-center underline">
        {t("session.back")}
      </Link>
      <h1 className="text-xl font-bold">{t("session.new")}</h1>
      <ErrorText error={options.error ?? exams.error ?? rooms.error} />
      {ready?.length === 0 && (
        <Empty>
          {t("session.noExams")}{" "}
          <Link to="/ujian-admin" className="inline-flex items-center underline">
            {t("exam.title")}
          </Link>
        </Empty>
      )}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <fieldset
          disabled={save.isPending || !options.data || !ready?.length}
          className="min-w-0 space-y-3"
        >
          <div className="card grid gap-3 sm:grid-cols-2">
            <Field label={t("session.name")}>
              <input
                required
                className="input"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label={t("session.exam")}>
              <select
                required
                className="input"
                value={examId}
                onChange={(e) => setExam(e.target.value)}
              >
                <option value="">{t("common.choose")}</option>
                {ready?.map((exam) => (
                  <option key={exam.id} value={exam.id}>
                    {exam.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label={t("session.room")}>
              <select className="input" value={roomId} onChange={(e) => setRoom(e.target.value)}>
                <option value="">{t("common.none")}</option>
                {rooms.data?.items.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.name}
                  </option>
                ))}
              </select>
            </Field>
            <p className="self-center text-sm text-slate-600">
              {t("session.timezone", { zone: timezone })}
            </p>
            <Field label={t("session.start")}>
              <input
                required
                className="input min-w-0"
                type="datetime-local"
                value={starts}
                onChange={(e) => setStarts(e.target.value)}
              />
            </Field>
            <Field label={t("session.end")}>
              <input
                required
                className="input min-w-0"
                type="datetime-local"
                value={ends}
                onChange={(e) => setEnds(e.target.value)}
              />
            </Field>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                checked={requireToken}
                onChange={(e) => setRequireToken(e.target.checked)}
              />
              {t("session.requireToken")}
            </label>
            <Field label={t("session.rotation")}>
              <input
                required
                className="input"
                type="number"
                min={1}
                value={rotation}
                onChange={(e) => setRotation(e.target.valueAsNumber)}
              />
            </Field>
          </div>
          <fieldset className="card">
            <legend className="px-1 font-semibold">{t("session.classes")}</legend>
            <div className="flex flex-wrap gap-x-4">
              {options.data?.classes.map((row) => (
                <label className="flex min-h-11 items-center gap-2" key={row.id}>
                  <input
                    type="checkbox"
                    checked={classIds.includes(row.id)}
                    onChange={() => setClasses(toggle(classIds, row.id))}
                  />
                  {row.name}
                </label>
              ))}
            </div>
            {options.data?.classes.length === 0 && <Empty>{t("session.noClasses")}</Empty>}
          </fieldset>
          <fieldset className="card space-y-2">
            <legend className="px-1 font-semibold">{t("session.exclude")}</legend>
            {!classIds.length ? (
              <Empty>{t("session.pickClass")}</Empty>
            ) : (
              <>
                <p aria-live="polite">
                  {t("session.selectedCount", {
                    n: roster.filter((s) => !excluded.includes(s.id)).length,
                  })}
                </p>
                <Field label={t("session.findStudent")}>
                  <input
                    className="input"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                  />
                </Field>
                {filtered.length === 0 && <Empty>{t("session.noStudents")}</Empty>}
                <div className="max-h-64 divide-y overflow-auto">
                  {filtered.map((row) => (
                    <label className="flex min-h-11 items-center gap-2" key={row.id}>
                      <input
                        type="checkbox"
                        checked={excluded.includes(row.id)}
                        onChange={() => setExcluded(toggle(excluded, row.id))}
                      />
                      {row.fullName} ({row.username})
                    </label>
                  ))}
                </div>
              </>
            )}
          </fieldset>
          <button className="btn" type="submit">
            {t("common.save")}
          </button>
        </fieldset>
        <ErrorText error={save.error} />
      </form>
    </section>
  );
}

const actionKeys = {
  open: "session.openAction",
  close: "session.closeAction",
  "rotate-token": "session.rotateToken",
} as const;
type Action = keyof typeof actionKeys;
const participantStatus = {
  not_started: "session.notStarted",
  in_progress: "session.inProgress",
  submitted: "session.submitted",
  blocked: "session.blocked",
} as const;

export function SessionDetail({ id, showResults = false }: { id: string; showResults?: boolean }) {
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ["sessions", "detail", id],
    queryFn: () => api<Session>(`/sessions/${id}`),
    refetchInterval: 5000,
  });
  const participants = useQuery({
    queryKey: ["sessions", "participants", id],
    queryFn: () =>
      readList<Student & { status: keyof typeof participantStatus }>(
        `/sessions/${id}/participants`,
      ),
  });
  const action = useMutation({
    mutationFn: (which: Action) => api<Session>(`/sessions/${id}/${which}`, { method: "POST" }),
    onSuccess: async (next) => {
      qc.setQueryData(["sessions", "detail", id], next);
      await qc.invalidateQueries({ queryKey: ["sessions"] });
    },
  });
  const row = detail.data;
  if (!row) return detail.error ? <ErrorText error={detail.error} /> : <p>{t("common.loading")}</p>;
  return (
    <section className="space-y-4">
      <Link to="/sesi" className="inline-flex items-center underline">
        {t("session.back")}
      </Link>
      <h1 className="text-xl font-bold">{row.name}</h1>
      <Link to="/sesi/$id/pantau" params={{ id }} className="btn">
        {t("proctor.monitor")}
      </Link>
      {showResults && (
        <Link to="/sesi/$id/hasil" params={{ id }} className="btn-ghost">
          {t("grading.results")}
        </Link>
      )}
      <div className="card space-y-2">
        <p className="font-semibold">
          {t(statusKeys[row.status])} · {row.examName}
          {row.roomName && <> · {row.roomName}</>}
        </p>
        <p>
          {t("session.timeRange", {
            start: sessionDate(row.startsAt, row.timezone),
            end: sessionDate(row.endsAt, row.timezone),
          })}{" "}
          ({row.timezone})
        </p>
        <p className="text-sm">{t("session.token")}</p>
        {row.requireToken ? (
          <p className="font-mono text-3xl font-bold tracking-widest" aria-live="polite">
            {row.token}
          </p>
        ) : (
          <p>{t("session.tokenOff")}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {(Object.keys(actionKeys) as Action[])
            .filter((which) =>
              which === "open"
                ? row.status === "scheduled"
                : which === "close"
                  ? row.status === "open"
                  : row.status !== "closed" && row.requireToken,
            )
            .map((which) => (
              <button
                key={which}
                type="button"
                className={which === "close" ? "btn-danger" : "btn-ghost"}
                disabled={action.isPending}
                onClick={() => {
                  if (which !== "close" || confirm(t("session.confirmClose"))) action.mutate(which);
                }}
              >
                {t(actionKeys[which])}
              </button>
            ))}
        </div>
        <ErrorText error={action.error} />
      </div>
      <h2 className="font-semibold">{t("session.participants")}</h2>
      <ErrorText error={participants.error} />
      {participants.data?.items.length === 0 && <Empty>{t("session.emptyRoster")}</Empty>}
      <ul className="space-y-2">
        {participants.data?.items.map((row) => (
          <li key={row.id} className="card flex flex-wrap justify-between gap-2">
            <span>
              {row.fullName} ({row.username})
            </span>
            <span>{t(participantStatus[row.status])}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
