import type { AccentColor } from "./types";
import { t } from "./i18n.ts";

type Preset = { label: string; action: string; hover: string; press: string; subtle: string; onAction: string; darkPress: string; darkSubtle: string };

// "teal" is the stored default key (DB constraint), so it now carries the
// Genesis brand orange; renaming the key would need a migration.
export const ACCENT_PRESETS: Record<AccentColor, Preset> = {
  teal: { label: t("Genesis Orange (ค่าเริ่มต้น)"), action: "#e36414", hover: "#f4782a", press: "#ad4408", subtle: "#fff1e7", onAction: "#0a0a0a", darkPress: "#fb923c", darkSubtle: "#2e1a0d" },
  indigo: { label: "Indigo", action: "#3730a3", hover: "#4338ca", press: "#312e81", subtle: "#eef2ff", onAction: "#ffffff", darkPress: "#a5b4fc", darkSubtle: "#1e1b4b" },
  emerald: { label: "Emerald", action: "#0d6b4f", hover: "#17936b", press: "#064e3b", subtle: "#ecfdf5", onAction: "#ffffff", darkPress: "#6ee7b7", darkSubtle: "#022c22" },
  amber: { label: "Amber", action: "#92590b", hover: "#b9770e", press: "#78350f", subtle: "#fffbeb", onAction: "#ffffff", darkPress: "#fcd34d", darkSubtle: "#2a1a05" },
  rose: { label: "Rose", action: "#9f2b56", hover: "#c2447a", press: "#831843", subtle: "#fff1f2", onAction: "#ffffff", darkPress: "#f9a8d4", darkSubtle: "#2a0a18" },
};

export type Theme = "light" | "dark";
const THEME_KEY = "ygate.theme";

/** Saved choice, else the OS preference. Mirrors the pre-paint script in app/layout.tsx. */
export function currentTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // storage blocked: the choice lasts for this page view only
  }
}

// Inline custom properties beat the stylesheet, so the dark-mode variants of
// the accent (lighter text tint, darker selected fill) are chosen here too.
export function applyAccentColor(accentColor: AccentColor, theme: Theme = currentTheme()) {
  const preset = ACCENT_PRESETS[accentColor] ?? ACCENT_PRESETS.teal;
  const dark = theme === "dark";
  const style = document.documentElement.style;
  style.setProperty("--action", preset.action);
  style.setProperty("--energy", preset.action);
  style.setProperty("--focus", preset.action);
  style.setProperty("--action-hover", preset.hover);
  style.setProperty("--action-press", dark ? preset.darkPress : preset.press);
  style.setProperty("--action-subtle", dark ? preset.darkSubtle : preset.subtle);
  style.setProperty("--nav-active", dark ? preset.darkSubtle : preset.subtle);
  style.setProperty("--on-action", preset.onAction);
}
