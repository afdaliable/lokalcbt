import { t } from "@lokalcbt/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { LanguagePicker } from "../LanguagePicker";
import { api } from "../api";
import { ErrorText, Field } from "../ui";

export function Setup() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [f, setF] = useState({
    schoolName: "",
    npsn: "",
    level: "SMA",
    adminUsername: "admin",
    adminPassword: "",
    timezone: "Asia/Jakarta",
  });
  const [logo, setLogo] = useState<string | undefined>();
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });
  const m = useMutation({
    mutationFn: () => api("/setup", { json: { ...f, logoDataUrl: logo } }),
    onSuccess: () => {
      qc.invalidateQueries();
      nav({ to: "/" });
    },
  });
  const onLogo = (file?: File) => {
    if (!file) return;
    const r = new FileReader();
    r.onload = () => setLogo(String(r.result));
    r.readAsDataURL(file);
  };
  return (
    <main className="mx-auto max-w-lg p-4">
      <h1 className="mb-1 text-2xl font-bold">{t("setup.welcome")}</h1>
      <p className="mb-4 text-slate-600">{t("setup.description")}</p>
      <form
        className="card space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label={t("setup.school")}>
          <input className="input" required value={f.schoolName} onChange={set("schoolName")} />
        </Field>
        <Field label={t("setup.npsn")}>
          <input className="input" value={f.npsn} onChange={set("npsn")} />
        </Field>
        <Field label={t("setup.level")}>
          <select className="input" value={f.level} onChange={set("level")}>
            {["SD", "SMP", "SMA", "SMK", "MA", "Kursus"].map((l) => (
              <option key={l}>{l}</option>
            ))}
          </select>
        </Field>
        <Field label={t("setup.logo")}>
          <input
            type="file"
            className="max-w-full"
            accept="image/png,image/jpeg"
            onChange={(e) => onLogo(e.target.files?.[0])}
          />
        </Field>
        <Field label={t("setup.adminName")}>
          <input
            className="input"
            required
            minLength={3}
            value={f.adminUsername}
            onChange={set("adminUsername")}
          />
        </Field>
        <Field label={t("setup.adminPassword")}>
          <input
            className="input"
            type="password"
            required
            minLength={8}
            value={f.adminPassword}
            onChange={set("adminPassword")}
          />
        </Field>
        <Field label={t("ops.timezone")}>
          <select className="input" value={f.timezone} onChange={set("timezone")}>
            <option value="Asia/Jakarta">WIB (Asia/Jakarta)</option>
            <option value="Asia/Makassar">WITA (Asia/Makassar)</option>
            <option value="Asia/Jayapura">WIT (Asia/Jayapura)</option>
          </select>
        </Field>
        <ErrorText error={m.error} />
        <button type="submit" className="btn w-full" disabled={m.isPending}>
          {t(m.isPending ? "setup.saving" : "setup.install")}
        </button>
      </form>
      <LanguagePicker />
    </main>
  );
}
