import { en } from "./en";
import { id } from "./id";

export { en, id };
export { apiErrorMessage } from "./api-errors";
export type TranslationKey = keyof typeof id;
export type Language = "id" | "en";
export type LanguagePreference = Language | "school";

let language: Language = "id";
const preferenceKey = "lcbt-language";
const schoolKey = "lcbt-school-language";

export function languagePreference(): LanguagePreference {
  const saved = typeof localStorage === "undefined" ? null : localStorage.getItem(preferenceKey);
  return saved === "en" || saved === "id" ? saved : "school";
}

export function setLanguagePreference(value: LanguagePreference) {
  if (value === "school") localStorage.removeItem(preferenceKey);
  else localStorage.setItem(preferenceKey, value);
}

export function applySchoolLanguage(schoolLanguage?: unknown) {
  if (schoolLanguage === "id" || schoolLanguage === "en")
    localStorage.setItem(schoolKey, schoolLanguage);
  const preference = languagePreference();
  language =
    preference === "school" ? (localStorage.getItem(schoolKey) === "en" ? "en" : "id") : preference;
  document.documentElement.lang = language;
}

export function currentLanguage(): Language {
  return language;
}

export function translate(
  locale: Language,
  key: TranslationKey,
  params?: Readonly<Record<string, string | number>>,
): string {
  const dictionary = locale === "en" ? en : id;
  const message: string = Object.hasOwn(dictionary, key) ? dictionary[key] : key;
  return message.replace(/\{(\w+)\}/g, (match, name: string) =>
    params && Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}

export function t(key: TranslationKey, params?: Readonly<Record<string, string | number>>): string {
  return translate(language, key, params);
}
