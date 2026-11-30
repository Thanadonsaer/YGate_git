// UI language (TH/EN). The Thai source text is the key: `t("บันทึก")` returns
// it unchanged in Thai and looks it up in EN for English, falling back to the
// Thai text when a translation is missing. `{0}`, `{1}` are positional args.
//
// The choice is read once at module load and switching reloads the page, so
// module-level label tables and Intl formatters never hold the old language.
// Content behind the session check renders client-side only, so the server
// render (always Thai) never has to match an English client.
import { EN } from "./i18n-en.ts";

export type Lang = "th" | "en";
const STORAGE_KEY = "ygate.lang";

function readLang(): Lang {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(STORAGE_KEY) === "en" ? "en" : "th";
  } catch {
    return "th";
  }
}

export const LANG: Lang = readLang();
/** Intl locale for dates and numbers in the current language. */
export const LOCALE = LANG === "en" ? "en-GB" : "th-TH";

export function translate(lang: Lang, th: string, args?: ReadonlyArray<string | number | null | undefined>): string {
  const text = lang === "en" ? EN[th] ?? th : th;
  return args ? text.replace(/\{(\d+)\}/g, (match, index: string) => String(args[Number(index)] ?? "")) : text;
}

export function t(th: string, args?: ReadonlyArray<string | number | null | undefined>): string {
  return translate(LANG, th, args);
}

export function setLang(next: Lang) {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // storage blocked: nothing to persist, the reload keeps Thai
  }
  document.documentElement.lang = next;
  window.location.reload();
}
