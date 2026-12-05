import { QUESTION_TYPES, type QuestionType, type TranslationKey, t } from "@lokalcbt/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { ApiError, type Named, api } from "../api";
import { Md } from "../bank/Md";
import { Empty, ErrorText, Field } from "../ui";

const typeKeys = {
  mcq: "type.single",
  mcq_multi: "type.multi",
  true_false: "type.tf",
  matching: "type.matching",
  short_answer: "type.short",
  essay: "type.essay",
} as const satisfies Record<QuestionType, TranslationKey>;
const flags = {
  shuffleQuestions: "exam.shuffleQuestions",
  shuffleOptions: "exam.shuffleOptions",
  allowReview: "exam.allowReview",
  showScoreAfter: "exam.showScore",
} as const;

type Rule = {
  bank_id: string;
  count: number;
  tags?: string[];
  types?: QuestionType[];
  rowId?: string;
};
let nextRuleId = 0;
const ruleId = () => String(++nextRuleId);
const newRule = (): Rule => ({ bank_id: "", count: 1, rowId: ruleId() });
type Selection = { mode: "fixed" } | { mode: "random_from_banks"; rules: Rule[] };
type Item = { questionId: string; position: number; points: number };
const defaults = {
  name: "",
  subjectId: null as string | null,
  durationMinutes: 60,
  instructionsMd: null as string | null,
  shuffleQuestions: false,
  shuffleOptions: false,
  allowReview: false,
  showScoreAfter: false,
  passingScore: 75,
  minMinutesBeforeSubmit: 0,
  selection: { mode: "fixed" } as Selection,
  items: [] as Item[],
};
export type Exam = typeof defaults & { id: string; status: "draft" | "ready" | "archived" };
const statusKeys = {
  draft: "exam.draft",
  ready: "exam.ready",
  archived: "common.archived",
} as const;
const list = <T,>(path: string) => api<{ items: T[] }>(path);

