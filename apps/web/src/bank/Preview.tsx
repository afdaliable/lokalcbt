import { t } from "@lokalcbt/shared";
import { Md } from "./Md";
import type { Draft } from "./draft";

/** Static rendition of how a student sees the question (phone-width frame). */
export function Preview({ d, stimulus }: { d: Draft; stimulus?: string }) {
  return (
    <div className="mx-auto w-full max-w-[360px] rounded-xl border-4 border-slate-700 bg-white p-3 text-[16px] select-none">
      {stimulus && (
        <div className="mb-3 rounded bg-slate-100 p-2 text-sm">
          <Md text={stimulus} />
        </div>
      )}
      <Md text={d.stemMd || `_(${t("editor.placeholder")})_`} className="mb-3" />
      {(d.type === "mcq" || d.type === "mcq_multi") && (
        <ul className="space-y-2">
          {d.opts.map((o, i) => (
            <li
              key={o.id}
              className="flex min-h-11 items-center gap-2 rounded-lg border border-slate-300 px-3"
            >
              <span
                className={`grid size-6 place-items-center border text-xs font-bold ${d.type === "mcq" ? "rounded-full" : "rounded"}`}
              >
                {String.fromCharCode(65 + i)}
              </span>
              <Md text={o.text} />
            </li>
          ))}
        </ul>
      )}
      {d.type === "true_false" && (
        <ul className="space-y-2">
          {d.stmts.map((s) => (
            <li key={s.id} className="rounded-lg border border-slate-300 p-2">
              <Md text={s.text} />
              <div className="mt-1 flex gap-2 text-sm">
                <span className="rounded border px-3 py-2">{t("student.trueLabel")}</span>
                <span className="rounded border px-3 py-2">{t("student.falseLabel")}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {d.type === "matching" && (
        <div className="grid grid-cols-2 gap-2 text-sm">
          <ul className="space-y-2">
            {d.left.map((x) => (
              <li key={x.id} className="rounded border p-2">
                <Md text={x.text} />
              </li>
            ))}
          </ul>
          <ul className="space-y-2">
            {d.right.map((x) => (
              <li key={x.id} className="rounded border bg-slate-50 p-2">
                <Md text={x.text} />
              </li>
            ))}
          </ul>
        </div>
      )}
      {d.type === "short_answer" && (
        <div className="min-h-11 rounded-lg border border-slate-300 px-3 py-2 text-slate-600">
          {t("student.shortAnswerPlaceholder")}
        </div>
      )}
      {d.type === "essay" && (
        <div className="min-h-24 rounded-lg border border-slate-300 px-3 py-2 text-slate-600">
          {t("student.essayPlaceholder")}
        </div>
      )}
    </div>
  );
}
