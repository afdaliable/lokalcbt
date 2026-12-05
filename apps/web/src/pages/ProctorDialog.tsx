import { t } from "@lokalcbt/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { ErrorText, Field } from "../ui";

export const actionLabels = {
  "add-time-all": "proctor.addTimeAll",
  "reset-login": "proctor.reset",
  "add-time": "proctor.addTime",
  "force-submit": "proctor.force",
  block: "proctor.block",
  unblock: "proctor.unblock",
  message: "proctor.message",
  log: "proctor.log",
  minutes: "proctor.minutes",
} as const;
export type MonitorPrompt = {
  kind: keyof typeof actionLabels;
  participant?: { id: string; name: string };
};
const confirmations = {
  "reset-login": "proctor.confirmReset",
  "force-submit": "proctor.confirmForce",
  block: "proctor.confirmBlock",
  unblock: "proctor.confirmUnblock",
} as const;
const eventLabels = {
  blur: "proctor.blur",
  android_exit: "proctor.androidExit",
  fullscreen_exit: "proctor.fullscreenExit",
  visibilitychange: "proctor.visibility",
  copy: "proctor.copy",
  paste: "proctor.paste",
  contextmenu: "proctor.contextMenu",
} as const;

type Minutes = { supervisorName: string; notes: string; present: number; absent: number };
type EventLog = { id: string; type: string; serverTs: number; payloadJson: string | null };

export function MonitorDialog({
  path,
  prompt,
  roomId,
  roomName,
  onClose,
  onSuccess,
}: {
  path: string;
  prompt: MonitorPrompt;
  roomId: string | null;
  roomName: string | null;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { kind, participant } = prompt;
  const dialog = useRef<HTMLDialogElement>(null);
  const [minutes, setMinutes] = useState("5");
  const [message, setMessage] = useState("");
  const [minutesDraft, setMinutesDraft] = useState<Pick<Minutes, "supervisorName" | "notes">>();
  const [saved, setSaved] = useState(false);
  const participantPath = `${path}/participants/${participant?.id}`;
  const attendance = useQuery({
    queryKey: ["minutes", path],
    queryFn: () => api<Minutes>(`${path}/minutes`),
    enabled: kind === "minutes",
  });
  const events = useQuery({
    queryKey: ["proctor-events", participantPath],
    queryFn: () => api<{ items: EventLog[] }>(`${participantPath}/events`),
    enabled: kind === "log",
  });
  const form = useMutation({
    mutationFn: async () => {
      if (kind === "minutes")
        return api<Minutes>(`${path}/minutes`, { json: minutesDraft ?? attendance.data });
      if (kind === "message") {
        return api(`${path}/message`, { json: { text: message, participantId: participant?.id } });
      }
      if (kind === "add-time-all") {
        return api(`${path}/participants/add-time-all`, {
          json: { minutes: Number(minutes), roomId: roomId ?? undefined },
        });
      }
      return api(`${participantPath}/${kind}`, {
        method: "POST",
        json: kind === "add-time" ? { minutes: Number(minutes) } : undefined,
      });
    },
    onSuccess: () => {
      if (kind === "minutes") {
        setSaved(true);
        void attendance.refetch();
      } else onSuccess();
    },
  });

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  const draft = minutesDraft ?? attendance.data;
  const confirmText = confirmations[kind as keyof typeof confirmations];
  return (
    <dialog
      ref={dialog}
      onClose={onClose}
      aria-labelledby="monitor-dialog-title"
      className="m-auto max-h-[90vh] w-[min(32rem,calc(100%-2rem))] rounded-lg border border-slate-300 p-4 shadow-xl backdrop:bg-slate-950/45"
    >
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          form.mutate();
        }}
      >
        <h2 id="monitor-dialog-title" className="text-lg font-bold">
          {t(actionLabels[kind])}
        </h2>
        {participant && <p>{t("proctor.forParticipant", { name: participant.name })}</p>}
        {confirmText && <p>{t(confirmText)}</p>}
        {kind === "add-time-all" && (
          <p>{t("proctor.bulkRoom", { room: roomName ?? t("proctor.wholeSession") })}</p>
        )}
        {(kind === "add-time-all" || kind === "add-time") && (
          <>
            <div className="flex flex-wrap gap-2">
              {[5, 10, 15].map((preset) => (
                <button
                  key={preset}
                  className="btn-ghost"
                  type="button"
                  onClick={() => setMinutes(String(preset))}
                >
                  {t("proctor.minutePreset", { minutes: preset })}
                </button>
              ))}
            </div>
            <Field label={t("proctor.minutesCount")}>
              <input
                className="input"
                type="number"
                min="1"
                max="1440"
                required
                value={minutes}
                onChange={(event) => setMinutes(event.target.value)}
              />
            </Field>
          </>
        )}
        {kind === "message" && (
          <Field label={t("proctor.messageText")}>
            <textarea
              className="input min-h-24"
              required
              maxLength={1000}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
          </Field>
        )}
        {kind === "log" &&
          (events.isPending ? (
            <p>{t("common.loading")}</p>
          ) : events.data?.items.length ? (
            <ul className="divide-y divide-slate-200">
              {events.data.items.map((item) => (
                <li key={item.id} className="py-2">
                  <time dateTime={new Date(item.serverTs).toISOString()}>
                    {new Date(item.serverTs).toLocaleString("id-ID")}
                  </time>
                  {" · "}
                  {Object.hasOwn(eventLabels, item.type)
                    ? t(eventLabels[item.type as keyof typeof eventLabels])
                    : item.type}
                </li>
              ))}
            </ul>
          ) : (
            !events.error && <p>{t("proctor.noEvents")}</p>
          ))}
        {kind === "minutes" &&
          (attendance.isPending ? (
            <p>{t("common.loading")}</p>
          ) : (
            draft &&
            attendance.data && (
              <>
                <p>
                  {t("proctor.attendance", {
                    present: attendance.data.present,
                    absent: attendance.data.absent,
                  })}
                </p>
                <Field label={t("proctor.supervisor")}>
                  <input
                    className="input"
                    maxLength={200}
                    required
                    value={draft.supervisorName}
                    onChange={(event) => {
                      setSaved(false);
                      setMinutesDraft({ ...draft, supervisorName: event.target.value });
                    }}
                  />
                </Field>
                <Field label={t("proctor.notes")}>
                  <textarea
                    className="input min-h-24"
                    maxLength={10_000}
                    value={draft.notes}
                    onChange={(event) => {
                      setSaved(false);
                      setMinutesDraft({ ...draft, notes: event.target.value });
                    }}
                  />
                </Field>
                {saved && <output className="block">{t("proctor.saved")}</output>}
                <a
                  className="btn-ghost"
                  href={`/api${path}/minutes/print`}
                  target="_blank"
                  rel="noreferrer"
                >
                  {t("proctor.print")}
                </a>
              </>
            )
          ))}
        <ErrorText
          error={
            form.error ??
            (kind === "minutes" ? attendance.error : kind === "log" ? events.error : null)
          }
        />
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-ghost" onClick={() => dialog.current?.close()}>
            {t(kind === "log" ? "proctor.close" : "proctor.cancel")}
          </button>
          {kind !== "log" && (
            <button
              type="submit"
              className={kind === "force-submit" || kind === "block" ? "btn-danger" : "btn"}
              disabled={form.isPending || (kind === "minutes" && !draft)}
            >
              {t(kind === "minutes" ? "proctor.save" : "proctor.confirm")}
            </button>
          )}
        </div>
      </form>
    </dialog>
  );
}