export function Exams() {
  const exams = useQuery({ queryKey: ["exams"], queryFn: () => list<Exam>("/exams") });
  return (
    <section className="space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-xl font-bold">{t("exam.title")}</h1>
        <Link to="/ujian-admin/baru" className="btn">
          {t("exam.new")}
        </Link>
      </header>
      <ErrorText error={exams.error} />
      {exams.isLoading && <p>{t("common.loading")}</p>}
      {exams.data?.items.length === 0 && <Empty>{t("exam.empty")}</Empty>}
      <ul className="space-y-2">
        {exams.data?.items.map((exam) => (
          <li key={exam.id} className="card flex flex-wrap items-center justify-between gap-2">
            <div>
              <b>{exam.name}</b>
              <p>
                {t(statusKeys[exam.status])} · {t("common.minutes", { n: exam.durationMinutes })}
              </p>
            </div>
            <Link to="/ujian-admin/$id" params={{ id: exam.id }} className="btn-ghost">
              {t("common.detail")}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function ExamPage({ id }: { id?: string }) {
  const exam = useQuery({
    queryKey: ["exams", id],
    enabled: !!id,
    queryFn: () => api<Exam>(`/exams/${id}`),
  });
  if (exam.error) return <ErrorText error={exam.error} />;
  if (id && !exam.data) return <p>{t("common.loading")}</p>;
  return <ExamEditor key={id ?? "new"} exam={exam.data} />;
}

function ExamEditor({ exam }: { exam?: Exam }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [draft, setDraft] = useState<typeof defaults>(() => {
    if (!exam) return defaults;
    const { id: _id, status: _status, ...data } = exam;
    return {
      ...data,
      selection:
        data.selection.mode === "fixed"
          ? data.selection
          : {
              ...data.selection,
              rules: data.selection.rules.map((rule) => ({ ...rule, rowId: ruleId() })),
            },
    };
  });
  const [tab, setTab] = useState<"meta" | "questions">("meta");
  const [locked, setLocked] = useState(false);
  const [saved, setSaved] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const change = (patch: Partial<typeof defaults>) => {
    setSaved(false);
    setDraft((d) => ({ ...d, ...patch }));
  };
  const subjects = useQuery({
    queryKey: ["exam-subjects"],
    queryFn: () => list<Named>("/subjects"),
  });
  const banks = useQuery({ queryKey: ["exam-banks"], queryFn: () => list<Named>("/banks") });
  const payload = () => ({
    ...draft,
    selection:
      draft.selection.mode === "fixed"
        ? draft.selection
        : {
            ...draft.selection,
            rules: draft.selection.rules.map(({ rowId: _rowId, ...rule }) => rule),
          },
    items:
      draft.selection.mode === "fixed"
        ? draft.items.map((item, position) => ({ ...item, position }))
        : [],
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ["exams"] });
  const save = useMutation({
    mutationFn: async (ready: boolean) => {
      if (exam)
        return api(`/exams/${exam.id}`, {
          method: "PATCH",
          json: { ...payload(), ...(ready ? { status: "ready" } : {}) },
        });
      return api<{ id: string }>("/exams", { json: payload() });
    },
    onSuccess: async (data) => {
      await refresh();
      setSaved(true);
      if (!exam) await nav({ to: "/ujian-admin/$id", params: { id: (data as { id: string }).id } });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "UJIAN_TERKUNCI") setLocked(true);
    },
  });
  const duplicate = useMutation({
    mutationFn: () => api<{ id: string }>(`/exams/${exam?.id}/duplicate`, { method: "POST" }),
    onSuccess: async ({ id }) => {
      await refresh();
      await nav({ to: "/ujian-admin/$id", params: { id } });
    },
  });
  const preview = useMutation({
    mutationFn: () =>
      api<Preview>("/exams/preview", {
        json: { ...payload(), name: draft.name || t("exam.untitled"), examId: exam?.id },
      }),
  });
  const readOnly = exam?.status === "archived";
  return (
    <section className="space-y-4">
      <Link to="/ujian-admin" className="inline-flex items-center underline">
        {t("exam.back")}
      </Link>
      <h1 className="text-xl font-bold">{exam?.name ?? t("exam.new")}</h1>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={tab === "meta" ? "btn" : "btn-ghost"}
          aria-pressed={tab === "meta"}
          onClick={() => setTab("meta")}
        >
          {t("exam.metadata")}
        </button>
        <button
          type="button"
          className={tab === "questions" ? "btn" : "btn-ghost"}
          aria-pressed={tab === "questions"}
          onClick={() => setTab("questions")}
        >
          {t("exam.questions")}
        </button>
      </div>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate((e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "ready");
        }}
      >
        <fieldset className="min-w-0 space-y-4" disabled={readOnly || save.isPending}>
          {tab === "meta" ? (
            <div className="card grid gap-3 sm:grid-cols-2">
              <Field label={t("exam.name")}>
                <input
                  required
                  className="input"
                  value={draft.name}
                  onChange={(e) => change({ name: e.target.value })}
                />
              </Field>
              <Field label={t("exam.subject")}>
                <select
                  className="input"
                  value={draft.subjectId ?? ""}
                  onChange={(e) => change({ subjectId: e.target.value || null })}
                >
                  <option value="">{t("common.none")}</option>
                  {subjects.data?.items.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t("exam.duration")}>
                <input
                  required
                  className="input"
                  type="number"
                  min={1}
                  value={draft.durationMinutes}
                  onChange={(e) => change({ durationMinutes: e.target.valueAsNumber })}
                />
              </Field>
              <Field label={t("exam.minSubmit")}>
                <input
                  required
                  className="input"
                  type="number"
                  min={0}
                  value={draft.minMinutesBeforeSubmit}
                  onChange={(e) => change({ minMinutesBeforeSubmit: e.target.valueAsNumber })}
                />
              </Field>
              <Field label={t("exam.passing")}>
                <input
                  required
                  className="input"
                  type="number"
                  min={0}
                  max={100}
                  step="any"
                  value={draft.passingScore}
                  onChange={(e) => change({ passingScore: e.target.valueAsNumber })}
                />
              </Field>
              <div className="sm:col-span-2">
                <Field label={t("exam.instructions")}>
                  <textarea
                    className="input min-h-24 py-2"
                    value={draft.instructionsMd ?? ""}
                    onChange={(e) => change({ instructionsMd: e.target.value || null })}
                  />
                </Field>
              </div>
              {Object.entries(flags).map(([key, label]) => {
                const field = key as keyof typeof flags;
                return (
                  <label key={field} className="flex min-h-11 items-center gap-2">
                    <input
                      type="checkbox"
                      checked={draft[field]}
                      onChange={(e) => change({ [field]: e.target.checked })}
                    />
                    {t(label)}
                  </label>
                );
              })}
              <ErrorText error={subjects.error} />
            </div>
          ) : (
            <div className="space-y-3">
              <div className="card">
                <Field label={t("exam.mode")}>
                  <select
                    className="input"
                    value={draft.selection.mode}
                    onChange={(e) =>
                      change({
                        selection:
                          e.target.value === "fixed"
                            ? { mode: "fixed" }
                            : { mode: "random_from_banks", rules: [newRule()] },
                      })
                    }
                  >
                    <option value="fixed">{t("exam.fixed")}</option>
                    <option value="random_from_banks">{t("exam.random")}</option>
                  </select>
                </Field>
                <ErrorText error={banks.error} />
              </div>
              {draft.selection.mode === "fixed" ? (
                <FixedPicker
                  banks={banks.data?.items ?? []}
                  items={draft.items}
                  onChange={(items) => change({ items })}
                />
              ) : (
                <Rules
                  banks={banks.data?.items ?? []}
                  rules={draft.selection.rules}
                  onChange={(rules) => change({ selection: { mode: "random_from_banks", rules } })}
                />
              )}
            </div>
          )}
        </fieldset>
        <ErrorText error={locked ? null : save.error} />
        {saved && <output>{t("common.saved")}</output>}
        <div className="flex flex-wrap gap-2">
          {!readOnly && (
            <button type="submit" className="btn" disabled={save.isPending}>
              {t("common.save")}
            </button>
          )}
          {exam?.status === "draft" && (
            <button type="submit" value="ready" className="btn-ghost" disabled={save.isPending}>
              {t("exam.markReady")}
            </button>
          )}
          <button
            type="button"
            className="btn-ghost"
            disabled={preview.isPending}
            onClick={() => {
              setShowPreview(true);
              preview.mutate();
            }}
          >
            {t("exam.preview")}
          </button>
        </div>
      </form>
      {locked && (
        <dialog
          open
          aria-label={t("exam.locked")}
          className="fixed inset-x-3 top-1/4 z-10 mx-auto max-w-sm rounded-lg bg-white p-4 shadow-xl ring-1 ring-slate-300"
        >
          <h2 className="font-bold">{t("exam.locked")}</h2>
          <p className="my-2">{t("exam.lockHelp")}</p>
          <ErrorText error={duplicate.error} />
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn"
              disabled={duplicate.isPending}
              onClick={() => duplicate.mutate()}
            >
              {t("exam.duplicate")}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                save.reset();
                setLocked(false);
              }}
            >
              {t("common.close")}
            </button>
          </div>
        </dialog>
      )}
      {showPreview && (
        <section className="card space-y-3">
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-bold">{t("exam.preview")}</h2>
            <button type="button" className="btn-ghost" onClick={() => setShowPreview(false)}>
              {t("common.close")}
            </button>
          </header>
          {preview.isPending && <p>{t("common.loading")}</p>}
          <ErrorText error={preview.error} />
          {preview.data && <StudentPreview data={preview.data} />}
        </section>
      )}
    </section>
  );
}

type Question = { id: string; stemMd: string; defaultPoints: number };
function FixedPicker({
  banks,
  items,
  onChange,
}: { banks: Named[]; items: Item[]; onChange: (items: Item[]) => void }) {
  const [bank, setBank] = useState("");
  const [type, setType] = useState("");
  const [tag, setTag] = useState("");
  const [q, setQ] = useState("");
  const [known, setKnown] = useState<Record<string, string>>({});
  const questions = useQuery({
    queryKey: ["exam-picker", bank, type, tag, q],
    enabled: !!bank,
    queryFn: () =>
      list<Question>(`/banks/${bank}/questions?${new URLSearchParams({ type, tag, q })}`),
  });
  const selected = useQuery({
    queryKey: ["exam-selected", items.map((x) => x.questionId)],
    enabled: items.length > 0,
    queryFn: () =>
      api<{ items: Question[] }>("/exams/question-labels", {
        json: { ids: items.map((x) => x.questionId) },
      }),
  });
  const move = (index: number, step: number) => {
    const next = [...items];
    const a = next[index];
    const b = next[index + step];
    if (!a || !b) return;
    next[index] = b;
    next[index + step] = a;
    onChange(next);
  };
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="card min-w-0 space-y-2">
        <h2 className="font-bold">{t("exam.pick")}</h2>
        <BankSelect banks={banks} value={bank} onChange={setBank} />
        <Field label={t("common.type")}>
          <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">{t("common.all")}</option>
            {QUESTION_TYPES.map((k) => (
              <option key={k} value={k}>
                {t(typeKeys[k])}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("exam.tag")}>
          <input className="input" value={tag} onChange={(e) => setTag(e.target.value)} />
        </Field>
        <Field label={t("common.search")}>
          <input className="input" value={q} onChange={(e) => setQ(e.target.value)} />
        </Field>
        <ErrorText error={questions.error} />
        {!bank && <Empty>{t("exam.pickBank")}</Empty>}
        {questions.data?.items.length === 0 && <Empty>{t("exam.noMatches")}</Empty>}
        <ul className="max-h-96 divide-y overflow-auto">
          {questions.data?.items.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <Md text={row.stemMd} className="min-w-0 flex-1 break-words" />
              <button
                type="button"
                className="btn-ghost"
                disabled={items.some((i) => i.questionId === row.id)}
                onClick={() => {
                  setKnown({ ...known, [row.id]: row.stemMd });
                  onChange([
                    ...items,
                    { questionId: row.id, points: row.defaultPoints, position: items.length },
                  ]);
                }}
              >
                {t("common.add")}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className="card min-w-0 space-y-2">
        <h2 className="font-bold">{t("exam.selected")}</h2>
        <ErrorText error={selected.error} />
        {items.length === 0 && <Empty>{t("exam.noSelected")}</Empty>}
        <ol className="divide-y">
          {items.map((item, i) => (
            <li key={item.questionId} className="space-y-2 py-2">
              <span className="font-bold">{i + 1}.</span>{" "}
              <Md
                text={
                  known[item.questionId] ??
                  selected.data?.items.find((q) => q.id === item.questionId)?.stemMd ??
                  t("exam.unavailable")
                }
                className="break-words"
              />
              <Field label={t("exam.points", { n: i + 1 })}>
                <input
                  required
                  className="input"
                  type="number"
                  min="0.01"
                  step="any"
                  value={item.points}
                  onChange={(e) =>
                    onChange(
                      items.map((x, j) => (j === i ? { ...x, points: e.target.valueAsNumber } : x)),
                    )
                  }
                />
              </Field>
              <div className="flex flex-wrap gap-1">
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={!i}
                  onClick={() => move(i, -1)}
                >
                  {t("common.up")}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={i === items.length - 1}
                  onClick={() => move(i, 1)}
                >
                  {t("common.down")}
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => onChange(items.filter((x) => x !== item))}
                >
                  {t("common.remove")}
                </button>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}
function BankSelect({
  banks,
  value,
  onChange,
}: { banks: Named[]; value: string; onChange: (id: string) => void }) {
  return (
    <Field label={t("exam.bank")}>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{t("common.choose")}</option>
        {banks.map((bank) => (
          <option key={bank.id} value={bank.id}>
            {bank.name}
          </option>
        ))}
      </select>
    </Field>
  );
}
function Rules({
  banks,
  rules,
  onChange,
}: { banks: Named[]; rules: Rule[]; onChange: (rules: Rule[]) => void }) {
  return (
    <div className="space-y-2">
      {rules.map((rule, i) => (
        <RuleFields
          key={rule.rowId}
          number={i + 1}
          banks={banks}
          rule={rule}
          onChange={(next) => onChange(rules.map((r, j) => (i === j ? next : r)))}
          remove={rules.length === 1 ? undefined : () => onChange(rules.filter((_, j) => i !== j))}
        />
      ))}
      <button type="button" className="btn-ghost" onClick={() => onChange([...rules, newRule()])}>
        {t("exam.addRule")}
      </button>
    </div>
  );
}
function RuleFields({
  banks,
  rule,
  number,
  onChange,
  remove,
}: {
  banks: Named[];
  rule: Rule;
  number: number;
  onChange: (r: Rule) => void;
  remove?: () => void;
}) {
  const [tagText, setTagText] = useState(rule.tags?.join(", ") ?? "");
  const filter = { bank_id: rule.bank_id, tags: rule.tags, types: rule.types };
  const count = useQuery({
    queryKey: ["exam-candidates", filter],
    enabled: !!rule.bank_id,
    queryFn: () => api<{ count: number }>("/exams/candidates", { json: filter }),
  });
  return (
    <fieldset className="card space-y-2">
      <legend className="px-1 font-semibold">{t("exam.rule", { n: number })}</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        <BankSelect
          banks={banks}
          value={rule.bank_id}
          onChange={(bank_id) => onChange({ ...rule, bank_id })}
        />
        <Field label={t("exam.count")}>
          <input
            required
            className="input"
            type="number"
            min={1}
            value={rule.count}
            onChange={(e) => onChange({ ...rule, count: e.target.valueAsNumber })}
          />
        </Field>
        <Field label={t("exam.tags")}>
          <input
            className="input"
            value={tagText}
            onChange={(e) => {
              setTagText(e.target.value);
              onChange({
                ...rule,
                tags: e.target.value
                  .split(",")
                  .map((x) => x.trim())
                  .filter(Boolean),
              });
            }}
          />
        </Field>
      </div>
      <fieldset className="flex flex-wrap gap-x-4">
        <legend className="label">{t("common.type")}</legend>
        {QUESTION_TYPES.map((type) => (
          <label key={type} className="flex min-h-11 items-center gap-2">
            <input
              type="checkbox"
              checked={rule.types?.includes(type) ?? false}
              onChange={(e) =>
                onChange({
                  ...rule,
                  types: e.target.checked
                    ? [...(rule.types ?? []), type]
                    : rule.types?.filter((k) => k !== type),
                })
              }
            />
            {t(typeKeys[type])}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-2">
        <p aria-live="polite">
          {count.data
            ? t("exam.candidates", { n: count.data.count })
            : rule.bank_id && count.isFetching
              ? t("common.loading")
              : ""}
        </p>
        <ErrorText error={count.error} />
        {remove && (
          <button type="button" className="btn-ghost" onClick={remove}>
            {t("exam.removeRule")}
          </button>
        )}
      </div>
    </fieldset>
  );
}

type Option = { id: string; text_md?: string; statement_md?: string; media_id?: string };
type Preview = {
  exam: { name: string; instructionsMd: string | null };
  items: {
    questionId: string;
    number: number;
    type: QuestionType;
    stemMd: string;
    stimulusId: string | null;
    options: Option[] | { left: Option[]; right: Option[] } | null;
  }[];
  stimuli: { id: string; title: string; contentMd: string }[];
};
function StudentPreview({ data }: { data: Preview }) {
  const renderOptions = (options: Option[]) => (
    <ul className="list-disc space-y-1 pl-6">
      {options.map((option) => (
        <li key={option.id}>
          <Md text={option.text_md ?? option.statement_md ?? ""} />
          {option.media_id && <Md text={`![](media:${option.media_id})`} />}
        </li>
      ))}
    </ul>
  );
  return (
    <>
      <h3 className="font-semibold">{t("exam.previewFor", { nama: data.exam.name })}</h3>
      {data.exam.instructionsMd && <Md text={data.exam.instructionsMd} />}
      {data.items.length === 0 && <Empty>{t("exam.noSelected")}</Empty>}
      <ol className="space-y-3">
        {data.items.map((item, i) => {
          const stimulus =
            item.stimulusId && data.items[i - 1]?.stimulusId !== item.stimulusId
              ? data.stimuli.find((s) => s.id === item.stimulusId)
              : undefined;
          return (
            <li key={item.questionId} className="space-y-2 rounded bg-slate-50 p-3 break-words">
              {stimulus && (
                <div className="border-l-4 border-blue-200 pl-3">
                  <b>{stimulus.title}</b>
                  <Md text={stimulus.contentMd} />
                </div>
              )}
              <p className="font-semibold">
                {item.number}. {t(typeKeys[item.type])}
              </p>
              <Md text={item.stemMd} />
              {Array.isArray(item.options)
                ? renderOptions(item.options)
                : item.options && (
                    <div className="grid grid-cols-2 gap-2">
                      {renderOptions(item.options.left)}
                      {renderOptions(item.options.right)}
                    </div>
                  )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
