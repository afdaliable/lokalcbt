import { t } from "@lokalcbt/shared";
import type { MatchingOptions, PackageQuestion, StatementOption, TextOption } from "../types";
import { Md } from "./Md";

const OPTION_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export function QuestionView({
  question,
  value,
  onChange,
}: {
  question: PackageQuestion;
  value: unknown;
  onChange: (next: unknown) => void;
}) {
  const preventContext = (e: React.MouseEvent) => e.preventDefault();

  return (
    <div className="space-y-4">
      <div className="select-none leading-relaxed text-slate-900" onContextMenu={preventContext}>
        <Md text={question.stemMd} />
      </div>

      {question.type === "mcq" && Array.isArray(question.options) && (
        <div className="space-y-2 select-none" role="radiogroup" onContextMenu={preventContext}>
          {(question.options as TextOption[]).map((opt, idx) => {
            const selected = value === opt.id;
            const letter = OPTION_LETTERS[idx] ?? String(idx + 1);
            return (
              <label
                key={opt.id}
                className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
                  selected
                    ? "border-blue-600 bg-blue-50 ring-1 ring-blue-600"
                    : "border-slate-300 bg-white hover:border-slate-400"
                }`}
              >
                <input
                  type="radio"
                  name={`q-${question.questionId}`}
                  checked={selected}
                  onChange={() => onChange(opt.id)}
                  className="mt-1 h-4 w-4 shrink-0 accent-blue-600"
                />
                <span className="font-semibold text-slate-700">{letter}.</span>
                <div className="min-w-0 flex-1">
                  <Md text={opt.text_md} />
                </div>
              </label>
            );
          })}
        </div>
      )}

      {question.type === "mcq_multi" && Array.isArray(question.options) && (
        <div className="space-y-2 select-none" onContextMenu={preventContext}>
          {(question.options as TextOption[]).map((opt, idx) => {
            const picked = Array.isArray(value) ? (value as string[]) : [];
            const selected = picked.includes(opt.id);
            const letter = OPTION_LETTERS[idx] ?? String(idx + 1);
            const toggle = () => {
              const next = selected ? picked.filter((x) => x !== opt.id) : [...picked, opt.id];
              onChange(next);
            };
            return (
              <label
                key={opt.id}
                className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors ${
                  selected
                    ? "border-blue-600 bg-blue-50 ring-1 ring-blue-600"
                    : "border-slate-300 bg-white hover:border-slate-400"
                }`}
              >
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={toggle}
                  className="mt-1 h-4 w-4 shrink-0 accent-blue-600"
                />
                <span className="font-semibold text-slate-700">{letter}.</span>
                <div className="min-w-0 flex-1">
                  <Md text={opt.text_md} />
                </div>
              </label>
            );
          })}
        </div>
      )}

      {question.type === "true_false" && Array.isArray(question.options) && (
        <div className="space-y-3 select-none" onContextMenu={preventContext}>
          {(question.options as StatementOption[]).map((stmt, idx) => {
            const map =
              value && typeof value === "object" && !Array.isArray(value)
                ? (value as Record<string, boolean>)
                : {};
            const current = map[stmt.id];
            const setVal = (v: boolean) => onChange({ ...map, [stmt.id]: v });
            return (
              <div
                key={stmt.id}
                className="rounded-lg border border-slate-300 bg-white p-3 space-y-2"
              >
                <div className="flex gap-2">
                  <span className="font-semibold text-slate-600">{idx + 1}.</span>
                  <div className="flex-1">
                    <Md text={stmt.statement_md} />
                  </div>
                </div>
                <div className="flex gap-3 pl-5">
                  <button
                    type="button"
                    onClick={() => setVal(true)}
                    aria-pressed={current === true}
                    className={`min-h-11 flex-1 rounded-md border px-4 py-2 text-sm font-medium ${
                      current === true
                        ? "border-blue-600 bg-blue-600 text-white"
                        : "border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100"
                    }`}
                  >
                    {t("student.trueLabel")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setVal(false)}
                    aria-pressed={current === false}
                    className={`min-h-11 flex-1 rounded-md border px-4 py-2 text-sm font-medium ${
                      current === false
                        ? "border-blue-600 bg-blue-600 text-white"
                        : "border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100"
                    }`}
                  >
                    {t("student.falseLabel")}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {question.type === "matching" && question.options && !Array.isArray(question.options) && (
        <div className="space-y-3 select-none" onContextMenu={preventContext}>
          {(question.options as MatchingOptions).left.map((leftItem, idx) => {
            const rightOpts = (question.options as MatchingOptions).right;
            const map =
              value && typeof value === "object" && !Array.isArray(value)
                ? (value as Record<string, string>)
                : {};
            const current = map[leftItem.id] ?? "";
            return (
              <div
                key={leftItem.id}
                className="flex flex-col gap-2 rounded-lg border border-slate-300 bg-white p-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex gap-2">
                  <span className="font-semibold text-slate-600">{idx + 1}.</span>
                  <Md text={leftItem.text_md} />
                </div>
                <select
                  aria-label={`${leftItem.text_md}`}
                  value={current}
                  onChange={(e) => {
                    const next = { ...map };
                    if (e.target.value) next[leftItem.id] = e.target.value;
                    else delete next[leftItem.id];
                    onChange(next);
                  }}
                  className="min-h-11 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 sm:min-w-48"
                >
                  <option value="">{t("common.choose")}</option>
                  {rightOpts.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.text_md}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      )}

      {question.type === "short_answer" && (
        <div>
          <input
            type="text"
            aria-label={t("student.shortAnswerPlaceholder")}
            placeholder={t("student.shortAnswerPlaceholder")}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value)}
            className="min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
        </div>
      )}

      {question.type === "essay" && (
        <div className="space-y-1">
          <textarea
            rows={6}
            aria-label={t("student.essayPlaceholder")}
            placeholder={t("student.essayPlaceholder")}
            value={typeof value === "string" ? value : ""}
            onChange={(e) => onChange(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white p-3 text-base text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
          <p className="text-right text-xs text-slate-500">
            {t("student.charCount", { n: typeof value === "string" ? value.length : 0 })}
          </p>
        </div>
      )}
    </div>
  );
}
