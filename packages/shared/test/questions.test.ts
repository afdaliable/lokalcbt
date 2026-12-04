import { describe, expect, test } from "bun:test";
import { type QuestionDraft, containsMath, renderMarkdown, validateQuestion } from "../src";

const base = { stemMd: "Soal?", defaultPoints: 1 };
const mcq = (over: Partial<QuestionDraft> = {}): QuestionDraft => ({
  ...base,
  type: "mcq",
  options: [
    { id: "a", text_md: "1" },
    { id: "b", text_md: "2" },
  ],
  answerKey: { correct: "a" },
  ...over,
});

describe("validateQuestion", () => {
  test("valid mcq", () => expect(validateQuestion(mcq())).toEqual([]));
  test("empty option, missing key, key not in options, <2 options", () => {
    expect(
      validateQuestion(
        mcq({
          options: [
            { id: "a", text_md: "" },
            { id: "b", text_md: "x" },
          ],
        }),
      ),
    ).toContain("Ada opsi yang kosong");
    expect(validateQuestion(mcq({ answerKey: {} }))).toContain("Kunci jawaban belum dipilih");
    expect(validateQuestion(mcq({ answerKey: { correct: "z" } }))).toContain(
      "Kunci tidak ada di opsi",
    );
    expect(validateQuestion(mcq({ options: [{ id: "a", text_md: "x" }] }))).toContain(
      "Minimal 2 opsi",
    );
  });
  test("blank stem and zero points", () => {
    const e = validateQuestion(mcq({ stemMd: "  ", defaultPoints: 0 }));
    expect(e).toContain("Teks soal kosong");
    expect(e).toContain("Poin harus lebih dari 0");
  });
  test("mcq_multi / true_false / matching / short / essay", () => {
    const opts = [
      { id: "a", text_md: "1" },
      { id: "b", text_md: "2" },
    ];
    expect(
      validateQuestion({ ...base, type: "mcq_multi", options: opts, answerKey: { correct: [] } }),
    ).toContain("Pilih minimal satu kunci");
    expect(
      validateQuestion({
        ...base,
        type: "mcq_multi",
        options: opts,
        answerKey: { correct: ["a", "b"] },
      }),
    ).toEqual([]);
    expect(
      validateQuestion({
        ...base,
        type: "true_false",
        options: [{ id: "s1", statement_md: "x" }],
        answerKey: { answers: {} },
      }),
    ).toContain("Setiap pernyataan perlu kunci Benar/Salah");
    const mo = {
      left: [
        { id: "l1", text_md: "a" },
        { id: "l2", text_md: "b" },
      ],
      right: [
        { id: "r1", text_md: "x" },
        { id: "r2", text_md: "y" },
      ],
    };
    expect(
      validateQuestion({
        ...base,
        type: "matching",
        options: mo,
        answerKey: { pairs: { l1: "r1", l2: "r2" } },
      }),
    ).toEqual([]);
    expect(
      validateQuestion({
        ...base,
        type: "matching",
        options: mo,
        answerKey: { pairs: { l1: "r1", l2: "zz" } },
      }),
    ).toContain("Setiap item kiri perlu pasangan yang valid");
    expect(
      validateQuestion({
        ...base,
        type: "short_answer",
        options: null,
        answerKey: { accepted: [" "] },
      }),
    ).toContain("Isi minimal satu jawaban yang diterima");
    expect(
      validateQuestion({ ...base, type: "essay", options: null, answerKey: { max_points: 0 } }),
    ).toContain("Poin maksimal uraian harus lebih dari 0");
  });
});

describe("renderMarkdown", () => {
  test("escapes HTML and cannot inject attributes or scripts", () => {
    const h = renderMarkdown("<script>alert(1)</script> <img src=x onerror=alert(1)> **b**");
    expect(h).not.toContain("<script");
    expect(h).not.toContain("<img src=x");
    expect(h).toContain("&lt;script&gt;");
    expect(h).toContain("<strong>b</strong>");
  });
  test("media ids become img/audio; unsafe ids are not matched", () => {
    expect(renderMarkdown("![gbr](media:01ABC)")).toContain('<img src="/media/01ABC" alt="gbr"');
    expect(renderMarkdown("[audio](media:01ABC)")).toContain(
      '<audio controls preload="none" src="/media/01ABC">',
    );
    expect(renderMarkdown('![x](media:a" onerror="y)')).not.toContain("<img");
    expect(renderMarkdown("[x](javascript:alert(1))")).not.toContain("<a");
  });
  test("math survives untouched; markdown chars inside math ignored", () => {
    const h = renderMarkdown("Hitung $a*b*c$ dan $$x^2 < y$$");
    expect(h).toContain('<span class="math">a*b*c</span>');
    expect(h).toContain('<span class="math" data-display="1">x^2 &lt; y</span>');
    expect(containsMath("$x$")).toBe(true);
    expect(containsMath("harga 5 dolar")).toBe(false);
  });
  test("lists and paragraphs", () => {
    expect(renderMarkdown("- a\n- b")).toBe("<ul><li>a</li><li>b</li></ul>");
    expect(renderMarkdown("1. a\n2. b")).toBe("<ol><li>a</li><li>b</li></ol>");
    expect(renderMarkdown("x\ny\n\nz")).toBe("<p>x<br>y</p><p>z</p>");
  });
  test("attacker cannot forge stash placeholders", () => {
    expect(renderMarkdown("\uE0000\uE000")).not.toContain("undefined");
  });
});
