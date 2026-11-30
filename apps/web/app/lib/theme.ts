import type { AccentColor } from "./types";

type Preset = { label: string; action: string; hover: string; press: string; subtle: string; onAction: string };

// "teal" is the stored default key (DB constraint), so it now carries the
// Genesis brand orange; renaming the key would need a migration.
export const ACCENT_PRESETS: Record<AccentColor, Preset> = {
  teal: { label: "Genesis Orange (ค่าเริ่มต้น)", action: "#e36414", hover: "#f4782a", press: "#ad4408", subtle: "#fff1e7", onAction: "#0a0a0a" },
  indigo: { label: "Indigo", action: "#3730a3", hover: "#4338ca", press: "#312e81", subtle: "#eef2ff", onAction: "#ffffff" },
  emerald: { label: "Emerald", action: "#0d6b4f", hover: "#17936b", press: "#064e3b", subtle: "#ecfdf5", onAction: "#ffffff" },
  amber: { label: "Amber", action: "#92590b", hover: "#b9770e", press: "#78350f", subtle: "#fffbeb", onAction: "#ffffff" },
  rose: { label: "Rose", action: "#9f2b56", hover: "#c2447a", press: "#831843", subtle: "#fff1f2", onAction: "#ffffff" },
};

export function applyAccentColor(accentColor: AccentColor) {
  const preset = ACCENT_PRESETS[accentColor] ?? ACCENT_PRESETS.teal;
  const style = document.documentElement.style;
  style.setProperty("--action", preset.action);
  style.setProperty("--energy", preset.action);
  style.setProperty("--focus", preset.action);
  style.setProperty("--action-hover", preset.hover);
  style.setProperty("--action-press", preset.press);
  style.setProperty("--action-subtle", preset.subtle);
  style.setProperty("--nav-active", preset.subtle);
  style.setProperty("--on-action", preset.onAction);
}
