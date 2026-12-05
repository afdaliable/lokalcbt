import { QUESTION_TYPES, type QuestionType, TYPE_LABEL, t } from "@lokalcbt/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useCallback, useState } from "react";
import { api } from "../api";
import { Md } from "../bank/Md";
import { Empty, ErrorText } from "../ui";

type Q = {
  id: string;
  type: QuestionType;
  stemMd: string;
  tags: string[];
  defaultPoints: number;
  stimulusId: string | null;
};
type Stim = { id: string; title: string; contentMd: string };
type Preview = {
  rows: {
    key: number;
    sheet: string;
    row: number;
    type: string;
    stem: string;
    stimulus?: string;
    errors: string[];
    status: string;
  }[];
  warnings: string[];
  images?: Record<string, string>;
  summary: { total: number; valid: number; error: number };
};

export function BankDetail({ id }: { id: string }) {
  const qc = useQueryClient();
  const [type, setType] = useState("");
  const [tag, setTag] = useState("");
  const [q, setQ] = useState("");
  const [archived, setArchived] = useState(false);
  const ordered = !archived && !type && !tag && !q;
  const list = useQuery({
    queryKey: ["questions", id, type, tag, q, archived],
    queryFn: () =>
      api<{ items: Q[] }>(
        `/banks/${id}/questions?${new URLSearchParams({ type, tag, q, archived: String(archived) })}`,
      ),
  });
  const tags = useQuery({
    queryKey: ["tags", id, archived],
    queryFn: () =>
      api<{ items: { tag: string; n: number }[] }>(`/banks/${id}/tags?archived=${archived}`),
  });
  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["questions", id] }),
      qc.invalidateQueries({ queryKey: ["tags", id] }),
    ]);
  const organize = useMutation({
    mutationFn: ({
      qid,
      action,
      direction,
    }: { qid: string; action: "archive" | "restore" | "move"; direction?: "up" | "down" }) =>
      api(`/banks/${id}/questions/${qid}/${action}`, {
        method: "POST",
        json: direction ? { direction } : undefined,
      }),
    onSuccess: refresh,
  });
  const del = useMutation({
    mutationFn: (qid: string) => api(`/banks/${id}/questions/${qid}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  const dup = useMutation({
    mutationFn: (qid: string) => api(`/banks/${id}/questions/${qid}/duplicate`, { method: "POST" }),
    onSuccess: refresh,
  });

  const [file, setFile] = useState<File | null>(null);
  const form = () => {
    const f = new FormData();
    if (file) f.set("file", file);
    return f;
  };
  const preview = useMutation({
    mutationFn: () => api<Preview>(`/banks/${id}/import/preview`, { form: form() }),
  });
  const previewImages = preview.data?.images;
  const previewMediaUrl = useCallback(
    (id: string) => previewImages?.[id] ?? `/media/${id}`,
    [previewImages],
  );
  const commit = useMutation({
    mutationFn: () =>
      api<{ imported: number; skipped: number }>(`/banks/${id}/import/commit`, { form: form() }),
    onSuccess: () => {
      preview.reset();
      setFile(null);
      qc.invalidateQueries();
    },
  });

  const stims = useQuery({
    queryKey: ["stimuli", id],
    queryFn: () => api<{ items: Stim[] }>(`/banks/${id}/stimuli`),
  });
  const [st, setSt] = useState({ title: "", contentMd: "" });
  const addStim = useMutation({
    mutationFn: () => api(`/banks/${id}/stimuli`, { json: st }),
    onSuccess: () => {
      setSt({ title: "", contentMd: "" });
      qc.invalidateQueries({ queryKey: ["stimuli", id] });
    },
  });
  const delStim = useMutation({
    mutationFn: (sid: string) => api(`/banks/${id}/stimuli/${sid}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["stimuli", id] });
      refresh();
    },
  });

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link to="/bank" className="text-blue-700 underline">
          ← Bank soal
        </Link>
        <h1 className="flex-1 text-xl font-bold">Soal</h1>
        <Link to="/bank/$id/soal/$qid" params={{ id, qid: "baru" }} className="btn">
          + Soal baru
        </Link>
        <a className="btn-ghost" href={`/api/banks/${id}/export`}>
          Export Excel (ZIP)
        </a>
        <a className="btn-ghost" href={`/api/banks/${id}/export-package`}>
          {t("bank.exportPackage")}
        </a>
      </div>

      <div className="card flex flex-wrap items-end gap-3">
        <label>
          <span className="label">Tipe</span>
          <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">Semua</option>
            {QUESTION_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="label">Tag</span>
          <select className="input" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">Semua</option>
            {tags.data?.items.map((t) => (
              <option key={t.tag} value={t.tag}>
                {t.tag} ({t.n})
              </option>
            ))}
          </select>
        </label>
        <label className="basis-full sm:min-w-32 sm:flex-1">
          <span className="label">Cari</span>
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} />
        </label>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={archived}
            onChange={(e) => {
              setArchived(e.target.checked);
              setTag("");
            }}
          />
          {t("bank.showArchived")}
        </label>
      </div>
      <ErrorText error={list.error ?? tags.error ?? organize.error ?? del.error ?? dup.error} />
      {!archived && !ordered && <p className="text-sm text-slate-600">{t("bank.clearFilters")}</p>}
      {list.data?.items.length === 0 &&
        (archived ? (
          <Empty>{t("bank.emptyArchive")}</Empty>
        ) : (
          <Empty>Belum ada soal. Klik “+ Soal baru” atau import dari Excel di bawah.</Empty>
        ))}
      <ol className="space-y-2">
        {list.data?.items.map((it, i) => (
          <li key={it.id} className="card grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3">
            <span className="w-8 text-sm font-semibold text-slate-500">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="mb-1 flex flex-wrap gap-1 text-xs">
                <span className="rounded bg-blue-100 px-2 py-0.5 text-blue-900">
                  {TYPE_LABEL[it.type]}
                </span>
                <span className="rounded bg-slate-100 px-2 py-0.5">{it.defaultPoints} poin</span>
                {it.tags.map((t) => (
                  <span key={t} className="rounded bg-amber-100 px-2 py-0.5">
                    {t}
                  </span>
                ))}
              </div>
              <div className="line-clamp-3 max-h-24 overflow-hidden text-sm">
                <Md text={it.stemMd} />
              </div>
            </div>
            <div className="col-start-2 flex flex-wrap gap-1">
              <button
                type="button"
                className="btn-ghost"
                disabled={organize.isPending}
                onClick={() =>
                  organize.mutate({ qid: it.id, action: archived ? "restore" : "archive" })
                }
              >
                {t(archived ? "bank.restore" : "bank.archive")}
              </button>
              {ordered &&
                (["up", "down"] as const).map((direction) => (
                  <button
                    key={direction}
                    type="button"
                    className="btn-ghost"
                    disabled={
                      organize.isPending ||
                      (direction === "up" ? i === 0 : i === list.data.items.length - 1)
                    }
                    onClick={() => organize.mutate({ qid: it.id, action: "move", direction })}
                  >
                    {t(direction === "up" ? "common.up" : "common.down")}
                  </button>
                ))}
              {!archived && (
                <>
                  <Link to="/bank/$id/soal/$qid" params={{ id, qid: it.id }} className="btn-ghost">
                    Ubah
                  </Link>
                  <button type="button" className="btn-ghost" onClick={() => dup.mutate(it.id)}>
                    Duplikat
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => confirm("Hapus soal ini?") && del.mutate(it.id)}
                  >
                    Hapus
                  </button>
                </>
              )}
            </div>
          </li>
        ))}
      </ol>

      <div className="card space-y-3">
        <h2 className="font-semibold">{t("bank.importFiles")}</h2>
        <p className="text-sm text-slate-600">
          Unggah <b>.xlsx</b>, atau <b>.zip</b> berisi <code>soal.xlsx</code> dan folder{" "}
          <code>media/</code>. Satu sheet per tipe soal; gunakan hasil Export sebagai contoh format.
        </p>
        <p className="text-sm text-slate-600">{t("bank.wordHelp")}</p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            className="max-w-full"
            type="file"
            accept=".xlsx,.zip,.docx"
            aria-label={t("bank.importFile")}
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              preview.reset();
            }}
          />
          <button
            type="button"
            className="btn"
            disabled={!file || preview.isPending}
            onClick={() => preview.mutate()}
          >
            Pratinjau
          </button>
        </div>
        <ErrorText error={preview.error ?? commit.error} />
        {commit.data && (
          <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
            {commit.data.imported} soal diimport, {commit.data.skipped} dilewati.
          </p>
        )}
        {preview.data && (
          <div className="space-y-2">
            <p className="text-sm">
              Total {preview.data.summary.total} · Valid <b>{preview.data.summary.valid}</b> · Error{" "}
              {preview.data.summary.error}
            </p>
            {preview.data.warnings.map((w) => (
              <p key={w} className="text-sm text-red-800">
                {w}
              </p>
            ))}
            <div className="max-h-72 overflow-y-auto rounded border text-sm">
              <div
                aria-hidden="true"
                className="sticky top-0 z-10 hidden grid-cols-[6rem_3rem_minmax(0,2fr)_minmax(0,1fr)] gap-2 bg-slate-100 px-2 py-1 font-semibold sm:grid"
              >
                <span>Sheet</span>
                <span>Baris</span>
                <span>Soal</span>
                <span>Masalah</span>
              </div>
              <ul aria-label="Pratinjau impor" className="divide-y [overflow-wrap:anywhere]">
                {preview.data.rows.map((r) => (
                  <li
                    key={r.key}
                    className={`grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 px-2 py-2 sm:grid-cols-[6rem_3rem_minmax(0,2fr)_minmax(0,1fr)] ${r.status === "valid" ? "" : "bg-red-50"}`}
                  >
                    <span>{r.sheet}</span>
                    <span>
                      <span className="sm:sr-only">Baris </span>
                      {r.row}
                    </span>
                    <div className="col-span-2 min-w-0 sm:col-span-1">
                      {previewImages ? (
                        <>
                          {r.stimulus && (
                            <Md
                              text={r.stimulus}
                              className="mb-2 overflow-x-auto rounded bg-slate-100 p-2"
                              mediaUrl={previewMediaUrl}
                            />
                          )}
                          <Md
                            text={r.stem}
                            className="overflow-x-auto"
                            mediaUrl={previewMediaUrl}
                          />
                        </>
                      ) : (
                        r.stem
                      )}
                    </div>
                    {r.errors.length > 0 && (
                      <p className="col-span-2 text-red-800 sm:col-span-1">
                        <span className="font-semibold sm:sr-only">Masalah: </span>
                        {r.errors.join("; ")}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </div>
            <button
              type="button"
              className="btn"
              disabled={preview.data.summary.valid === 0 || commit.isPending}
              onClick={() => commit.mutate()}
            >
              Import {preview.data.summary.valid} soal valid
            </button>
          </div>
        )}
      </div>

      <div className="card space-y-3">
        <h2 className="font-semibold">Stimulus (teks bacaan bersama)</h2>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            addStim.mutate();
          }}
        >
          <input
            className="input"
            required
            placeholder="Judul"
            value={st.title}
            onChange={(e) => setSt({ ...st, title: e.target.value })}
          />
          <textarea
            className="input min-h-24 py-2"
            required
            placeholder="Isi teks bacaan (Markdown)"
            value={st.contentMd}
            onChange={(e) => setSt({ ...st, contentMd: e.target.value })}
          />
          <button type="submit" className="btn">
            Tambah stimulus
          </button>
        </form>
        <ErrorText error={addStim.error ?? delStim.error} />
        <ul className="space-y-1">
          {stims.data?.items.map((s) => (
            <li
              key={s.id}
              className="flex items-center justify-between rounded border px-3 py-2 text-sm"
            >
              <span>{s.title}</span>
              <button
                type="button"
                className="btn-danger"
                onClick={() =>
                  confirm("Hapus stimulus? Soal terkait dilepas dari stimulus.") &&
                  delStim.mutate(s.id)
                }
              >
                Hapus
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
