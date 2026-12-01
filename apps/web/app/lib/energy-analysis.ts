// Pure helpers for the Analytics page (GET /api/v1/energy/analysis). Times are
// epoch ms. Calendar maths runs in Asia/Bangkok, which has no DST, so a fixed
// +07:00 offset is exact.
// ponytail: every plant in the field is on Bangkok time; read plant.timezone if that changes.

export const TIMEZONE = "Asia/Bangkok";
const OFFSET = 7 * 3_600_000;
export const HOUR = 3_600_000;

export type Granularity = "hour" | "day" | "month" | "year";
export type Comparison = "previous" | "year" | "target";
export type Range = { from: number; to: number };

/** Grid emission factor, kgCO2e per kWh: TGO (Thailand Greenhouse Gas Management Organization) grid electricity. */
export const GRID_KG_CO2_PER_KWH = 0.4999;

export type AnalysisDevice = {
  deviceId: string; plantId: string; name: string; ratedKw: number | null;
  energyKwh: number; peakKwh: number; dataHours: number; okHours: number;
};
export type EnergyAnalysis = {
  from: string; to: string; timezone: string; generatedAt: string;
  daylightHours: number; hours: Array<[number, number]>; devices: AnalysisDevice[];
};
export type Tariff = {
  currency: string; tou: boolean; ratePeak: number; rateOffPeak: number; ftRate: number;
  discountPct: number; vatPct: number; configured: boolean;
};
export type PlantForecast = {
  plantId: string; factorKwhPerWhm2: number;
  hours: Array<{ time: string; irradianceWm2: number; forecastKwh: number }>;
  days: Array<{ date: string; forecastKwh: number; actualKwh: number | null }>;
};

const parts = (ms: number) => {
  const d = new Date(ms + OFFSET);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth(), d: d.getUTCDate(), h: d.getUTCHours() };
};
const fromLocal = (y: number, m: number, d = 1, h = 0) => Date.UTC(y, m, d, h) - OFFSET;

export function startOf(ms: number, g: Granularity): number {
  const p = parts(ms);
  if (g === "hour") return Math.floor(ms / HOUR) * HOUR;
  if (g === "day") return fromLocal(p.y, p.m, p.d);
  if (g === "month") return fromLocal(p.y, p.m);
  return fromLocal(p.y, 0);
}

/** ms moved by n calendar units (Date.UTC normalises day/month overflow). */
export function addUnits(ms: number, g: Granularity, n: number): number {
  if (g === "hour") return ms + n * HOUR;
  const p = parts(ms);
  if (g === "day") return fromLocal(p.y, p.m, p.d + n, p.h);
  if (g === "month") return fromLocal(p.y, p.m + n, p.d, p.h);
  return fromLocal(p.y + n, p.m, p.d, p.h);
}

export function bucketStarts({ from, to }: Range, g: Granularity): number[] {
  const starts: number[] = [];
  for (let s = startOf(from, g); s < to; s = addUnits(s, g, 1)) starts.push(s);
  return starts;
}

/** Hourly [seconds, kWh] rows summed into the buckets of `starts`. */
export function bucketize(hours: Array<[number, number]>, starts: number[], g: Granularity): number[] {
  const index = new Map(starts.map((s, i) => [s, i]));
  const values = starts.map(() => 0);
  for (const [seconds, kwh] of hours) {
    const i = index.get(startOf(seconds * 1000, g));
    if (i !== undefined) values[i] += kwh;
  }
  return values;
}

