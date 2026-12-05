import { containsMath, renderMarkdown } from "@lokalcbt/shared";
import { useEffect, useMemo, useRef } from "react";

/** Safe Markdown (escaped by construction) + lazily loaded KaTeX for $...$ spans. */
export function Md({
  text,
  className = "",
  mediaUrl,
}: { text: string; className?: string; mediaUrl?: (id: string) => string }) {
  const html = useMemo(() => renderMarkdown(text, { mediaUrl }), [text, mediaUrl]);
  const ref = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run KaTeX whenever the rendered html changes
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
