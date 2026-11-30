const number = (value: number, digits: number) => value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** [value, unit] for a kW reading; "—" when unavailable (never a fake 0). */
export function formatPower(kw: number | null | undefined): [string, string] {
  if (kw == null || !Number.isFinite(kw)) return ["—", ""];
  return Math.abs(kw) >= 1000 ? [number(kw / 1000, 2), "MW"] : [number(kw, 1), "kW"];
}

export function formatEnergy(kwh: number | null | undefined): [string, string] {
  if (kwh == null || !Number.isFinite(kwh)) return ["—", ""];
  if (kwh >= 1e6) return [number(kwh / 1e6, 2), "GWh"];
  return kwh >= 1000 ? [number(kwh / 1000, 2), "MWh"] : [number(kwh, 0), "kWh"];
}
