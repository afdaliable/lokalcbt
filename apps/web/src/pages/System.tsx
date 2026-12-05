import { t } from "@lokalcbt/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../api";
import { ErrorText, Field } from "../ui";

type Info = {
  version: string;
  uptime: number;
  connections: number;
  dbBytes: number;
  diskFree: number | null;
  cpu: { cores: number; model: string };
  ram: { total: number; free: number; process: number };
  openSessions: boolean;
  activeParticipants: number;
};
type Backup = { file: string; zip: string | null; size: number; createdAt: number };
type Lan = { ips: string[]; port: number; url: string };

const formatBytes = (bytes: number | null) =>
  bytes === null
    ? "—"
    : `${(bytes / 1048576).toLocaleString("id-ID", { maximumFractionDigits: 1 })} MB`;

export function System() {
  const qc = useQueryClient();
  const [restarting, setRestarting] = useState(false);
  const info = useQuery({
    queryKey: ["system-info"],
    queryFn: () => api<Info>("/system/info"),
    enabled: !restarting,
    refetchInterval: 5000,
  });
  const lan = useQuery({
    queryKey: ["system-lan"],
    queryFn: () => api<Lan>("/system/lan"),
    enabled: !restarting,
  });
  const backups = useQuery({
    queryKey: ["system-backups"],
    queryFn: () => api<{ items: Backup[] }>("/system/backups"),
    enabled: !restarting,
  });
  const [file, setFile] = useState<File>();
  const [confirm, setConfirm] = useState("");
  const [force, setForce] = useState(false);
  const backup = useMutation({
    mutationFn: () => api("/system/backup", { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["system-backups"] }),
  });
  const restore = useMutation({
    mutationFn: () => {
      if (!file) throw new Error(t("ops.pickBackup"));
      const form = new FormData();
      form.set("file", file);
      form.set("confirm", confirm);
      if (force && info.data?.openSessions)
        form.set("activeParticipants", String(info.data.activeParticipants));
      return api("/system/restore", { form });
    },
    onSuccess: () => setRestarting(true),
  });
  useEffect(() => {
    if (!restarting) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function checkHealth() {
      const healthy = await fetch("/api/health", {
        cache: "no-store",
        signal: controller.signal,
      }).then(
        (response) => response.ok,
        () => false,
      );
      if (controller.signal.aborted) return;
      if (healthy) window.location.reload();
      else timer = setTimeout(checkHealth, 1000);
    }
    void checkHealth();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [restarting]);
  const metrics = info.data
    ? [
        [t("ops.version"), info.data.version],
        [t("ops.uptime"), t("ops.minutes", { value: Math.floor(info.data.uptime / 60) })],
        [t("ops.connections"), info.data.connections],
        [t("ops.database"), formatBytes(info.data.dbBytes)],
        [t("ops.disk"), formatBytes(info.data.diskFree)],
        ["CPU", `${info.data.cpu.cores} · ${info.data.cpu.model}`],
        [t("ops.ram"), `${formatBytes(info.data.ram.free)} / ${formatBytes(info.data.ram.total)}`],
        [t("ops.ramProcess"), formatBytes(info.data.ram.process)],
      ]
    : [];
  return (
    <main className="space-y-4">
      <h1 className="text-xl font-bold print:hidden">{t("ops.system")}</h1>
      <section className="card space-y-2">
        <h2 className="font-bold">{t("ops.studentAddress")}</h2>
        {!restarting && <ErrorText error={lan.error} />}
        {lan.data && (
          <>
            <img className="size-40 bg-white p-2" src="/api/system/lan/qr.svg" alt={t("ops.qr")} />
            <ul className="space-y-1">
              {(lan.data.ips.length
                ? lan.data.ips.map((ip) => `http://${ip}:${lan.data.port}/ujian/`)
                : [lan.data.url]
              ).map((url) => (
                <li key={url}>
                  <a className="break-all text-blue-700 underline" href={url}>
                    {url}
                  </a>
                </li>
              ))}
            </ul>
            <p className="text-sm text-slate-600">{t("ops.networkHelp")}</p>
            <button type="button" className="btn-ghost print:hidden" onClick={() => window.print()}>
              {t("ops.print")}
            </button>
          </>
        )}
      </section>
      <section className="card print:hidden">
        <h2 className="font-bold">{t("ops.info")}</h2>
        {!restarting && <ErrorText error={info.error} />}
        <dl className="mt-2 grid grid-cols-2 gap-2">
          {metrics.map(([label, value]) => (
            <div key={label}>
              <dt className="text-sm text-slate-600">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="card space-y-2 print:hidden">
        <h2 className="font-bold">{t("ops.backups")}</h2>
        <button
          type="button"
          className="btn"
          disabled={backup.isPending || restarting}
          onClick={() => backup.mutate()}
        >
          {t("ops.backupNow")}
        </button>
        {!restarting && <ErrorText error={backup.error ?? backups.error} />}
        {backups.data?.items.length === 0 && <p>{t("ops.noBackups")}</p>}
        <ul className="space-y-2">
          {backups.data?.items.map((item) => (
            <li key={item.file} className="flex flex-wrap gap-3">
              <span>
                {new Date(item.createdAt).toLocaleString("id-ID")} · {formatBytes(item.size)}
              </span>
              <a className="text-blue-700 underline" href={`/api/system/backups/${item.file}`}>
                {t("ops.downloadDb")}
              </a>
              {item.zip && (
                <a className="text-blue-700 underline" href={`/api/system/backups/${item.zip}`}>
                  {t("ops.downloadZip")}
                </a>
              )}
            </li>
          ))}
        </ul>
      </section>
      <form
        className="card space-y-3 print:hidden"
        onSubmit={(e) => {
          e.preventDefault();
          if (window.confirm(t("ops.restoreConfirm"))) restore.mutate();
        }}
      >
        <h2 className="font-bold">{t("ops.restore")}</h2>
        <p>{t("ops.restoreWarning")}</p>
        <Field label={t("ops.pickBackup")}>
          <input
            className="block w-full"
            type="file"
            accept=".zip,.db"
            required
            onChange={(e) => setFile(e.target.files?.[0])}
          />
        </Field>
        <Field label={t("ops.typeRestore")}>
          <input
            className="input"
            required
            autoComplete="off"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </Field>
        {info.data?.openSessions && (
          <label className="block font-semibold text-red-800">
            <input
              className="mr-2"
              type="checkbox"
              checked={force}
              onChange={(e) => setForce(e.target.checked)}
            />
            {t("ops.activeWarning", { value: info.data.activeParticipants })}
          </label>
        )}
        <ErrorText error={restore.error} />
        {restarting && <output className="block">{t("ops.restarting")}</output>}
        <button
          className="btn"
          type="submit"
          disabled={
            !file ||
            confirm !== "RESTORE" ||
            !info.data ||
            (info.data.openSessions && !force) ||
            restore.isPending ||
            restarting
          }
        >
          {t("ops.restore")}
        </button>
      </form>
    </main>
  );
}
