import { APP_NAME } from "@lokalcbt/shared";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  Outlet,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { type Me, api } from "./api";
import "./index.css";
import { Editor } from "./bank/Editor";
import { BankDetail } from "./pages/BankDetail";
import { Banks } from "./pages/Banks";
import { Dashboard } from "./pages/Dashboard";
import { Login } from "./pages/Login";
import { Resource } from "./pages/Resource";
import { Setup } from "./pages/Setup";
import { Staff } from "./pages/Staff";
import { Students } from "./pages/Students";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});

function Home() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<{ user: Me }>("/auth/me") });
  return me.data?.user.role === "admin" ? <Dashboard /> : <Banks />;
}

function Shell() {
  const qc = useQueryClient();
  const status = useQuery({
    queryKey: ["setup-status"],
    queryFn: () => api<{ needsSetup: boolean }>("/setup/status"),
  });
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<{ user: Me }>("/auth/me").catch(() => null),
    enabled: status.data?.needsSetup === false,
  });
  if (status.isLoading || (status.data?.needsSetup === false && me.isLoading))
    return <p className="p-4">Memuat…</p>;
  if (status.error) return <p className="p-4 text-red-800">Server tidak dapat dihubungi.</p>;
  if (status.data?.needsSetup) return <Setup />;
  if (!me.data) return <Login />;
  const user = me.data.user;
  if (user.role === "student" || user.role === "proctor")
    return (
      <p className="p-4">
        Halaman untuk peran ini tersedia di fase berikutnya.{" "}
        <a className="underline" href="/ujian/">
          Halaman ujian
        </a>
      </p>
    );
  const all = [
    ["/", "Beranda", ["admin", "teacher"]],
    ["/bank", "Bank Soal", ["admin", "teacher"]],
    ["/siswa", "Siswa", ["admin"]],
    ["/staf", "Guru & Pengawas", ["admin"]],
    ["/kelas", "Kelas", ["admin"]],
    ["/ruang", "Ruang", ["admin"]],
    ["/mapel", "Mapel", ["admin"]],
  ] as const;
  const nav = all.filter(([, , roles]) => (roles as readonly string[]).includes(user.role));
  return (
    <div className="mx-auto max-w-5xl p-4">
      <header className="mb-4 flex flex-wrap items-center gap-3">
        <b className="text-lg">{APP_NAME}</b>
        <nav className="flex flex-1 flex-wrap gap-1" aria-label="Menu utama">
          {nav.map(([to, label]) => (
            <Link
              key={to}
              to={to}
              activeOptions={{ exact: true }}
              className="rounded-md px-3 py-2 text-sm hover:bg-slate-200 [&.active]:bg-blue-700 [&.active]:text-white"
            >
              {label}
            </Link>
          ))}
        </nav>
        <span className="text-sm text-slate-600">{user.fullName}</span>
        <button
          type="button"
          className="btn-ghost"
          onClick={async () => {
            await api("/auth/logout", { method: "POST" });
            qc.clear();
            location.reload();
          }}
        >
          Keluar
        </button>
      </header>
      <Outlet />
    </div>
  );
}

const root = createRootRoute({ component: Shell });
const page = <P extends string>(path: P, component: () => React.JSX.Element) =>
  createRoute({ getParentRoute: () => root, path, component });
const bankRoute = createRoute({
  getParentRoute: () => root,
  path: "/bank/$id",
  component: () => <BankDetail id={bankRoute.useParams().id} />,
});
const editRoute = createRoute({
  getParentRoute: () => root,
  path: "/bank/$id/soal/$qid",
  component: () => {
    const p = editRoute.useParams();
    return <Editor key={p.qid} bankId={p.id} questionId={p.qid === "baru" ? null : p.qid} />;
  },
});
const routeTree = root.addChildren([
  page("/", Home),
  page("/siswa", Students),
  page("/staf", Staff),
  page("/bank", Banks),
  bankRoute,
  editRoute,
  page("/kelas", () => (
    <Resource
      path="/classes"
      title="Kelas"
      emptyHint="Belum ada kelas. Kelas dibuat otomatis saat import siswa, atau tambah di sini."
      cols={[
        { key: "name", label: "Nama kelas" },
        { key: "gradeLevel", label: "Tingkat", type: "number" },
      ]}
    />
  )),
  page("/ruang", () => (
    <Resource
      path="/rooms"
      title="Ruang ujian"
      emptyHint="Belum ada ruang. Tambahkan ruang ujian di atas."
      cols={[
        { key: "name", label: "Nama ruang" },
        { key: "capacity", label: "Kapasitas", type: "number" },
      ]}
    />
  )),
  page("/mapel", () => (
    <Resource
      path="/subjects"
      title="Mata pelajaran"
      emptyHint="Belum ada mapel. Tambahkan di atas."
      cols={[
        { key: "code", label: "Kode" },
        { key: "name", label: "Nama mapel" },
      ]}
    />
  )),
]);
const router = createRouter({ routeTree });
declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const el = document.getElementById("root");
if (el)
  createRoot(el).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  );
