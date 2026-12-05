import { type TranslationKey, type analyzeItems, t } from "@lokalcbt/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ApiError, api } from "../api";
import { Md } from "../bank/Md";
import { Empty, ErrorText, Field } from "../ui";

type GradeStatus = "pending" | "auto_done" | "needs_manual" | "final";
type ScoreRow = {
  participantId: string;
  name: string;
  nisn: string | null;
  classId: string | null;
  className: string | null;
  score: number | null;
  gradingStatus: GradeStatus | null;
  passed: boolean | null;
};
type Scores = { rows: ScoreRow[]; sessionName: string; passingScore: number };
type Analysis = Omit<ReturnType<typeof analyzeItems>, "items"> & {
  items: (ReturnType<typeof analyzeItems>["items"][number] & { stemMd: string })[];
};
type Essay = {
  attemptId: string;
  questionId: string;
  participantCode: string;
  studentName?: string;
  stemMd: string;
  rubric: string | null;
  value: string | null;
  maxPoints: number;
  points: number | null;
  note: string | null;
};
type Essays = { groups: { id: string; rows: Essay[] }[]; graded: number; total: number };

const grades: Record<GradeStatus, TranslationKey> = {
  pending: "grading.pending",
  auto_done: "grading.autoDone",
  needs_manual: "grading.needsManual",
  final: "grading.final",
};
const tabs = {
  scores: "grading.scores",
  items: "grading.analysis",
  essays: "grading.essays",
} as const;
const exports = {
  scores: "grading.exportScores",
  answers: "grading.exportAnswers",
  items: "grading.exportItems",
} as const;
const format = (value: number | null) =>
  value === null ? "—" : value.toLocaleString("id-ID", { maximumFractionDigits: 2 });

export function SessionResults({ id }: { id: string }) {
  const [tab, setTab] = useState<keyof typeof tabs>("scores");
  const path = `/reports/sessions/${id}`;
  const query = useQuery({
    queryKey: ["grading", id, "scores"],
    queryFn: () => api<Scores>(`${path}/scores`),
  });
  return (
    <section className="min-w-0 space-y-4">
      <Link to="/sesi/$id" params={{ id }} className="inline-flex min-h-11 items-center underline">
        {t("grading.back")}
      </Link>
      <h1 className="break-words text-xl font-bold">
        {t("grading.results")}
        {query.data && ` — ${query.data.sessionName}`}
      </h1>
      <ErrorText error={query.error} />
      {query.isLoading && <p>{t("common.loading")}</p>}
      {query.data && (
        <>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => (
              <button
                type="button"
                className={tab === key ? "btn" : "btn-ghost"}
                key={key}
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
              >
                {t(tabs[key])}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(exports) as (keyof typeof exports)[]).map((type) => (
              <a
                className="btn-ghost"
                key={type}
                href={`/api${path}/export.xlsx?type=${type}`}
                download
              >
                {t(exports[type])}
              </a>
            ))}
          </div>
          {tab === "scores" && <ScoreTable data={query.data} />}
          {tab === "items" && <ItemAnalysis id={id} path={path} />}
          {tab === "essays" && <EssayGrading id={id} />}
        </>
      )}
    </section>
  );
}

