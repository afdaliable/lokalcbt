import { t } from "@lokalcbt/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api } from "../api";
import { Empty, ErrorText } from "../ui";

type Reference =
  | { kind: "question"; bankId: string; questionId: string }
  | { kind: "option"; bankId: string; questionId: string; optionId: string | null }
  | { kind: "stimulus"; bankId: string; stimulusId: string }
  | { kind: "exam"; examId: string };
type Asset = {
  id: string;
  originalName: string | null;
  mime: string;
  size: number;
  references: Reference[];
};
export function Media() {
  const qc = useQueryClient();
  const inventory = useQuery({
    queryKey: ["media"],
    queryFn: () => api<{ items: Asset[] }>("/media"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/media/${id}`, { method: "DELETE" }),
    onSettled: () => qc.invalidateQueries({ queryKey: ["media"] }),
  });
  return (
    <section className="space-y-4">
      <h1 className="text-xl font-bold">{t("media.title")}</h1>
      <ErrorText error={inventory.error ?? remove.error} />
      {inventory.isLoading && <p>{t("common.loading")}</p>}
      {inventory.data?.items.length === 0 && (
        <Empty>
          {t("media.empty")}{" "}
          <Link to="/bank" className="inline-flex items-center underline">
            {t("exam.bank")}
          </Link>
        </Empty>
      )}
      <ul className="space-y-2">
        {inventory.data?.items.map((item) => (
          <li key={item.id} className="card space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 break-all">
                <a
                  href={`/media/${item.id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center font-semibold underline"
                >
                  {item.originalName ?? item.id}
                </a>
                <p>
                  {t("media.size", { size: new Intl.NumberFormat("id-ID").format(item.size) })} ·{" "}
                  {item.mime}
                </p>
              </div>
              <button
                type="button"
                className="btn-danger disabled:opacity-50"
                disabled={remove.isPending || item.references.length > 0}
                onClick={() => {
                  if (confirm(t("media.confirm"))) remove.mutate(item.id);
                }}
              >
                {t("common.delete")}
              </button>
            </div>
            {item.references.length === 0 ? (
              <p>{t("media.unused")}</p>
            ) : (
              <>
                <h2 className="font-semibold">{t("media.usage", { n: item.references.length })}</h2>
                <ul className="space-y-1">
                  {item.references.map((ref) => (
                    <li key={JSON.stringify(ref)} className="break-all">
                      {ref.kind === "exam" ? (
                        <Link
                          to="/ujian-admin/$id"
                          params={{ id: ref.examId }}
                          className="inline-flex items-center underline"
                        >
                          {t("media.exam", { id: ref.examId })}
                        </Link>
                      ) : ref.kind === "stimulus" ? (
                        <Link
                          to="/bank/$id"
                          params={{ id: ref.bankId }}
                          className="inline-flex items-center underline"
                        >
                          {t("media.stimulus", { id: ref.stimulusId })}
                        </Link>
                      ) : (
                        <Link
                          to="/bank/$id/soal/$qid"
                          params={{ id: ref.bankId, qid: ref.questionId }}
                          className="inline-flex items-center underline"
                        >
                          {ref.kind === "question"
                            ? t("media.question", { id: ref.questionId })
                            : t("media.option", {
                                id: ref.questionId,
                                option: ref.optionId ?? "–",
                              })}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
