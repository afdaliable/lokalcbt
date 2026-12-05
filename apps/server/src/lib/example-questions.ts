import type { QuestionDraft } from "@lokalcbt/shared";

const option = (id: string, text_md: string) => ({ id, text_md });
type Examples = {
  choose: [string, string, string];
  multiple: [string, string, string, string];
  statement: [string, string];
  match: [string, string, string, string, string];
  short: [string, string];
  essay: [string, string];
};

function questions(e: Examples): QuestionDraft[] {
  return [
    {
      type: "mcq",
      defaultPoints: 1,
      stemMd: e.choose[0],
      options: [option("a", e.choose[1]), option("b", e.choose[2])],
      answerKey: { correct: "a" },
    },
    {
      type: "mcq_multi",
      defaultPoints: 2,
      stemMd: e.multiple[0],
      options: [option("a", e.multiple[1]), option("b", e.multiple[2]), option("c", e.multiple[3])],
      answerKey: { correct: ["a", "b"] },
      scoring: { mode: "proportional" },
    },
    {
      type: "true_false",
      defaultPoints: 2,
      stemMd: "Tentukan apakah setiap pernyataan benar atau salah.",
      options: [
        { id: "a", statement_md: e.statement[0] },
        { id: "b", statement_md: e.statement[1] },
      ],
      answerKey: { answers: { a: true, b: false } },
    },
    {
      type: "matching",
      defaultPoints: 2,
      stemMd: e.match[0],
      options: {
        left: [option("a", e.match[1]), option("b", e.match[2])],
        right: [option("c", e.match[4]), option("d", e.match[3])],
      },
      answerKey: { pairs: { a: "d", b: "c" } },
    },
    {
      type: "short_answer",
      defaultPoints: 1,
      stemMd: e.short[0],
      options: null,
      answerKey: { accepted: [e.short[1]] },
    },
    {
      type: "essay",
      defaultPoints: 5,
      stemMd: e.essay[0],
      options: null,
      answerKey: { rubric_md: e.essay[1], max_points: 5 },
    },
  ];
}

export function mathQuestions(n = 2) {
  return questions({
    choose: [`Berapa hasil $${n}^2$?`, String(n ** 2), String(n ** 2 + 1)],
    multiple: [`Pilih semua kelipatan $${n}$.`, String(n * 2), String(n * 3), String(n * 3 + 1)],
    statement: [`$${n} + 1 = ${n + 1}$`, `$${n} - 1 = ${n}$`],
    match: [
      "Pasangkan operasi dan hasilnya.",
      `$${n} + 2$`,
      `$${n} + 3$`,
      String(n + 2),
      String(n + 3),
    ],
    short: [`Berapa hasil $${n} \\times 4$?`, String(n * 4)],
    essay: [
      `Jelaskan cara menghitung $${n} \\times 3$ dengan penjumlahan.`,
      "3 poin untuk cara, 2 poin untuk hasil.",
    ],
  });
}

export function readingQuestions(name: string) {
  return questions({
    choose: ["Siapa yang mengajak temannya membaca?", name, "Penjaga perpustakaan"],
    multiple: [
      "Pilih dua kegiatan dalam bacaan.",
      "Membaca buku",
      "Merangkum bacaan",
      "Bermain bola",
    ],
    statement: [`${name} mengajak teman membaca.`, "Mereka bermain di lapangan."],
    match: [
      "Pasangkan kegiatan dan tempatnya.",
      "Membaca",
      "Menulis rangkuman",
      "Perpustakaan",
      "Kelas",
    ],
    short: ["Di mana mereka membaca?", "perpustakaan"],
    essay: [
      "Jelaskan manfaat merangkum setelah membaca.",
      "3 poin untuk manfaat yang tepat, 2 poin untuk alasan.",
    ],
  });
}

export function scienceQuestions(plant: string, illustration: string) {
  return questions({
    choose: [
      `Bagian apa yang menyerap air dari tanah pada tanaman ${plant}?\n\n${illustration}`,
      "Akar",
      "Bunga",
    ],
    multiple: [`Apa yang dibutuhkan tanaman ${plant} untuk tumbuh?`, "Air", "Cahaya", "Plastik"],
    statement: [`Tanaman ${plant} membutuhkan air.`, "Akar biasanya tumbuh di udara tanpa tanah."],
    match: [
      `Pasangkan bagian tanaman ${plant} dan fungsinya.`,
      "Akar",
      "Daun",
      "Menyerap air",
      "Membuat makanan",
    ],
    short: [`Apa bagian tanaman ${plant} yang umumnya berwarna hijau?`, "daun"],
    essay: [
      `Jelaskan apa yang terjadi bila tanaman ${plant} tidak mendapat cahaya.`,
      "3 poin untuk kaitan dengan fotosintesis, 2 poin untuk akibat.",
    ],
  });
}
