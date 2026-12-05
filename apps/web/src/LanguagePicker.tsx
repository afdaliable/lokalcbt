import {
  type LanguagePreference,
  languagePreference,
  setLanguagePreference,
  t,
} from "@lokalcbt/shared";

export function LanguagePicker() {
  return (
    <label className="flex items-center gap-2 text-sm">
      {t("common.language")}
      <select
        className="input w-auto min-w-0"
        value={languagePreference()}
        onChange={(event) => {
          setLanguagePreference(event.target.value as LanguagePreference);
          location.reload();
        }}
      >
        <option value="school">{t("common.useSchoolLanguage")}</option>
        <option value="id">Bahasa Indonesia</option>
        <option value="en">English</option>
      </select>
    </label>
  );
}
