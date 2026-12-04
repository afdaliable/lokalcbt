import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "../api";

export function Dashboard() {
  const students = useQuery({
    queryKey: ["count-students"],
    queryFn: () => api<{ total: number }>("/users?role=student&limit=1"),
  });
  const staff = useQuery({
    queryKey: ["count-teachers"],
    queryFn: () => api<{ total: number }>("/users?role=teacher&limit=1"),
  });
  const rooms = useQuery({
    queryKey: ["/rooms"],
    queryFn: () => api<{ items: unknown[] }>("/rooms"),
  });
  const steps = [
    { done: (students.data?.total ?? 0) > 0, to: "/siswa", label: "Import siswa dari Excel" },
    { done: (rooms.data?.items.length ?? 0) > 0, to: "/ruang", label: "Buat ruang ujian" },
    { done: (staff.data?.total ?? 0) > 0, to: "/staf", label: "Undang guru" },
    { done: false, to: "/", label: "Buat jadwal ujian (tersedia di fase berikutnya)" },
  ] as const;
  return (
    <section>
      <h1 className="mb-3 text-xl font-bold">Langkah berikutnya</h1>
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={s.label} className="card flex items-center gap-3">
            <span
              aria-hidden
              className={`grid size-7 place-items-center rounded-full text-sm font-bold ${s.done ? "bg-green-600 text-white" : "bg-slate-200"}`}
            >
              {s.done ? "✓" : i + 1}
            </span>
            <Link to={s.to} className="text-blue-700 underline">
              {s.label}
            </Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
