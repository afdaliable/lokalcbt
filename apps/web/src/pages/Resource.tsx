import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { Empty, ErrorText } from "../ui";

type Col = { key: string; label: string; type?: "text" | "number" };

/** Generic list + inline create/edit/delete for simple master tables (classes, rooms, subjects). */
export function Resource({
  path,
  title,
  cols,
  emptyHint,
}: { path: string; title: string; cols: Col[]; emptyHint: string }) {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: [path],
    queryFn: () => api<{ items: Record<string, unknown>[] }>(path),
  });
  const [form, setForm] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const done = () => {
    setForm({});
    setEditing(null);
    qc.invalidateQueries({ queryKey: [path] });
  };
  const payload = () =>
    Object.fromEntries(
      cols.map((c) => [
        c.key,
        c.type === "number" ? Number(form[c.key] || 0) : (form[c.key] ?? ""),
      ]),
    );
  const save = useMutation({
    mutationFn: () =>
      editing
        ? api(`${path}/${editing}`, { method: "PATCH", json: payload() })
        : api(path, { json: payload() }),
    onSuccess: done,
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`${path}/${id}`, { method: "DELETE" }),
    onSuccess: done,
  });

  return (
    <section>
      <h1 className="mb-3 text-xl font-bold">{title}</h1>
      <form
        className="card mb-4 flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        {cols.map((c) => (
          <label key={c.key} className="flex-1">
            <span className="label">{c.label}</span>
            <input
              className="input"
              type={c.type === "number" ? "number" : "text"}
              required={c.type !== "number"}
              value={form[c.key] ?? ""}
              onChange={(e) => setForm({ ...form, [c.key]: e.target.value })}
            />
          </label>
        ))}
        <button type="submit" className="btn">
          {editing ? "Simpan" : "Tambah"}
        </button>
        {editing && (
          <button type="button" className="btn-ghost" onClick={done}>
            Batal
          </button>
        )}
      </form>
      <ErrorText error={save.error ?? del.error} />
      {list.data && list.data.items.length === 0 && <Empty>{emptyHint}</Empty>}
      {list.data && list.data.items.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-100">
              <tr>
                {cols.map((c) => (
                  <th key={c.key} className="px-3 py-2">
                    {c.label}
                  </th>
                ))}
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((it) => (
                <tr key={String(it.id)} className="border-t">
                  {cols.map((c) => (
                    <td key={c.key} className="px-3 py-2">
                      {String(it[c.key] ?? "")}
                    </td>
                  ))}
                  <td className="space-x-2 px-3 py-2 text-right">
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => {
                        setEditing(String(it.id));
                        setForm(
                          Object.fromEntries(cols.map((c) => [c.key, String(it[c.key] ?? "")])),
                        );
                      }}
                    >
                      Ubah
                    </button>
                    <button
                      type="button"
                      className="btn-danger"
                      onClick={() =>
                        confirm(`Hapus "${String(it[cols[0]?.key ?? "id"])}"?`) &&
                        del.mutate(String(it.id))
                      }
                    >
                      Hapus
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
