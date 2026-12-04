import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../api";
import { Empty, ErrorText } from "../ui";

type User = { id: string; role: string; fullName: string; username: string; active: boolean };
const LABEL: Record<string, string> = { admin: "Admin", teacher: "Guru", proctor: "Pengawas" };

export function Staff() {
  const qc = useQueryClient();
  const list = useQuery({
    queryKey: ["staff"],
    queryFn: async () => {
      const all = await Promise.all(
        ["admin", "teacher", "proctor"].map((r) => api<{ items: User[] }>(`/users?role=${r}`)),
      );
      return all.flatMap((a) => a.items);
    },
  });
  const [f, setF] = useState({ role: "teacher", username: "", fullName: "", password: "" });
  const [created, setCreated] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () =>
      api<{ password: string }>("/users", { json: { ...f, password: f.password || undefined } }),
    onSuccess: (r) => {
      setCreated(`Password: ${r.password}`);
      setF({ ...f, username: "", fullName: "", password: "" });
      qc.invalidateQueries({ queryKey: ["staff"] });
    },
  });
  const del = useMutation({
    mutationFn: (id: string) => api(`/users/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["staff"] }),
  });
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold">Guru & Pengawas</h1>
      <form
        className="card grid gap-3 sm:grid-cols-5 sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate();
        }}
      >
        <label>
          <span className="label">Peran</span>
          <select
            className="input"
            value={f.role}
            onChange={(e) => setF({ ...f, role: e.target.value })}
          >
            <option value="teacher">Guru</option>
            <option value="proctor">Pengawas</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        <label>
          <span className="label">Nama</span>
          <input
            className="input"
            required
            value={f.fullName}
            onChange={(e) => setF({ ...f, fullName: e.target.value })}
          />
        </label>
        <label>
          <span className="label">Username</span>
          <input
            className="input"
            autoCapitalize="none"
            required
            value={f.username}
            onChange={(e) => setF({ ...f, username: e.target.value })}
          />
        </label>
        <label>
          <span className="label">Password (kosong = acak)</span>
          <input
            className="input"
            minLength={6}
            value={f.password}
            onChange={(e) => setF({ ...f, password: e.target.value })}
          />
        </label>
        <button type="submit" className="btn">
          Tambah
        </button>
      </form>
      <ErrorText error={add.error ?? del.error} />
      {created && (
        <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-800">
          Akun dibuat. {created} (catat sekarang, tidak ditampilkan lagi)
        </p>
      )}
      {list.data?.length === 0 && <Empty>Belum ada pengguna.</Empty>}
      {list.data && list.data.length > 0 && (
        <div className="card overflow-x-auto p-0">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-100">
              <tr>
                <th className="px-3 py-2">Nama</th>
                <th className="px-3 py-2">Username</th>
                <th className="px-3 py-2">Peran</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.data.map((u) => (
                <tr key={u.id} className="border-t">
                  <td className="px-3 py-2">{u.fullName}</td>
                  <td className="px-3 py-2">{u.username}</td>
                  <td className="px-3 py-2">{LABEL[u.role]}</td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      className="btn-danger"
                      onClick={() => confirm(`Hapus ${u.fullName}?`) && del.mutate(u.id)}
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
