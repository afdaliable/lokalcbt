import { describe, expect, test } from "bun:test";
import { PASSWORD_ALPHABET, generatePassword, guessGradeLevel, normalizeUsername } from "../src";

describe("shared", () => {
  test("password has no ambiguous chars", () => {
    for (let i = 0; i < 200; i++) expect(generatePassword()).toMatch(/^[^0O1lI]{6}$/);
    expect(PASSWORD_ALPHABET).not.toMatch(/[0O1lI]/);
  });
  test("normalizeUsername", () => expect(normalizeUsername("  AbC ")).toBe("abc"));
  test("guessGradeLevel", () => {
    expect(guessGradeLevel("X-1")).toBe(10);
    expect(guessGradeLevel("XII IPA 2")).toBe(12);
    expect(guessGradeLevel("7A")).toBe(7);
    expect(guessGradeLevel("Xenon")).toBe(null);
  });
});
