/**
 * Limited Markdown -> safe HTML. Everything is HTML-escaped first, then a small allowlist of
 * patterns is turned into tags, so no user text can introduce script/attributes.
 * Supported: paragraphs, line breaks, **bold**, *italic*, `code`, -/1. lists,
 * ![alt](media:ID), [audio](media:ID) and $math$ / $$math$$ (left as spans for KaTeX).
 */
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c,
  );

export type MarkdownOptions = { mediaUrl?: (id: string) => string };
const MEDIA_ID = "[A-Za-z0-9_-]{1,64}";

export const containsMath = (md: string) => /\$[^$]+\$/.test(md);

export function renderMarkdown(md: string, opts: MarkdownOptions = {}): string {
  const mediaUrl = opts.mediaUrl ?? ((id: string) => `/media/${id}`);
  const stash: string[] = [];
  const keep = (html: string) => {
    stash.push(html);
    return `\uE000${stash.length - 1}\uE000`;
  };
  let t = md.replace(/\r\n?/g, "\n").replaceAll("\uE000", "");
  // math first, so markdown characters inside formulas are untouched
  t = t.replace(/\$\$([^$]+?)\$\$/g, (_, tex: string) =>
    keep(`<span class="math" data-display="1">${esc(tex)}</span>`),
  );
  t = t.replace(/\$([^$\n]+?)\$/g, (_, tex: string) =>
    keep(`<span class="math">${esc(tex)}</span>`),
  );
  t = t.replace(/`([^`\n]+)`/g, (_, code: string) => keep(`<code>${esc(code)}</code>`));
  t = t.replace(
    new RegExp(`!\\[([^\\]\\n]*)\\]\\(media:(${MEDIA_ID})\\)`, "g"),
    (_, alt: string, id: string) =>
      keep(`<img src="${esc(mediaUrl(id))}" alt="${esc(alt)}" loading="lazy">`),
  );
  t = t.replace(new RegExp(`\\[audio\\]\\(media:(${MEDIA_ID})\\)`, "g"), (_, id: string) =>
    keep(`<audio controls preload="none" src="${esc(mediaUrl(id))}"></audio>`),
  );
  t = esc(t);
  const inline = (s: string) =>
    s
      .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");

  const out: string[] = [];
  let list: "ul" | "ol" | null = null;
  const closeList = () => {
    if (list) out.push(`</${list}>`);
    list = null;
  };
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${para.map(inline).join("<br>")}</p>`);
    para = [];
  };
  for (const line of t.split("\n")) {
    const li = line.match(/^\s*(?:([-*])|(\d+)[.)])\s+(.*)$/);
    if (li) {
      flush();
      const kind = li[1] ? "ul" : "ol";
      if (list !== kind) {
        closeList();
        out.push(`<${kind}>`);
        list = kind;
      }
      out.push(`<li>${inline(li[3] ?? "")}</li>`);
    } else if (line.trim() === "") {
      flush();
      closeList();
    } else {
      closeList();
      para.push(line);
    }
  }
  flush();
  closeList();
  return out.join("").replace(/\uE000(\d+)\uE000/g, (_, i: string) => stash[Number(i)] ?? "");
}
