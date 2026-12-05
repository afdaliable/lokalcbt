import { expect, test } from "bun:test";
import { apiErrorMessage, en, id, t, translate } from "../src/i18n";

test("localizes API errors by machine code while retaining detailed Indonesian errors", () => {
  expect(apiErrorMessage("en", "TOKEN_SALAH", "Token salah.")).toBe(
    "The exam token is invalid or expired.",
  );
  expect(apiErrorMessage("id", "TOKEN_SALAH", "Token salah.")).toBe("Token salah.");
  expect(apiErrorMessage("en", "__proto__", "Unknown")).toBe("The request failed.");
});

test("every Indonesian translation has an English entry with the same parameters", () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(id).sort());
  const parameters = (text: string) => [...new Set(text.match(/\{\w+\}/g))].sort();
  for (const key of Object.keys(id) as (keyof typeof id)[]) {
    expect(en[key].length).toBeGreaterThan(0);
    expect(parameters(en[key])).toEqual(parameters(id[key]));
  }
  expect(t("student.questionNumber", { n: 1, total: 4 })).toBe("Soal 1 dari 4");
  expect(translate("en", "student.questionNumber", { n: 1, total: 4 })).toBe("Question 1 of 4");
});
