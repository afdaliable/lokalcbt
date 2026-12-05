import { id } from "./id";

export { id };
export type TranslationKey = keyof typeof id;

export function t(key: TranslationKey, params?: Readonly<Record<string, string | number>>): string {
  const message: string = Object.hasOwn(id, key) ? id[key] : key;
  return message.replace(/\{(\w+)\}/g, (match, name: string) =>
    params && Object.hasOwn(params, name) ? String(params[name]) : match,
  );
}
