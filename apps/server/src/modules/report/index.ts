import { type Opt, analyzeItems } from "@lokalcbt/shared";
import { Hono } from "hono";
import { z } from "zod";
import { type Env, currentUser, requireRole } from "../../auth/session";
import type { Db } from "../../db/client";
import { parse } from "../../lib/http";
import { writeWorkbook } from "../../lib/xlsx";
import { loadGradingSession, sessionGradingItems, sessionRoster } from "../grading/session";

function scores(db: Db, id: string, passingScore: number) {
  const rows = sessionRoster(db, id).map(({ participantId, student, attempt }) => {
    const gradingStatus = attempt?.gradingStatus ?? null;
    const score =
      gradingStatus === "final" || gradingStatus === "auto_done"
        ? (attempt?.scoreFinal ?? null)
        : null;
    return {
      participantId,
      ...student,
      score,
      scoreRaw: attempt?.scoreRaw ?? null,
      scoreMax: attempt?.scoreMax ?? null,
      gradingStatus,
      passed: score === null ? null : score >= passingScore,
    };
  });
  const values = rows.flatMap(({ score }) => (score === null ? [] : [score]));
  return {
    rows,
    passingScore,
    summary: {
      count: values.length,
      average: values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null,
      highest: values.length ? Math.max(...values) : null,
      lowest: values.length ? Math.min(...values) : null,
      passed: rows.filter((row) => row.passed).length,
    },
  };
}

type Dataset = ReturnType<typeof sessionGradingItems>;
const points = (answer: Dataset["participants"][number]["items"][number]["answer"]) =>
  (answer?.autoPoints ?? 0) + (answer?.manualPoints ?? 0);

function itemAnalysis(dataset: Dataset) {
  const graded = dataset.participants.filter(
    ({ attempt }) => attempt.gradingStatus === "auto_done" || attempt.gradingStatus === "final",
  );
  const includedIds = new Set(
    graded.flatMap(({ items }) => items.map(({ question }) => question.id)),
  );
  const items = [...dataset.questions]
    .filter(([id]) => includedIds.has(id))
    .map(([id, { question, maxPoints }]) => ({
      id,
      maxPoints,
      stemMd: question.stemMd,
      ...(question.type === "mcq"
        ? {
            options: {
              ids: (JSON.parse(question.optionsJson ?? "[]") as Opt[]).map(({ id }) => id),
              correctId: (JSON.parse(question.answerKeyJson) as { correct: string }).correct,
            },
          }
        : {}),
    }));
  const analyzed = analyzeItems(
    items,
    graded.map(({ attempt, items }) => ({
      id: attempt.id,
      total: attempt.scoreRaw ?? 0,
      responses: Object.fromEntries(
        items.map(({ question, answer }) => [
          question.id,
          {
            points: points(answer),
            value: answer ? (JSON.parse(answer.valueJson) as unknown) : null,
          },
        ]),
      ),
    })),
  );
  const labels = new Map(items.map(({ id, stemMd }) => [id, stemMd]));
  return {
    ...analyzed,
    count: graded.length,
    items: analyzed.items.map((row) => ({ ...row, stemMd: labels.get(row.id) ?? "" })),
  };
}

function scoreSheets(rows: ReturnType<typeof scores>["rows"]) {
  const header = ["No", "NISN", "Nama", "L/P", "Nilai", "Tuntas"];
  const grouped = new Map<string | null, { name: string; rows: (string | number)[][] }>();
  for (const row of rows) {
    const group = grouped.get(row.classId) ?? {
      name: row.className ?? "Tanpa kelas",
      rows: [header],
    };
    group.rows.push([
      group.rows.length,
      row.nisn ?? "",
      row.name,
      row.gender ?? "",
      row.score ?? "",
      row.passed === null ? "" : row.passed ? "Ya" : "Tidak",
    ]);
    grouped.set(row.classId, group);
  }
  const used = new Set<string>();
  return Object.fromEntries(
    [...grouped.values()]
      .map(({ name, rows }) => {
        const base =
          name
            .replace(/[\\/?*\[\]:]/g, "-")
            .replace(/^'+|'+$/g, "")
            .trim() || "Kelas";
        let sheetName = base.slice(0, 31);
        for (let i = 2; used.has(sheetName.toLowerCase()); i++) {
          const suffix = ` (${i})`;
          sheetName = base.slice(0, 31 - suffix.length) + suffix;
        }
        used.add(sheetName.toLowerCase());
        return [sheetName, rows];
      })
      .concat(grouped.size ? [] : [["Nilai", [header]]]),
  );
}

