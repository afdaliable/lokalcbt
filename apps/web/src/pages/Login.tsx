import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../api";
import { ErrorText, Field } from "../ui";

export function Login() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [username, setU] = useState("");
  const [password, setP] = useState("");
  const school = useQuery({
    queryKey: ["setup-status"],
    queryFn: () => api<{ schoolName: string | null }>("/setup/status"),
  });
  const m = useMutation({
    mutationFn: () => api("/auth/login", { json: { username, password } }),
    onSuccess: () => {
      qc.invalidateQueries();
      nav({ to: "/" });
    },
  });
  return (
    <main className="mx-auto max-w-sm p-4">
      <h1 className="mb-1 text-2xl font-bold">{school.data?.schoolName ?? "LokalCBT"}</h1>
      <p className="mb-4 text-slate-600">Masuk sebagai admin, guru, atau pengawas.</p>
      <form
        className="card space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          m.mutate();
        }}
      >
        <Field label="Username">
          <input
            className="input"
            autoCapitalize="none"
            required
            value={username}
            onChange={(e) => setU(e.target.value)}
          />
        </Field>
        <Field label="Password">
          <input
            className="input"
            type="password"
            required
            value={password}
            onChange={(e) => setP(e.target.value)}
          />
        </Field>
        <ErrorText error={m.error} />
        <button type="submit" className="btn w-full" disabled={m.isPending}>
          Masuk
        </button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        Siswa? Buka{" "}
        <a className="text-blue-700 underline" href="/ujian/">
          halaman ujian
        </a>
        .
      </p>
    </main>
  );
}
