import { t } from "@lokalcbt/shared";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { ErrorText, Field } from "../ui";

export function ChangePassword() {
  const qc = useQueryClient();
  const [oldPassword, setOld] = useState("");
  const [newPassword, setNew] = useState("");
  const mutation = useMutation({
    mutationFn: () => api("/auth/change-password", { json: { oldPassword, newPassword } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me"] }),
  });
  return (
    <main className="mx-auto max-w-sm p-4">
      <h1 className="mb-3 text-xl font-bold">{t("ops.changePassword")}</h1>
      <p className="mb-4">{t("ops.passwordRequired")}</p>
      <form
        className="card space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          mutation.mutate();
        }}
      >
        <Field label={t("ops.oldPassword")}>
          <input
            className="input"
            type="password"
            autoComplete="current-password"
            required
            value={oldPassword}
            onChange={(e) => setOld(e.target.value)}
          />
        </Field>
        <Field label={t("ops.newPassword")}>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            value={newPassword}
            onChange={(e) => setNew(e.target.value)}
          />
        </Field>
        <ErrorText error={mutation.error} />
        <button type="submit" className="btn" disabled={mutation.isPending}>
          {t("ops.save")}
        </button>
        <button
          className="btn-ghost"
          type="button"
          onClick={async () => {
            await api("/auth/logout", { method: "POST" });
            qc.clear();
            location.reload();
          }}
        >
          {t("ops.logout")}
        </button>
      </form>
    </main>
  );
}