function ScoreTable({ data }: { data: Scores }) {
  const [classId, setClassId] = useState("*");
  const classes = new Map(
    data.rows.map((row) => [row.classId ?? "", row.className ?? t("common.none")]),
  );
  const rows = data.rows.filter((row) => classId === "*" || (row.classId ?? "") === classId);
  const values = rows.flatMap((row) => (row.score === null ? [] : [row.score]));
  if (!data.rows.length) return <Empty>{t("grading.emptyScores")}</Empty>;
  const summary: [TranslationKey, number | null][] = [
    ["grading.passing", data.passingScore],
    [
      "grading.average",
      values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null,
    ],
    ["grading.highest", values.length ? Math.max(...values) : null],
    ["grading.lowest", values.length ? Math.min(...values) : null],
    ["grading.passed", rows.filter((row) => row.passed).length],
  ];
  return (
    <>
      <Field label={t("grading.class")}>
        <select
          className="input max-w-xs"
          value={classId}
          onChange={(event) => setClassId(event.target.value)}
        >
          <option value="*">{t("common.all")}</option>
          {[...classes].map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {summary.map(([key, value]) => (
          <div className="card" key={key}>
            <dt className="text-sm text-slate-600">{t(key)}</dt>
            <dd className="font-bold">{format(value)}</dd>
          </div>
        ))}
      </dl>
      <section
        aria-label={t("grading.scores")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard access to the scrollable table
        tabIndex={0}
        className="overflow-x-auto rounded-lg border border-slate-200"
      >
        <table className="w-full text-left text-sm [&_td]:p-3 [&_th]:p-3">
          <thead className="bg-slate-100">
            <tr>
              <th>NISN</th>
              <th>{t("grading.name")}</th>
              <th>{t("grading.class")}</th>
              <th>{t("grading.score")}</th>
              <th>{t("common.status")}</th>
              <th>{t("grading.passed")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.map((row) => (
              <tr key={row.participantId}>
                <td>{row.nisn ?? "—"}</td>
                <td>{row.name}</td>
                <td>{row.className ?? "—"}</td>
                <td>{format(row.score)}</td>
                <td>{t(row.gradingStatus ? grades[row.gradingStatus] : "grading.unstarted")}</td>
                <td>
                  {row.passed === null ? "—" : t(row.passed ? "grading.passed" : "grading.failed")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

const colors: Record<string, string> = {
  Mudah: "bg-sky-100 text-sky-900",
  Sedang: "bg-emerald-100 text-emerald-900",
  Sukar: "bg-amber-100 text-amber-900",
  Baik: "bg-emerald-100 text-emerald-900",
  Cukup: "bg-amber-100 text-amber-900",
  Jelek: "bg-red-100 text-red-900",
};
function Category({ value, category }: { value: number | null; category: string | null }) {
  return (
    <>
      <span className="tabular-nums">{format(value)}</span>
      {category && (
        <span className={`ml-1 rounded px-1.5 py-0.5 ${colors[category] ?? ""}`}>{category}</span>
      )}
    </>
  );
}
function ItemAnalysis({ id, path }: { id: string; path: string }) {
  const { data, error } = useQuery({
    queryKey: ["grading", id, "items"],
    queryFn: () => api<Analysis>(`${path}/item-analysis`),
  });
  if (error) return <ErrorText error={error} />;
  if (!data) return <p>{t("common.loading")}</p>;
  if (!data.items.length) return <Empty>{t("grading.emptyItems")}</Empty>;
  return (
    <>
      <p>
        {t("grading.reliability", {
          method:
            data.reliability.method === "alpha" ? t("grading.alpha") : data.reliability.method,
          value: format(data.reliability.value),
        })}
      </p>
      <section
        aria-label={t("grading.analysis")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard access to the scrollable table
        tabIndex={0}
        className="overflow-x-auto rounded-lg border border-slate-200"
      >
        <table className="w-full text-left text-sm [&_td]:p-3 [&_th]:p-3">
          <thead className="bg-slate-100">
            <tr>
              <th>{t("exam.questions")}</th>
              <th>{t("grading.difficulty")}</th>
              <th>{t("grading.discrimination")}</th>
              <th>{t("grading.recommendation")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {data.items.map((row) => (
              <tr key={row.id}>
                <td className="min-w-32">
                  <Md text={row.stemMd} />
                  {!!row.options.length && (
                    <details>
                      <summary className="min-h-11 cursor-pointer py-3 underline">
                        {t("grading.distractors")}
                      </summary>
                      <ul>
                        {row.options.map((option) => (
                          <li key={option.id ?? ""}>
                            {option.id === null
                              ? t("grading.noAnswer")
                              : t("grading.option", { id: option.id })}
                            : {format(option.percent)}%
                            {option.dead && <> · {t("grading.deadOption")}</>}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </td>
                <td>
                  <Category value={row.difficulty} category={row.difficultyCategory} />
                </td>
                <td>
                  <Category value={row.discrimination} category={row.discriminationCategory} />
                  {row.problematic && <p className="text-red-800">{t("grading.problematic")}</p>}
                </td>
                <td>{row.recommendation ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </>
  );
}

function EssayGrading({ id }: { id: string }) {
  const [by, setBy] = useState<"question" | "student">("question");
  const [showNames, setShowNames] = useState(false);
  const qc = useQueryClient();
  const path = `/grading/sessions/${id}`;
  const invalidate = () => qc.invalidateQueries({ queryKey: ["grading", id] });
  const query = useQuery({
    queryKey: ["grading", id, "essays", by, showNames],
    queryFn: () => api<Essays>(`${path}/essays?by=${by}&showNames=${showNames}`),
  });
  const finalize = useMutation({
    mutationFn: async () => {
      try {
        return await api<{ finalized: number }>(`${path}/finalize`, { json: { force: false } });
      } catch (error) {
        if (!(error instanceof ApiError) || error.code !== "URAIAN_BELUM_DINILAI") throw error;
        if (!confirm(t("grading.confirmForce"))) return null;
        return api<{ finalized: number }>(`${path}/finalize`, { json: { force: true } });
      }
    },
    onSuccess: invalidate,
  });
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <Field label={t("grading.essays")}>
          <select
            className="input"
            value={by}
            onChange={(event) => setBy(event.target.value === "student" ? "student" : "question")}
          >
            <option value="question">{t("grading.byQuestion")}</option>
            <option value="student">{t("grading.byStudent")}</option>
          </select>
        </Field>
        <label className="inline-flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            checked={showNames}
            onChange={(event) => setShowNames(event.target.checked)}
          />
          {t("grading.showNames")}
        </label>
        <button
          type="button"
          className="btn"
          disabled={finalize.isPending}
          onClick={() => {
            if (confirm(t("grading.confirmFinalize"))) finalize.mutate();
          }}
        >
          {t("grading.finalize")}
        </button>
      </div>
      <ErrorText error={query.error ?? finalize.error} />
      {finalize.data && (
        <output>{t("grading.finalized", { count: finalize.data.finalized })}</output>
      )}
      {query.isLoading && <p>{t("common.loading")}</p>}
      {query.data && (
        <>
          <p aria-live="polite">
            {t("grading.progress", { graded: query.data.graded, total: query.data.total })}
          </p>
          {!query.data.total && <Empty>{t("grading.emptyEssays")}</Empty>}
          {query.data.groups.map((group) => (
            <section key={group.id} className="space-y-2">
              {by === "question" ? (
                <Md text={group.rows[0]?.stemMd ?? ""} className="font-semibold" />
              ) : (
                <h2 className="font-semibold">
                  {group.rows[0]?.studentName ?? group.rows[0]?.participantCode}
                </h2>
              )}
              {group.rows.map((row) => (
                <EssayForm
                  key={`${row.attemptId}:${row.questionId}:${row.points}:${row.note}`}
                  row={row}
                  by={by}
                  onSaved={invalidate}
                />
              ))}
            </section>
          ))}
        </>
      )}
    </>
  );
}

function EssayForm({
  row,
  by,
  onSaved,
}: { row: Essay; by: "question" | "student"; onSaved: () => Promise<void> }) {
  const [points, setPoints] = useState(row.points?.toString() ?? "");
  const [note, setNote] = useState(row.note ?? "");
  const save = useMutation({
    mutationFn: () =>
      api("/grading/answers", {
        json: {
          attemptId: row.attemptId,
          questionId: row.questionId,
          points: Number(points),
          note,
        },
      }),
    onSuccess: onSaved,
  });
  return (
    <div className="card grid min-w-0 gap-3 sm:grid-cols-2">
      <div className="min-w-0 space-y-2">
        {by === "question" ? (
          <h3 className="font-semibold">{row.studentName ?? row.participantCode}</h3>
        ) : (
          <Md text={row.stemMd} />
        )}
        <p className="whitespace-pre-wrap break-words">{row.value || t("grading.noAnswer")}</p>
        <p className="text-sm font-semibold">{t("grading.rubric")}</p>
        <Md text={row.rubric || "—"} />
      </div>
      <form
        className="min-w-0 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <Field label={t("grading.points", { max: row.maxPoints })}>
          <input
            className="input"
            type="number"
            min="0"
            max={row.maxPoints}
            step="any"
            required
            value={points}
            onChange={(e) => setPoints(e.target.value)}
          />
        </Field>
        <Field label={t("grading.note")}>
          <textarea
            className="input py-2"
            maxLength={5000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <button className="btn" type="submit" disabled={save.isPending}>
          {t("common.save")}
        </button>
        <ErrorText error={save.error} />
      </form>
    </div>
  );
}