export function reportRoutes(db: Db) {
  const r = new Hono<Env>();
  r.use("*", requireRole("admin", "teacher"));
  r.get("/sessions/:id/scores", (c) => {
    const id = c.req.param("id");
    const { exam, session } = loadGradingSession(db, currentUser(c), id);
    return c.json({
      ...scores(db, id, exam.passingScore),
      sessionName: session.name,
      status: session.status,
    });
  });
  r.get("/sessions/:id/item-analysis", (c) => {
    const id = c.req.param("id");
    const { exam } = loadGradingSession(db, currentUser(c), id);
    return c.json(itemAnalysis(sessionGradingItems(db, id, exam)));
  });
  r.get("/sessions/:id/export.xlsx", (c) => {
    const id = c.req.param("id");
    const { exam } = loadGradingSession(db, currentUser(c), id);
    const type = parse(z.enum(["scores", "answers", "items"]), c.req.query("type"));
    let sheets: Record<string, (string | number)[][]>;
    if (type === "scores") sheets = scoreSheets(scores(db, id, exam.passingScore).rows);
    else {
      const dataset = sessionGradingItems(db, id, exam);
      if (type === "answers")
        sheets = {
          Jawaban: [
            [
              "NISN",
              "Nama",
              "Kelas",
              "No. Soal",
              "ID Soal",
              "Soal",
              "Jawaban",
              "Hasil",
              "Poin",
              "Poin Maksimal",
            ],
            ...dataset.participants.flatMap(({ student, items }) =>
              items.map(({ question, answer, maxPoints }, i) => {
                const score =
                  question.type === "essay" && answer?.manualPoints == null ? null : points(answer);
                const value = answer?.valueJson;
                return [
                  student.nisn ?? "",
                  student.name,
                  student.className ?? "",
                  i + 1,
                  question.id,
                  question.stemMd,
                  !value || value === "null" ? "" : value,
                  score === null
                    ? "Belum dinilai"
                    : score === maxPoints
                      ? "Benar"
                      : score > 0
                        ? "Sebagian"
                        : "Salah",
                  score ?? "",
                  maxPoints,
                ];
              }),
            ),
          ],
        };
      else {
        const report = itemAnalysis(dataset);
        sheets = {
          "Analisis Butir": [
            [
              "Soal",
              "Peserta",
              "Kesukaran",
              "Kategori kesukaran",
              "Daya beda",
              "Kategori daya beda",
              "Rekomendasi",
            ],
            ...report.items.map((row) => [
              row.stemMd,
              row.count,
              row.difficulty ?? "",
              row.difficultyCategory ?? "",
              row.discrimination ?? "",
              row.discriminationCategory ?? "",
              row.recommendation ?? "",
            ]),
          ],
          Pengecoh: [
            ["Soal", "Opsi", "Persentase", "Pengecoh mati"],
            ...report.items.flatMap((row) =>
              row.options.map((option) => [
                row.stemMd,
                option.id ?? "Tidak menjawab",
                option.percent,
                option.dead ? "Ya" : "Tidak",
              ]),
            ),
          ],
          Reliabilitas: [
            ["Metode", "Nilai"],
            [report.reliability.method, report.reliability.value ?? ""],
          ],
        };
      }
    }
    return c.body(new Uint8Array(writeWorkbook(sheets)), 200, {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${type}.xlsx"`,
      "Cache-Control": "no-store",
    });
  });
  return r;
}
