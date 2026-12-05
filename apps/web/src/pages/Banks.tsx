import { t } from "@lokalcbt/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { type Named, api } from "../api";
import { Empty, ErrorText } from "../ui";

type Bank = {
  id: string;
  name: string;
  questionCount: number;
  subjectId: string | null;
  packageSubject: { name: string } | null;
  gradeLevel: number | null;
};

export function Banks() {
  const qc = useQueryClient();
  const banks = useQuery({ queryKey: ["banks"], queryFn: () => api<{ items: Bank[] }>("/banks") });
  const subjects = useQuery({
    queryKey: ["/subjects"],
    queryFn: () => api<{ items: { id: string; name: string }[] }>("/subjects"),
  });
  const [name, setName] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [grade, setGrade] = useState("");
  const add = useMutation({
    mutationFn: () =>
      api("/banks", {
        json: { name, subjectId: subjectId || null, gradeLevel: grade ? Number(grade) : null },
      }),
    onSuccess: () => {
      setName("");
      qc.invalidateQueries({ queryKey: ["banks"] });
    },
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/banks/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["banks"] }),
  });
  const [packageFile, setPackageFile] = useState<File | null>(null);
  const importPackage = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.set("file", file);
      return api<{ id: string; imported: number }>("/banks/import-package", { form });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["banks"] }),
  });
  const subj = (id: string | null) =>
    subjects.data?.items.find((s: Named & { name: string }) => s.id === id)?.name ?? "-";
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold">{t("bank.title")}</h1>
      <form
        className="card flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <label className="flex-1">
          <span className="label">{t("bank.name")}</span>
          <input
            className="input"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          <span className="label">{t("bank.subject")}</span>
          <select
            className="input"
            value={subjectId}
            onChange={(e) => setSubjectId(e.target.value)}
          >
            <option value="">-</option>
            {subjects.data?.items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="w-28">
          <span className="label">{t("bank.grade")}</span>
          <input
            className="input"
            type="number"
            min={1}
            max={13}
            value={grade}
            onChange={(e) => setGrade(e.target.value)}
          />
        </label>
        <button type="submit" className="btn">
          {t("bank.create")}
        </button>
      </form>
      <form
        className="card flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (packageFile) importPackage.mutate(packageFile);
        }}
      >
        <label className="min-w-0 max-w-full">
          <span className="label">{t("bank.importPackage")}</span>
          <input
            type="file"
            accept=".lokalcbt"
            className="block w-full"
            onChange={(e) => {
              setPackageFile(e.target.files?.[0] ?? null);
              importPackage.reset();
            }}
          />
        </label>
        <button
          type="submit"
          className="btn"
          disabled={!packageFile || importPackage.isPending || importPackage.isSuccess}
        >
          {t("bank.openPackage")}
        </button>
        {importPackage.data && (
          <Link className="underline" to="/bank/$id" params={{ id: importPackage.data.id }}>
            {t("bank.importedPackage", { count: importPackage.data.imported })}
          </Link>
        )}
      </form>
      <ErrorText error={add.error ?? del.error ?? importPackage.error} />
      {banks.data?.items.length === 0 && <Empty>{t("bank.empty")}</Empty>}
      <ul className="grid gap-3 sm:grid-cols-2">
        {banks.data?.items.map((b) => (
          <li key={b.id} className="card flex items-center justify-between gap-2">
            <Link to="/bank/$id" params={{ id: b.id }} className="flex-1 text-blue-700">
              <b className="block underline">{b.name}</b>
              <span className="text-sm text-slate-600">
                {b.subjectId ? subj(b.subjectId) : (b.packageSubject?.name ?? "-")} ·{" "}
                {t("bank.questionCount", { count: b.questionCount })}
              </span>
            </Link>
            <button
              type="button"
              className="btn-danger"
              onClick={() => confirm(t("bank.deleteConfirm", { name: b.name })) && del.mutate(b.id)}
            >
              {t("common.delete")}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
