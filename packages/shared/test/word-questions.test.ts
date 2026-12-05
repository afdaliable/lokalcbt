import { expect, test } from "bun:test";
import { parseWordQuestions } from "../src/word-questions";

test("parses numbered questions, math, media, and shared stimuli", () => {
  const { questions, stimuli } = parseWordQuestions(
    "1. Berapa $x+1$?\n![](media:example)\nA. Satu\nB. Dua\nKunci: b\nPoin: 2,5\nTag: aljabar, bab1\nStimulus: Bacaan\n7. Berikutnya?\nA. Ya\nB. Tidak\nKunci: A\nStimulus: Bacaan | Isi",
  );
  expect(questions.map((q) => q.errors)).toEqual([[], []]);
  expect(questions[0]).toMatchObject({
    row: 1,
    tags: ["aljabar", "bab1"],
    draft: {
      stemMd: "Berapa $x+1$?\n![](media:example)",
      defaultPoints: 2.5,
      answerKey: { correct: "b" },
    },
  });
  expect(stimuli).toEqual([{ title: "Bacaan", content: "Isi" }]);
});

test.each([
  ["Kunci: D", "Kunci tidak ada di opsi"],
  ["Kunci: AB", "Kunci harus satu huruf A–E"],
  ["Kunci: A\nPoin: sembilan", "Poin tidak valid"],
  ["Kunci: A\nStimulus: Tidak ada", 'Stimulus "Tidak ada" tidak didefinisikan'],
  ["A. Ganda\nKunci: A", "ID opsi dobel"],
  ["Kunci: A\n8. Duplikat", "Nomor soal tidak valid atau dobel"],
])("reports malformed %s against question 8", (input, error) => {
  const { questions } = parseWordQuestions(`8. Pertanyaan\nA. Ya\nB. Tidak\n${input}`);
  expect(questions.filter((q) => q.errors.includes(error)).map((q) => q.row)).toEqual([8]);
});
