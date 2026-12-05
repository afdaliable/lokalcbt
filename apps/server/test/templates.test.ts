import { expect, test } from "bun:test";
import { join } from "node:path";
import { createDb } from "../src/db/client";
import { SHEET_OF, parseBankWorkbook } from "../src/lib/bank-excel";
import { parseStudentRows } from "../src/modules/import";

const template = (name: string) => Bun.file(join(import.meta.dir, "../../../templates", name));

test("tracked student workbook is accepted by the student importer", async () => {
  const db = createDb(":memory:");
  try {
    const rows = parseStudentRows(db, await template("import-siswa.xlsx").arrayBuffer());
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.status === "valid")).toBe(true);
  } finally {
    db.sqlite.close();
  }
});

test("tracked question workbook is accepted with one example per question type", async () => {
  const { questions } = parseBankWorkbook(
    await template("import-soal.xlsx").arrayBuffer(),
    () => null,
  );
  expect(questions.map((row) => row.sheet)).toEqual(Object.values(SHEET_OF));
  expect(questions.flatMap((row) => row.errors)).toEqual([]);
});
