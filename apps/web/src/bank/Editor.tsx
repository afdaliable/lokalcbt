import { QUESTION_TYPES, type QuestionType, t } from "@lokalcbt/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useLayoutEffect, useRef, useState } from "react";
import { api } from "../api";
import { ErrorText } from "../ui";
import { Preview } from "./Preview";

const typeLabels = {
  mcq: "type.single",
  mcq_multi: "type.multi",
  true_false: "type.tf",
  matching: "type.matching",
  short_answer: "type.short",
  essay: "type.essay",
} as const satisfies Record<QuestionType, string>;
import { type Draft, type Item, fromApi, newDraft, toApi } from "./draft";

const LETTERS = "abcdefgh";
type Stim = { id: string; title: string; contentMd: string };

function MediaButton({
  onInsert,
  label = t("bank.uploadMedia"),
}: { onInsert: (md: string) => void; label?: string }) {
  const [err, setErr] = useState<unknown>(null);
  const [pending, setPending] = useState(false);
  const insert = useRef(onInsert);
  useLayoutEffect(() => {
    insert.current = onInsert;
  }, [onInsert]);
  return (
    <span className="inline-flex flex-col">
      <label className="btn-ghost min-h-11 cursor-pointer text-xs focus-within:ring-2 focus-within:ring-blue-700">
        {pending ? t("bank.uploading") : label}
        <input
          type="file"
          accept="image/*,audio/*"
          className="sr-only"
          disabled={pending}
          onChange={async (e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setPending(true);
            try {
              const f = new FormData();
              f.set("file", file);
              const r = await api<{ id: string; mime: string }>("/media", { form: f });
              insert.current(
                r.mime.startsWith("audio/") ? `\n[audio](media:${r.id})` : `\n![](media:${r.id})`,
              );
              setErr(null);
            } catch (x) {
              setErr(x);
            } finally {
              setPending(false);
            }
          }}
        />
      </label>
      <ErrorText error={err} />
    </span>
  );
}

function ItemList({
  items,
  onChange,
  min,
  prefix,
  label,
}: {
  items: Item[];
  onChange: (i: Item[]) => void;
  min: number;
  prefix: string;
  label: (i: number) => string;
}) {
  return (
    <div className="space-y-2">
      {items.map((it, i) => (
        <div key={it.id} className="flex flex-wrap items-center gap-2">
          <span className="w-8 text-sm font-semibold">{label(i)}</span>
          <textarea
            className="input min-w-32 flex-1"
            rows={2}
            value={it.text}
            onChange={(e) =>
              onChange(items.map((x) => (x.id === it.id ? { ...x, text: e.target.value } : x)))
            }
            aria-label={`${prefix} ${label(i)}`}
          />
          <button
            type="button"
            className="btn-ghost"
            disabled={items.length <= min}
            onClick={() => onChange(items.filter((x) => x.id !== it.id))}
            aria-label={t("common.delete")}
          >
            ✕
          </button>
          <MediaButton
            label={t("bank.uploadOption", { name: `${prefix} ${label(i)}` })}
            onInsert={(md) =>
              onChange(items.map((x) => (x.id === it.id ? { ...x, text: x.text + md } : x)))
            }
          />
        </div>
      ))}
    </div>
  );
}

