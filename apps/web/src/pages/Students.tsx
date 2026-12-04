import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { type Named, api } from "../api";
import { Empty, ErrorText } from "../ui";

type Row = {
  row: number;
  name: string;
  className: string;
  username: string;
  status: string;
  errors: { col: string; message: string }[];
};
type Preview = {
  rows: Row[];
  summary: { total: number; valid: number; error: number; duplicate: number };
};
type User = {
  id: string;
  fullName: string;
  username: string;
  classId: string | null;
  gender: string | null;
  hasInitialPassword: boolean;
};

export function Students() {
  const qc = useQueryClient();
  const [classId, setClassId] = useState("");
  const [q, setQ] = useState("");
  const classes = useQuery({
    queryKey: ["/classes"],
    queryFn: () => api<{ items: Named[] }>("/classes"),
  });
  const users = useQuery({
    queryKey: ["students", classId, q],
    queryFn: () =>
      api<{ items: User[]; total: number }>(
        `/users?role=student&limit=200&classId=${classId}&q=${encodeURIComponent(q)}`,
      ),
  });
  const [file, setFile] = useState<File | null>(null);
  const form = () => {
    const f = new FormData();
    if (file) f.set("file", file);
    return f;
  };
  const preview = useMutation({
    mutationFn: () => api<Preview>("/users/import/preview", { form: form() }),
  });
  const commit = useMutation({
    mutationFn: () =>
      api<{ imported: number; skipped: number }>("/users/import/commit", { form: form() }),
    onSuccess: () => {
      preview.reset();
      setFile(null);
      qc.invalidateQueries();
    },
  });
  const className = (id: string | null) =>
    classes.data?.items.find((c) => c.id === id)?.name ?? "-";
  const resetPw = useMutation({
    mutationFn: () => api<{ count: number }>("/users/reset-passwords", { json: { classId } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["students"] }),
  });

  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold">Siswa</h1>
      <div className="card space-y-3">
        <h2 className="font-semibold">Import dari Excel</h2>
        <p className="text-sm text-slate-600">
          Gunakan{" "}
          <a className="text-blue-700 underline" href="/api/users/import/template">
            template Excel
          </a>
          . Kelas yang belum ada dibuat otomatis.
        </p>
        <input
          type="file"
          accept=".xlsx"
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
        <ErrorText error={preview.error ?? commit.error} />
        {commit.data && (
          <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
            {commit.data.imported} siswa diimport, {commit.data.skipped} baris dilewati.
          </p>
        )}
        {preview.data && (
          <div className="space-y-2">
            <p className="text-sm">
              Total {preview.data.summary.total} · Valid <b>{preview.data.summary.valid}</b> · Error{" "}
              {preview.data.summary.error} · Duplikat {preview.data.summary.duplicate}
            </p>
            <div className="max-h-80 overflow-auto rounded border">
              <table className="w-full text-left text-sm">
                <thead className="sticky top-0 bg-slate-100">
                  <tr>
                    <th className="px-2 py-1">Baris</th>
                    <th className="px-2 py-1">Nama</th>
                    <th className="px-2 py-1">Kelas</th>
                    <th className="px-2 py-1">Username</th>
                    <th className="px-2 py-1">Keterangan</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.data.rows.map((r) => (
                    <tr key={r.row} className={r.status === "valid" ? "" : "bg-red-50"}>
                      <td className="px-2 py-1">{r.row}</td>
                      <td className="px-2 py-1">{r.name}</td>
                      <td className="px-2 py-1">{r.className}</td>
                      <td className="px-2 py-1">{r.username}</td>
                      <td className="px-2 py-1 text-red-800">
                        {r.errors.map((e) => `${e.col}: ${e.message}`).join("; ")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <button
              type="button"
              className="btn"
              disabled={preview.data.summary.valid === 0 || commit.isPending}
              onClick={() => commit.mutate()}
            >
              Import {preview.data.summary.valid} baris valid
            </button>
          </div>
        )}
      </div>

      <div className="card flex flex-wrap items-end gap-3">
        <label className="flex-1">
          <span className="label">Kelas</span>
          <select className="input" value={classId} onChange={(e) => setClassId(e.target.value)}>
            <option value="">Semua</option>
            {classes.data?.items.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex-1">
          <span className="label">Cari</span>
          <input
            className="input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Nama / username / NIS"
          />
        </label>
        <a
          className="btn"
          href={`/api/users/cards?classId=${classId}`}
          target="_blank"
          rel="noreferrer"
        >
          Cetak kartu
        </a>
        <button
          type="button"
          className="btn-ghost"
          disabled={!classId || resetPw.isPending}
          onClick={() =>
            confirm("Reset password semua siswa di kelas ini? Password lama tidak berlaku lagi.") &&
            resetPw.mutate()
          }
        >
          Reset password kelas
        </button>
      </div>
      <ErrorText error={resetPw.error} />
      {users.data && users.data.items.length === 0 && (
        <Empty>Belum ada siswa. Import dari Excel di atas.</Empty>
      )}
      {users.data && users.data.items.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <p className="px-3 pt-2 text-sm text-slate-600">{users.data.total} siswa</p>
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-100">
              <tr>
                <th className="px-3 py-2">Nama</th>
                <th className="px-3 py-2">Kelas</th>
                <th className="px-3 py-2">Username</th>
                <th className="px-3 py-2">L/P</th>
              </tr>
            </thead>
            <tbody>
              {users.data.items.map((u) => (
                <tr key={u.id} className="border-t">
                  <td className="px-3 py-2">{u.fullName}</td>
                  <td className="px-3 py-2">{className(u.classId)}</td>
                  <td className="px-3 py-2">{u.username}</td>
                  <td className="px-3 py-2">{u.gender ?? "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
