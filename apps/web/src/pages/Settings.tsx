import { type TranslationKey, applySchoolLanguage, t } from "@lokalcbt/shared";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { ErrorText, Field } from "../ui";

type SettingsValues = {
  tokenRotationMinutes: number;
  blockMultiDevice: boolean;
  forcePasswordChange: boolean;
  timezone: string;
  language?: string;
  allowed_user_agent_contains: string;
  suspiciousThreshold: number;
  maxMediaBytes: number;
  checkForUpdates: boolean;
};
const switches = [
  ["blockMultiDevice", "ops.singleDevice"],
  ["forcePasswordChange", "ops.studentPassword"],
  ["checkForUpdates", "ops.checkUpdates"],
] as const satisfies ReadonlyArray<readonly [keyof SettingsValues, TranslationKey]>;

function Form({
  values,
  server,
}: { values: SettingsValues; server: { port: number; activePort: number } }) {
  const [settings, setSettings] = useState(values);
  const [port, setPort] = useState(server.port);
  const [savedPort, setSavedPort] = useState(server.port);
  const save = useMutation({
    mutationFn: async () => {
      await api("/settings", { method: "PATCH", json: settings });
      if (port !== savedPort) {
        await api("/system/config", { method: "PATCH", json: { port } });
        setSavedPort(port);
      }
      applySchoolLanguage(settings.language);
    },
  });
  const change = <K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) =>
    setSettings((old) => ({ ...old, [key]: value }));
  return (
    <form
      className="card space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Field label={t("ops.port")}>
        <input
          className="input"
          type="number"
          min={1}
          max={65535}
          required
          value={port}
          onChange={(e) => setPort(Number(e.target.value))}
        />
      </Field>
      <p className="text-sm text-slate-600">{t("ops.portHelp", { port: server.activePort })}</p>
      <Field label={t("ops.rotation")}>
        <input
          className="input"
          type="number"
          min={1}
          max={1440}
          required
          value={settings.tokenRotationMinutes}
          onChange={(e) => change("tokenRotationMinutes", Number(e.target.value))}
        />
      </Field>
      <Field label={t("ops.timezone")}>
        <select
          className="input"
          value={settings.timezone}
          onChange={(e) => change("timezone", e.target.value)}
        >
          {["Asia/Jakarta", "Asia/Makassar", "Asia/Jayapura"].map((zone) => (
            <option key={zone}>{zone}</option>
          ))}
        </select>
      </Field>
      <Field label={t("ops.language")}>
        <select
          className="input"
          value={settings.language ?? "id"}
          onChange={(e) => change("language", e.target.value)}
        >
          <option value="id">Bahasa Indonesia</option>
          <option value="en">English</option>
        </select>
      </Field>
      <Field label={t("ops.userAgent")}>
        <input
          className="input"
          maxLength={300}
          value={settings.allowed_user_agent_contains}
          onChange={(e) => change("allowed_user_agent_contains", e.target.value)}
        />
      </Field>
      <Field label={t("ops.eventThreshold")}>
        <input
          className="input"
          type="number"
          required
          min={1}
          max={1000}
          value={settings.suspiciousThreshold}
          onChange={(e) => change("suspiciousThreshold", Number(e.target.value))}
        />
      </Field>
      <Field label={t("ops.mediaLimit")}>
        <input
          className="input"
          type="number"
          required
          step={0.25}
          min={0.25}
          max={20}
          value={settings.maxMediaBytes / 1048576}
          onChange={(e) => change("maxMediaBytes", Math.round(Number(e.target.value) * 1048576))}
        />
      </Field>
      {switches.map(([key, label]) => (
        <label className="block" key={key}>
          <input
            className="mr-2"
            type="checkbox"
            checked={settings[key]}
            onChange={(e) => change(key, e.target.checked)}
          />
          {t(label)}
        </label>
      ))}
      <ErrorText error={save.error} />
      {save.isSuccess && <output className="block">{t("ops.saved")}</output>}
      <button className="btn" type="submit" disabled={save.isPending}>
        {t("ops.save")}
      </button>
    </form>
  );
}

export function Settings() {
  const settings = useQuery({
    queryKey: ["operator-settings"],
    queryFn: () => api<SettingsValues>("/settings"),
  });
  const config = useQuery({
    queryKey: ["system-config"],
    queryFn: () => api<{ port: number; activePort: number }>("/system/config"),
  });
  return (
    <main className="space-y-4">
      <h1 className="text-xl font-bold">{t("ops.settings")}</h1>
      <ErrorText error={settings.error ?? config.error} />
      {settings.data && config.data && <Form values={settings.data} server={config.data} />}
    </main>
  );
}