/** Local YYYY-MM-DD. */
export function ymd(ms: number): string {
  const p = parts(ms);
  return `${p.y}-${String(p.m + 1).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

export function parseYmd(value: string): number {
  const [y, m, d] = value.split("-").map(Number);
  return fromLocal(y, m - 1, d);
}

export type Preset = "today" | "7d" | "30d" | "month" | "year" | "12m";
export function presetRange(preset: Preset, now: number): Range & { granularity: Granularity } {
  const today = startOf(now, "day");
  const month = startOf(now, "month");
  switch (preset) {
    case "today": return { from: today, to: addUnits(today, "day", 1), granularity: "hour" };
    case "7d": return { from: addUnits(today, "day", -6), to: addUnits(today, "day", 1), granularity: "day" };
    case "30d": return { from: addUnits(today, "day", -29), to: addUnits(today, "day", 1), granularity: "day" };
    case "month": return { from: month, to: addUnits(month, "month", 1), granularity: "day" };
    case "year": return { from: startOf(now, "year"), to: addUnits(startOf(now, "year"), "year", 1), granularity: "month" };
    case "12m": return { from: addUnits(month, "month", -11), to: addUnits(month, "month", 1), granularity: "month" };
  }
}

/** The window the comparison series covers; whole-month ranges step by months. */
export function comparisonRange(range: Range, mode: Comparison): Range | null {
  if (mode === "target") return null;
  if (mode === "year") return { from: addUnits(range.from, "year", -1), to: addUnits(range.to, "year", -1) };
  if (startOf(range.from, "month") === range.from && startOf(range.to, "month") === range.to) {
    const a = parts(range.from), b = parts(range.to);
    const months = (b.y - a.y) * 12 + b.m - a.m;
    return { from: addUnits(range.from, "month", -months), to: range.from };
  }
  return { from: range.from - (range.to - range.from), to: range.from };
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export type Loss = { potential: number; downtime: number; fault: number; under: number };

/**
 * Energy each inverter lost against its site's peers: potential = site median
 * kWh/kWp x its Pmax (same site, same weather). The shortfall is split by the
 * daylight hours it had no data, then fault samples, and the rest is
 * underperformance. Sites with fewer than 3 rated inverters have no peers.
 */
export function peerLoss(devices: AnalysisDevice[], daylightHours: number): Map<string, Loss> {
  const result = new Map<string, Loss>();
  const byPlant = new Map<string, AnalysisDevice[]>();
  for (const d of devices) if (d.ratedKw) byPlant.set(d.plantId, [...(byPlant.get(d.plantId) ?? []), d]);
  for (const rated of byPlant.values()) {
    if (rated.length < 3) continue;
    const peer = median(rated.map((d) => d.energyKwh / d.ratedKw!));
    if (peer <= 0) continue;
    for (const d of rated) {
      const potential = peer * d.ratedKw!;
      const lost = Math.max(0, potential - d.energyKwh);
      const perHour = daylightHours > 0 ? potential / daylightHours : 0;
      const downtime = Math.min(lost, perHour * Math.max(0, daylightHours - d.dataHours));
      const fault = Math.min(lost - downtime, perHour * Math.max(0, d.dataHours - d.okHours));
      result.set(d.deviceId, { potential, downtime, fault, under: lost - downtime - fault });
    }
  }
  return result;
}

/** Billed amount before VAT and the discount given, mirroring MonthlyReport.price on the server. */
export function priceEnergy(totalKwh: number, peakKwh: number, tariff: Tariff): { net: number; discount: number } {
  const energy = tariff.tou ? peakKwh * tariff.ratePeak + (totalKwh - peakKwh) * tariff.rateOffPeak : totalKwh * tariff.ratePeak;
  const subtotal = energy + totalKwh * tariff.ftRate;
  const discount = (subtotal * tariff.discountPct) / 100;
  return { net: subtotal - discount, discount };
}

/** Plant capacity: entered DC, then entered AC, then the inverters' summed Pmax. */
export function plantCapacity(plant: { installedDcKw?: number | null; installedAcKw?: number | null } | undefined, ratedKw: number): { kw: number; source: "dc" | "ac" | "rated" } | null {
  if (plant?.installedDcKw && plant.installedDcKw > 0) return { kw: plant.installedDcKw, source: "dc" };
  if (plant?.installedAcKw && plant.installedAcKw > 0) return { kw: plant.installedAcKw, source: "ac" };
  return ratedKw > 0 ? { kw: ratedKw, source: "rated" } : null;
}

/** Modelled energy (kWh) and plane irradiation (kWh/m2) for one day or hour. */
export type Model = { kwh: number; irradiation: number };

/**
 * A plant's forecast as day and hour maps keyed by local start. Past days come
 * from `days`; today only up to `now`, from `hours`, so it compares with the
 * energy produced so far. Irradiation = forecast / factor (Wh/m2).
 */
export function forecastModel(forecast: PlantForecast, now: number): { days: Map<number, Model>; hours: Map<number, Model> } {
  const today = startOf(now, "day");
  const factor = forecast.factorKwhPerWhm2;
  const days = new Map<number, Model>();
  const hours = new Map<number, Model>();
  if (!(factor > 0)) return { days, hours };
  for (const day of forecast.days) {
    const start = parseYmd(day.date);
    if (start < today) days.set(start, { kwh: day.forecastKwh, irradiation: day.forecastKwh / factor / 1000 });
  }
  const sofar: Model = { kwh: 0, irradiation: 0 };
  for (const hour of forecast.hours) {
    const at = Date.parse(hour.time);
    if (at < today || at + HOUR > now) continue;
    hours.set(at, { kwh: hour.forecastKwh, irradiation: hour.irradianceWm2 / 1000 });
    sofar.kwh += hour.forecastKwh;
    sofar.irradiation += hour.irradianceWm2 / 1000;
  }
  if (hours.size > 0) days.set(today, sofar);
  return { days, hours };
}

/** Sum of the model over [start, min(end, now)); null unless every day (or hour) in it is covered. */
export function modelFor(start: number, end: number, g: Granularity, model: { days: Map<number, Model>; hours: Map<number, Model> }, now: number): Model | null {
  const stop = Math.min(end, now);
  if (stop <= start) return null;
  if (g === "hour") return model.hours.get(start) ?? null;
  const total: Model = { kwh: 0, irradiation: 0 };
  for (let day = start; day < stop; day = addUnits(day, "day", 1)) {
    const m = model.days.get(day);
    if (!m) return null;
    total.kwh += m.kwh;
    total.irradiation += m.irradiation;
  }
  return total;
}

/**
 * Excel-readable CSV (the page prepends a BOM). Text cells such as site and
 * device names are user-entered, so one starting with = + - @ (or tab/CR) is
 * prefixed with ' to stop spreadsheets evaluating it as a formula.
 */
export function toCSV(rows: Array<Array<string | number | null>>): string {
  return rows.map((row) => row.map((cell) => {
    const raw = cell == null ? "" : String(cell);
    const text = typeof cell === "string" && /^[=+\-@\t\r]/.test(cell) ? `'${raw}` : raw;
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  }).join(",")).join("\r\n");
}
