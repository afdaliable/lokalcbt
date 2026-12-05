import { APP_NAME, applySchoolLanguage, t } from "@lokalcbt/shared";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Link,
  Navigate,
  Outlet,
  RouterProvider,
  createRootRoute,
  createRoute,
  createRouter,
  useLocation,
} from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { type Me, api } from "./api";
import "./index.css";
import { LanguagePicker } from "./LanguagePicker";
import { Editor } from "./bank/Editor";
import { BankDetail } from "./pages/BankDetail";
import { Banks } from "./pages/Banks";
import { ChangePassword } from "./pages/ChangePassword";
import { Dashboard } from "./pages/Dashboard";
import { ExamPage, Exams } from "./pages/Exams";
import { Login } from "./pages/Login";
import { Media } from "./pages/Media";
import { ProctorMonitor } from "./pages/ProctorMonitor";
import { Resource } from "./pages/Resource";
import { SessionResults } from "./pages/SessionResults";
import { ScheduleSession, SessionDetail, Sessions } from "./pages/Sessions";
import { Settings } from "./pages/Settings";
import { Setup } from "./pages/Setup";
import { Staff } from "./pages/Staff";
import { Students } from "./pages/Students";
import { System } from "./pages/System";

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
applySchoolLanguage();

function Home() {
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<{ user: Me }>("/auth/me") });
  if (me.data?.user.role === "admin") return <Dashboard />;
  if (me.data?.user.role === "teacher") return <Banks />;
  return <Navigate to="/sesi" replace />;
}

function Shell() {
  const qc = useQueryClient();
  const path = useLocation({ select: (location) => location.pathname });
  const status = useQuery({
    queryKey: ["setup-status"],
    queryFn: async () => {
      const status = await api<{
        needsSetup: boolean;
        authenticated: boolean;
        language: string;
        schoolName: string | null;
      }>("/setup/status");
      applySchoolLanguage(status.language);
      return status;
    },
  });
  const me = useQuery({
    queryKey: ["me"],
    queryFn: () => api<{ user: Me }>("/auth/me").catch(() => null),
    enabled: status.data?.authenticated === true,
  });
  const health = useQuery({
    queryKey: ["health"],
    queryFn: () => api<{ version: string }>("/health"),
    staleTime: Number.POSITIVE_INFINITY,
  });
  if (status.isLoading || me.isLoading) return <p className="p-4">{t("common.loading")}</p>;
  if (status.error) return <p className="p-4 text-red-800">{t("common.offlineServer")}</p>;
  if (status.data?.needsSetup) return <Setup />;
  if (!me.data) return <Login schoolName={status.data?.schoolName} />;
  const user = me.data.user;
  if (user.role === "student")
    return (
      <p className="p-4">
        <a className="underline" href="/ujian/">
          {t("web.studentLink")}
        </a>
      </p>
    );
  if (user.requiresPasswordChange) return <ChangePassword />;
  if (user.role === "proctor" && path !== "/sesi" && !path.startsWith("/sesi/"))
    return <Navigate to="/sesi" replace />;
  const all = [
    ["/", t("web.home"), ["admin", "teacher"]],
    ["/bank", t("web.bank"), ["admin", "teacher"]],
    ["/ujian-admin", t("exam.title"), ["admin", "teacher"]],
    ["/sesi", t("session.title"), ["admin", "teacher", "proctor"]],
    ["/media-admin", t("media.title"), ["admin"]],
    ["/siswa", t("web.students"), ["admin"]],
    ["/staf", t("web.staff"), ["admin"]],
    ["/kelas", t("web.classes"), ["admin"]],
    ["/ruang", t("web.rooms"), ["admin"]],
    ["/mapel", t("web.subjects"), ["admin"]],
    ["/sistem", t("ops.system"), ["admin"]],
    ["/pengaturan", t("ops.settings"), ["admin"]],
  ] as const;
  const nav = all.filter(([, , roles]) => (roles as readonly string[]).includes(user.role));
  return (
    <div className="mx-auto max-w-5xl p-4">
      <header className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
        <b className="text-lg">{APP_NAME}</b>
        <nav
          className="order-last flex basis-full flex-wrap gap-1 md:order-none md:flex-1"
          aria-label={t("web.navigation")}
        >
          {nav.map(([to, label]) => (
            <Link
              key={to}
              to={to}
              activeOptions={{ exact: true }}
              className="inline-flex min-h-11 items-center rounded-md px-3 py-2 text-sm hover:bg-slate-200 [&.active]:bg-blue-700 [&.active]:text-white"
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
          {t("ops.logout")}
        </button>
      </header>
      <Outlet />
      {health.data && (
        <footer className="mt-6 text-sm text-slate-600 print:hidden">
          <p>{t("ops.versionFooter", { version: health.data.version })}</p>
          <LanguagePicker />
        </footer>
      )}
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
const useRole = () =>
  useQuery({ queryKey: ["me"], queryFn: () => api<{ user: Me }>("/auth/me") }).data?.user.role;
function SessionListPage() {
  return <Sessions role={useRole() ?? ""} />;
}
function SessionSchedulePage() {
  return useRole() === "proctor" ? <Navigate to="/sesi" replace /> : <ScheduleSession />;
}
function MediaPage() {
  return useRole() === "admin" ? <Media /> : <Navigate to="/" replace />;
}
const examRoute = page("/ujian-admin/$id", () => <ExamPage id={examRoute.useParams().id} />);
const sessionRoute = page("/sesi/$id", () => {
  const id = sessionRoute.useParams().id;
  const role = useRole();
  return role === "proctor" ? (
    <ProctorMonitor key={id} id={id} proctor />
  ) : (
    <SessionDetail id={id} showResults={role === "admin" || role === "teacher"} />
  );
});
const monitorRoute = page("/sesi/$id/pantau", () => {
  const id = monitorRoute.useParams().id;
  return <ProctorMonitor key={id} id={id} proctor={useRole() === "proctor"} />;
});
const resultsRoute = page("/sesi/$id/hasil", () => {
  const { id } = resultsRoute.useParams();
  return useRole() === "proctor" ? (
    <Navigate to="/sesi" replace />
  ) : (
    <SessionResults key={id} id={id} />
  );
});
const routeTree = root.addChildren([
  page("/", Home),
  page("/siswa", Students),
  page("/staf", Staff),
  page("/bank", Banks),
  bankRoute,
  editRoute,
  page("/ujian-admin", Exams),
  page("/ujian-admin/baru", () => <ExamPage />),
  examRoute,
  page("/sesi", SessionListPage),
  page("/sesi/baru", SessionSchedulePage),
  sessionRoute,
  monitorRoute,
  resultsRoute,
  page("/media-admin", MediaPage),
  page("/sistem", () => (useRole() === "admin" ? <System /> : <Navigate to="/" replace />)),
  page("/pengaturan", () => (useRole() === "admin" ? <Settings /> : <Navigate to="/" replace />)),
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
