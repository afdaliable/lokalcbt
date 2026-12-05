import { containsMath, renderMarkdown } from "@lokalcbt/shared";
import { useEffect, useMemo, useRef } from "react";

/** Safe Markdown (escaped by construction) + lazily loaded KaTeX only when $...$ is present. */
export function Md({ text, className = "" }: { text: string; className?: string }) {
  const html = useMemo(() => renderMarkdown(text), [text]);
  const ref = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run KaTeX whenever rendered html changes
  useEffect(() => {
    const el = ref.current;
    if (!el || !containsMath(text)) return;
    let cancelled = false;
    Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([k]) => {
      if (cancelled) return;
      for (const span of el.querySelectorAll<HTMLElement>(".math")) {
        try {
          k.default.render(span.textContent ?? "", span, {
            displayMode: span.dataset.display === "1",
            throwOnError: false,
          });
        } catch {
          /* leave raw text */
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [text, html]);
  // biome-ignore lint/security/noDangerouslySetInnerHtml: output of renderMarkdown, which escapes all input
  return <div ref={ref} className={`md ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
