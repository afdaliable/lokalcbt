import { type MatchOptions, type Opt, type QuestionType, type Stmt, t } from "@lokalcbt/shared";
import { type ReactNode, useEffect, useState } from "react";
import { apiFetch } from "../api";
import { Md } from "./Md";

type Review = {
  questionId: string;
  type: QuestionType;
  stemMd: string;
  options: unknown;
  value: unknown;
  answerKey: Record<string, unknown> | null;
  explanationMd: string | null;
};
type Result = {
  attemptId: string;
  examName: string;
  sessionName: string;
  score: number | null;
  passed: boolean | null;
  review: Review[] | null;
};
const button = "min-h-11 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium";
const format = (score: number) => score.toLocaleString("id-ID", { maximumFractionDigits: 2 });
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

function answers(item: Review, isKey: boolean): string[] {
  const key = item.answerKey;
  switch (item.type) {
    case "mcq":
    case "mcq_multi": {
      const selected = isKey ? key?.correct : item.value;
      const ids = Array.isArray(selected) ? selected : [selected];
      return (Array.isArray(item.options) ? (item.options as Opt[]) : [])
        .filter(({ id }) => ids.includes(id))
        .map(({ text_md, media_id }) =>
          [text_md, media_id ? `![](media:${media_id})` : ""].filter(Boolean).join(" "),
        );
    }
    case "true_false": {
      const values = record(isKey ? key?.answers : item.value);
      return (Array.isArray(item.options) ? (item.options as Stmt[]) : []).flatMap(
        ({ id, statement_md }) =>
          typeof values[id] === "boolean"
            ? [`${statement_md} — ${t(values[id] ? "grading.true" : "grading.false")}`]
            : [],
      );
    }
    case "matching": {
      const pairs = record(isKey ? key?.pairs : item.value);
      const opts = item.options as MatchOptions | null;
      return (opts?.left ?? []).flatMap(({ id, text_md }) => {
        const right = opts?.right.find((option) => option.id === pairs[id]);
        return right ? [`${text_md} → ${right.text_md}`] : [];
      });
    }
    case "short_answer":
    case "essay": {
      const value = isKey ? key?.accepted : item.value;
      return (Array.isArray(value) ? value : [value]).filter(
        (part): part is string => typeof part === "string" && !!part.trim(),
      );
    }
  }
}

export function Results({
  onBack,
  attemptId,
  languagePicker,
}: {
  onBack?: () => void;
  attemptId?: string;
  languagePicker?: ReactNode;
}) {
  const [data, setData] = useState<Result[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    apiFetch<{ results: Result[] }>("/api/student/results", { signal: controller.signal })
      .then(({ results }) => setData(results))
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setError(error instanceof Error ? error.message : String(error));
      });
    return () => controller.abort();
  }, []);
  if (attemptId) {
    const score = data?.find((result) => result.attemptId === attemptId)?.score;
    return score == null ? null : (
      <p className="font-semibold">{t("grading.scoreValue", { score: format(score) })}</p>
    );
  }
  return (
    <main className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} onClick={onBack}>
          {t("student.dashboardTitle")}
        </button>
        {languagePicker}
      </div>
      <h1 className="text-xl font-bold">{t("grading.myResults")}</h1>
      {error ? (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      ) : !data ? (
        <p>{t("common.loading")}</p>
      ) : (
        !data.length && (
          <p className="rounded-xl border border-slate-200 bg-white p-4">
            {t("grading.noStudentResults")}
          </p>
        )
      )}
      {data?.map((result) => (
        <article
          className="space-y-3 rounded-xl border border-slate-200 bg-white p-4"
          key={result.attemptId}
        >
          <h2 className="break-words font-semibold">
            {result.examName} · {result.sessionName}
          </h2>
          <p>
            {result.score === null
              ? t("grading.noScore")
              : t("grading.scoreValue", { score: format(result.score) })}
            {result.passed !== null && (
              <> · {t(result.passed ? "grading.passed" : "grading.failed")}</>
            )}
          </p>
          {result.review && (
            <details>
              <summary className="min-h-11 cursor-pointer py-3 font-medium underline">
                {t("grading.review")}
              </summary>
              <ol className="list-decimal space-y-3 pl-5">
                {result.review.map((item) => {
                  const student = answers(item, false);
                  const key = answers(item, true);
                  return (
                    <li key={item.questionId} className="space-y-2 border-t border-slate-200 pt-3">
                      <Md text={item.stemMd} />
                      <p className="font-medium">{t("grading.yourAnswer")}</p>
                      {student.length ? (
                        [...new Set(student)].map((answer) =>
                          item.type === "essay" || item.type === "short_answer" ? (
                            <p className="whitespace-pre-wrap break-words" key={answer}>
                              {answer}
                            </p>
                          ) : (
                            <Md key={answer} text={answer} />
                          ),
                        )
                      ) : (
                        <p>{t("grading.noAnswer")}</p>
                      )}
                      {!!key.length && (
                        <>
                          <p className="font-medium">{t("grading.correctAnswer")}</p>
                          {[...new Set(key)].map((answer) => (
                            <Md key={answer} text={answer} />
                          ))}
                        </>
                      )}
                      {item.explanationMd && (
                        <Md text={item.explanationMd} className="rounded-lg bg-slate-100 p-3" />
                      )}
                    </li>
                  );
                })}
              </ol>
            </details>
          )}
        </article>
      ))}
    </main>
  );
}