export function Editor({ bankId, questionId }: { bankId: string; questionId: string | null }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(newDraft());
  const [loaded, setLoaded] = useState(!questionId);
  useQuery({
    queryKey: ["question", bankId, questionId],
    enabled: !!questionId,
    queryFn: async () => {
      const q = await api(`/banks/${bankId}/questions/${questionId}`);
      setD(fromApi(q));
      setLoaded(true);
      return q;
    },
  });
  const stims = useQuery({
    queryKey: ["stimuli", bankId],
    queryFn: () => api<{ items: Stim[] }>(`/banks/${bankId}/stimuli`),
  });
  const save = useMutation({
    mutationFn: () =>
      questionId
        ? api(`/banks/${bankId}/questions/${questionId}`, { method: "PUT", json: toApi(d) })
        : api(`/banks/${bankId}/questions`, { json: toApi(d) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["questions", bankId] });
      nav({ to: "/bank/$id", params: { id: bankId } });
    },
  });
  const set = (p: Partial<Draft>) => setD({ ...d, ...p });
  const switchType = (type: QuestionType) =>
    setD({
      ...newDraft(type),
      stemMd: d.stemMd,
      explanationMd: d.explanationMd,
      stimulusId: d.stimulusId,
      tags: d.tags,
    });
  const nextId = (items: Item[], p: string) => {
    let n = items.length + 1;
    while (items.some((i) => i.id === `${p}${n}`)) n++;
    return `${p}${n}`;
  };
  const toggle = (id: string) =>
    set({
      correct:
        d.type === "mcq"
          ? [id]
          : d.correct.includes(id)
            ? d.correct.filter((x) => x !== id)
            : [...d.correct, id],
    });

  if (!loaded) return <p>{t("common.loading")}</p>;
  const stimulus = stims.data?.items.find((s) => s.id === d.stimulusId)?.contentMd;
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
      <form
        className="card space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate();
        }}
      >
        <h1 className="text-xl font-bold">{t(questionId ? "editor.edit" : "editor.new")}</h1>
        <div className="grid gap-3 sm:grid-cols-3">
          <label>
            <span className="label">{t("editor.type")}</span>
            <select
              className="input"
              value={d.type}
              disabled={!!questionId}
              onChange={(e) => switchType(e.target.value as QuestionType)}
            >
              {QUESTION_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(typeLabels[type])}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="label">{t("editor.points")}</span>
            <input
              className="input"
              type="number"
              min={0.5}
              step={0.5}
              value={d.points}
              onChange={(e) => set({ points: Number(e.target.value) })}
            />
          </label>
          <label>
            <span className="label">{t("editor.tags")}</span>
            <input
              className="input"
              value={d.tags}
              onChange={(e) => set({ tags: e.target.value })}
              placeholder={t("editor.tagExample")}
            />
          </label>
        </div>
        <label className="block">
          <span className="label">{t("editor.stimulus")}</span>
          <select
            className="input"
            value={d.stimulusId}
            onChange={(e) => set({ stimulusId: e.target.value })}
          >
            <option value="">{t("editor.noStimulus")}</option>
            {stims.data?.items.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="stem" className="label mb-0">
              {t("editor.stem")}
            </label>
            <MediaButton onInsert={(md) => set({ stemMd: d.stemMd + md })} />
          </div>
          <textarea
            id="stem"
            className="input min-h-28 py-2"
            required
            value={d.stemMd}
            onChange={(e) => set({ stemMd: e.target.value })}
          />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between">
            <label htmlFor="explanation" className="label mb-0">
              {t("grading.explanation")}
            </label>
            <MediaButton onInsert={(md) => set({ explanationMd: d.explanationMd + md })} />
          </div>
          <textarea
            id="explanation"
            className="input min-h-24 py-2"
            value={d.explanationMd}
            onChange={(e) => set({ explanationMd: e.target.value })}
          />
        </div>

        {(d.type === "mcq" || d.type === "mcq_multi") && (
          <fieldset className="space-y-2">
            <legend className="label">
              {t(d.type === "mcq" ? "editor.single" : "editor.multi")}
            </legend>
            {d.opts.map((o, i) => (
              <div key={o.id} className="flex flex-wrap items-center gap-2">
                <input
                  type={d.type === "mcq" ? "radio" : "checkbox"}
                  name="key"
                  checked={d.correct.includes(o.id)}
                  onChange={() => toggle(o.id)}
                  aria-label={t("editor.key", { n: String.fromCharCode(65 + i) })}
                  className="size-5"
                />
                <span className="w-6 font-semibold">{String.fromCharCode(65 + i)}</span>
                <textarea
                  className="input min-w-32 flex-1"
                  rows={2}
                  value={o.text}
                  onChange={(e) =>
                    set({
                      opts: d.opts.map((x) => (x.id === o.id ? { ...x, text: e.target.value } : x)),
                    })
                  }
                  aria-label={t("editor.option", { n: String.fromCharCode(65 + i) })}
                />
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={d.opts.length <= 2}
                  onClick={() =>
                    set({
                      opts: d.opts.filter((x) => x.id !== o.id),
                      correct: d.correct.filter((x) => x !== o.id),
                    })
                  }
                  aria-label={t("editor.removeOption")}
                >
                  ✕
                </button>
                <MediaButton
                  label={t("bank.uploadOption", { name: String.fromCharCode(65 + i) })}
                  onInsert={(md) =>
                    set({
                      opts: d.opts.map((x) => (x.id === o.id ? { ...x, text: x.text + md } : x)),
                    })
                  }
                />
              </div>
            ))}
            <button
              type="button"
              className="btn-ghost"
              disabled={d.opts.length >= 8}
              onClick={() =>
                set({
                  opts: [
                    ...d.opts,
                    {
                      id: LETTERS.split("").find((l) => !d.opts.some((x) => x.id === l)) ?? "z",
                      text: "",
                    },
                  ],
                })
              }
            >
              {t("editor.addOption")}
            </button>
            {d.type === "mcq_multi" && (
              <label className="block">
                <span className="label">{t("editor.scoring")}</span>
                <select
                  className="input"
                  value={d.mode}
                  onChange={(e) => set({ mode: e.target.value as Draft["mode"] })}
                >
                  <option value="">{t("editor.allCorrect")}</option>
                  <option value="proportional">{t("editor.proportional")}</option>
                </select>
              </label>
            )}
          </fieldset>
        )}

        {d.type === "true_false" && (
          <fieldset className="space-y-2">
            <legend className="label">{t("editor.statements")}</legend>
            {d.stmts.map((s, i) => (
              <div key={s.id} className="flex flex-wrap items-center gap-2">
                <span className="w-6 font-semibold">{i + 1}</span>
                <textarea
                  className="input min-w-32 flex-1"
                  rows={2}
                  value={s.text}
                  onChange={(e) =>
                    set({
                      stmts: d.stmts.map((x) =>
                        x.id === s.id ? { ...x, text: e.target.value } : x,
                      ),
                    })
                  }
                  aria-label={t("editor.statement", { n: i + 1 })}
                />
                <select
                  className="input w-28"
                  value={s.answer ? "B" : "S"}
                  onChange={(e) =>
                    set({
                      stmts: d.stmts.map((x) =>
                        x.id === s.id ? { ...x, answer: e.target.value === "B" } : x,
                      ),
                    })
                  }
                  aria-label={t("editor.key", { n: i + 1 })}
                >
                  <option value="B">{t("student.trueLabel")}</option>
                  <option value="S">{t("student.falseLabel")}</option>
                </select>
                <MediaButton
                  label={t("bank.uploadOption", { name: i + 1 })}
                  onInsert={(md) =>
                    set({
                      stmts: d.stmts.map((x) => (x.id === s.id ? { ...x, text: x.text + md } : x)),
                    })
                  }
                />
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={d.stmts.length <= 1}
                  onClick={() => set({ stmts: d.stmts.filter((x) => x.id !== s.id) })}
                >
                  ✕
                </button>
              </div>
            ))}
            <button
              type="button"
              className="btn-ghost"
              disabled={d.stmts.length >= 8}
              onClick={() =>
                set({ stmts: [...d.stmts, { id: nextId(d.stmts, "s"), text: "", answer: true }] })
              }
            >
              {t("editor.addStatement")}
            </button>
            <label className="block">
              <span className="label">{t("editor.scoring")}</span>
              <select
                className="input"
                value={d.mode}
                onChange={(e) => set({ mode: e.target.value as Draft["mode"] })}
              >
                <option value="">{t("editor.perStatement")}</option>
                <option value="all_or_nothing">{t("editor.allCorrect")}</option>
              </select>
            </label>
          </fieldset>
        )}

        {d.type === "matching" && (
          <fieldset className="space-y-3">
            <legend className="label">{t("editor.pairs")}</legend>
            {d.left.map((l, i) => (
              <div
                key={l.id}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2"
              >
                <span className="w-6 font-semibold">{i + 1}</span>
                <textarea
                  className="input"
                  rows={2}
                  value={l.text}
                  onChange={(e) =>
                    set({
                      left: d.left.map((x) => (x.id === l.id ? { ...x, text: e.target.value } : x)),
                    })
                  }
                  aria-label={t("editor.left", { n: i + 1 })}
                />
                <span>→</span>
                <select
                  className="input"
                  value={d.pairs[l.id] ?? ""}
                  onChange={(e) => set({ pairs: { ...d.pairs, [l.id]: e.target.value } })}
                  aria-label={t("editor.pair", { n: i + 1 })}
                >
                  <option value="">{t("common.choose")}</option>
                  {d.right.map((r, ri) => (
                    <option key={r.id} value={r.id}>
                      {ri + 1}. {r.text}
                    </option>
                  ))}
                </select>
                <div className="col-start-2 col-span-3">
                  <MediaButton
                    label={t("bank.uploadOption", { name: i + 1 })}
                    onInsert={(md) =>
                      set({
                        left: d.left.map((x) => (x.id === l.id ? { ...x, text: x.text + md } : x)),
                      })
                    }
                  />
                </div>
              </div>
            ))}
            <button
              type="button"
              className="btn-ghost"
              disabled={d.left.length >= 8}
              onClick={() => set({ left: [...d.left, { id: nextId(d.left, "l"), text: "" }] })}
            >
              {t("editor.addLeft")}
            </button>
            <p className="label">{t("editor.rightHint")}</p>
            <ItemList
              items={d.right}
              onChange={(right) => set({ right })}
              min={2}
              prefix={t("editor.right")}
              label={(i) => String(i + 1)}
            />
            <button
              type="button"
              className="btn-ghost"
              disabled={d.right.length >= 8}
              onClick={() => set({ right: [...d.right, { id: nextId(d.right, "r"), text: "" }] })}
            >
              {t("editor.addRight")}
            </button>
          </fieldset>
        )}

        {d.type === "short_answer" && (
          <div className="space-y-3">
            <label className="block">
              <span className="label">{t("editor.accepted")}</span>
              <textarea
                className="input min-h-20 py-2"
                value={d.accepted}
                onChange={(e) => set({ accepted: e.target.value })}
              />
            </label>
            <label className="block">
              <span className="label">{t("editor.tolerance")}</span>
              <input
                className="input"
                type="number"
                step="any"
                min={0}
                value={d.tol}
                onChange={(e) => set({ tol: e.target.value })}
              />
            </label>
          </div>
        )}

        {d.type === "essay" && (
          <label className="block">
            <span className="label">{t("editor.rubric")}</span>
            <textarea
              className="input min-h-24 py-2"
              value={d.rubric}
              onChange={(e) => set({ rubric: e.target.value })}
            />
          </label>
        )}

        <ErrorText error={save.error} />
        <div className="flex gap-2">
          <button type="submit" className="btn" disabled={save.isPending}>
            {t("editor.save")}
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => nav({ to: "/bank/$id", params: { id: bankId } })}
          >
            {t("editor.cancel")}
          </button>
        </div>
      </form>
      <aside aria-label={t("editor.preview")} className="lg:sticky lg:top-4 lg:self-start">
        <p className="mb-2 text-center text-sm text-slate-600">{t("editor.previewHint")}</p>
        <Preview d={d} stimulus={stimulus} />
      </aside>
    </div>
  );
}
