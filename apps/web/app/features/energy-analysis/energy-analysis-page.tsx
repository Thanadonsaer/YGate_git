"use client";

import { AlertTriangle, ArrowLeft, CheckCircle2, CircleOff, Download, Maximize2, RefreshCw, XCircle } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "../../components/ui/button";
import { DataTable, TableColumn } from "../../components/ui/data-table";
import { FormMessage, TextInput } from "../../components/ui/form";
import { MultiSelect } from "../../components/ui/multi-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { apiJson, downloadBlob, errorMessage } from "../../lib/api";
import {
  GRID_KG_CO2_PER_KWH, HOUR, TIMEZONE, addUnits, bucketStarts, bucketize, comparisonRange, forecastModel, median, modelFor,
  parseYmd, peerLoss, plantCapacity, presetRange, priceEnergy, toCSV, ymd,
  type Comparison, type EnergyAnalysis, type Granularity, type Model, type PlantForecast, type Preset, type Range, type Tariff,
} from "../../lib/energy-analysis";
import { LOCALE, t } from "../../lib/i18n";
import { storePlant } from "../../lib/scope";
import type { Plant } from "../../lib/types";
import { formatEnergy } from "../sites/format";
import { BucketChart, ChartEmpty, HBars, Heatmap, Info, Spark, energyScale, fmt, type Series } from "./charts";

const ALL = "all";
const MAX_DAYS = 800; // server limit (rollup retention + slack)
const HOURLY_MAX_DAYS = 7;
const HEATMAP_DAYS = 31;
const PRESETS: Array<[Preset, string]> = [["today", t("วันนี้")], ["7d", t("7 วัน")], ["30d", t("30 วัน")], ["month", t("เดือนนี้")], ["year", t("ปีนี้")], ["12m", t("12 เดือน")]];
const GRANULARITY: Array<[Granularity, string]> = [["hour", t("รายชั่วโมง")], ["day", t("รายวัน")], ["month", t("รายเดือน")], ["year", t("รายปี")]];
const COMPARISON: Array<[Comparison, string]> = [["previous", t("ช่วงก่อนหน้า")], ["year", t("ปีก่อน")], ["target", t("เป้าหมาย")]];
const NO_TARGET = t("ยังไม่มีการตั้งเป้าหมายการผลิตในระบบ จึงคำนวณไม่ได้");
const DRILL: Partial<Record<Granularity, Granularity>> = { year: "month", month: "day", day: "hour" };

type Filters = Range & { site: string; devices: string[]; granularity: Granularity; comparison: Comparison; preset: Preset | "" };
type Loaded = { current: EnergyAnalysis; previous: EnergyAnalysis | null; now: number };
type Tone = "ok" | "warn" | "bad" | "off";
type Row = {
  id: string; plantId: string; name: string; capacityKw: number | null; capacityNote: string; energyKwh: number;
  specificYield: number | null; pr: number | null; availability: number | null; status: Tone; statusText: string;
};

const labelFormat: Record<Granularity, Intl.DateTimeFormat> = {
  hour: new Intl.DateTimeFormat(LOCALE, { timeZone: TIMEZONE, hour: "2-digit", minute: "2-digit", hour12: false }),
  day: new Intl.DateTimeFormat(LOCALE, { timeZone: TIMEZONE, day: "numeric", month: "short" }),
  month: new Intl.DateTimeFormat(LOCALE, { timeZone: TIMEZONE, month: "short", year: "2-digit" }),
  year: new Intl.DateTimeFormat(LOCALE, { timeZone: TIMEZONE, year: "numeric" }),
};
const dayFormat = new Intl.DateTimeFormat(LOCALE, { timeZone: TIMEZONE, day: "numeric", month: "short" });

function initialFilters(): Filters {
  const site = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("plant");
  return { ...presetRange("7d", Date.now()), site: site ?? ALL, devices: [], comparison: "previous", preset: "7d" };
}

const pct = (value: number | null, digits = 1) => (value == null ? "N/A" : `${fmt(value * 100, digits)}%`);
const change = (now: number | null, before: number | null) => (now == null || before == null || before === 0 ? null : (now - before) / Math.abs(before));
const sum = (values: Array<number | null>) => values.reduce<number>((total, v) => total + (v ?? 0), 0);

/**
 * Analytics ("/energy-analysis"): energy, performance and financial KPIs for
 * one site or the whole portfolio over any range, from the hourly rollup
 * (GET /api/v1/energy/analysis). Expected energy and PR come from the
 * Open-Meteo forecast backcast (last 7 days only); there is no target source,
 * so target metrics show N/A rather than an invented number.
 */
export function EnergyAnalysisPage() {
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [history, setHistory] = useState<Filters[]>([]);
  const [plants, setPlants] = useState<Plant[] | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [inverterOptions, setInverterOptions] = useState<Array<{ label: string; value: string }>>([]);
  const [forecasts, setForecasts] = useState<Record<string, PlantForecast | string>>({});
  const [tariffs, setTariffs] = useState<Record<string, Tariff | null>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    void apiJson<Plant[]>("/api/v1/plants", { messages: { default: t("ไม่สามารถโหลด Plant ได้") } })
      .then((list) => setPlants(list.filter((plant) => plant.isActive)))
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, []);

  // A ?plant= that is not (or no longer) readable falls back to All Sites.
  useEffect(() => {
    if (plants && filters.site !== ALL && !plants.some((plant) => plant.id === filters.site)) setFilters((f) => ({ ...f, site: ALL, devices: [] }));
  }, [plants, filters.site]);

  const update = (patch: Partial<Filters>, drill = false) => {
    const next = { ...filters, ...patch };
    if (patch.site !== undefined && patch.site !== filters.site) {
      next.devices = patch.devices ?? [];
      const params = new URLSearchParams(window.location.search);
      if (next.site === ALL) params.delete("plant");
      else {
        params.set("plant", next.site);
        storePlant(next.site);
      }
      const query = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    }
    if (next.granularity === "hour" && (next.to - next.from) / (24 * HOUR) > HOURLY_MAX_DAYS) next.granularity = "day";
    if (drill) setHistory((stack) => [...stack, filters]);
    setFilters(next);
  };

  const siteReady = plants != null && (filters.site === ALL || plants.some((plant) => plant.id === filters.site));
  const fetchKey = JSON.stringify([filters.site, filters.devices, filters.from, filters.to, filters.comparison]);
  useEffect(() => {
    if (!siteReady) return;
    const controller = new AbortController();
    const query = (range: Range) => {
      const params = new URLSearchParams({ from: new Date(range.from).toISOString(), to: new Date(range.to).toISOString(), tz: TIMEZONE });
      if (filters.site !== ALL) params.set("plants", filters.site);
      if (filters.devices.length > 0) params.set("devices", filters.devices.join(","));
      return apiJson<EnergyAnalysis>(`/api/v1/energy/analysis?${params}`, { signal: controller.signal, messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์ดูข้อมูล Device"), default: t("ไม่สามารถโหลดข้อมูลวิเคราะห์พลังงานได้") } });
    };
    const compare = comparisonRange(filters, filters.comparison);
    setLoading(true);
    setError("");
    void Promise.all([query(filters), compare ? query(compare) : Promise.resolve(null)])
      .then(([current, previous]) => {
        setData({ current, previous, now: Date.now() });
        if (filters.site !== ALL && filters.devices.length === 0) setInverterOptions(current.devices.map((d) => ({ label: d.name, value: d.deviceId })));
      })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(errorMessage(cause)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetchKey stands in for the fields read here; granularity only re-buckets
  }, [siteReady, fetchKey, reload]);

  useEffect(() => { if (filters.site === ALL) setInverterOptions([]); }, [filters.site]);

  // Forecasts (expected energy, irradiance) and tariffs (revenue), once per plant in scope.
  const scopePlants = useMemo(() => [...new Set(data?.current.devices.map((d) => d.plantId))], [data]);
  const needsForecast = data != null && filters.to > data.now - 8 * 24 * HOUR && filters.from < data.now;
  useEffect(() => {
    const missing = scopePlants.filter((id) => !(id in tariffs));
    for (const id of missing) {
      void apiJson<Tariff>(`/api/v1/plants/${encodeURIComponent(id)}/tariff`)
        .then((tariff) => setTariffs((all) => ({ ...all, [id]: tariff })))
        .catch(() => setTariffs((all) => ({ ...all, [id]: null })));
    }
    if (!needsForecast) return;
    // ponytail: one request per site; a portfolio-wide forecast endpoint if sites grow past a few dozen.
    for (const id of scopePlants.filter((plant) => !(plant in forecasts))) {
      void apiJson<PlantForecast>(`/api/v1/plants/${encodeURIComponent(id)}/forecast?tz=${encodeURIComponent(TIMEZONE)}`)
        .then((forecast) => setForecasts((all) => ({ ...all, [id]: forecast })))
        .catch((cause: unknown) => setForecasts((all) => ({ ...all, [id]: errorMessage(cause) })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the maps are caches; re-running on them would refetch nothing
  }, [scopePlants, needsForecast]);

  const view = useMemo(() => (data && plants ? analyse(data, filters, plants, forecasts, tariffs) : null), [data, filters, plants, forecasts, tariffs]);

  const exportCSV = () => {
    if (!view) return;
    const rows: Array<Array<string | number | null>> = [
      ["Period", "Actual (kWh)", "Expected (kWh)", `${COMPARISON.find(([key]) => key === filters.comparison)?.[1]} (kWh)`, "Specific yield (kWh/kWp)", "PR (%)"],
      ...view.starts.map((start, i) => [new Date(start).toISOString(), view.actual[i], view.expected[i], view.compare[i], view.sy[i], view.pr[i] == null ? null : view.pr[i]! * 100]),
      [],
      ["Name", "Site", "Capacity (kW)", "Energy (kWh)", "Specific yield (kWh/kWp)", "PR (%)", "Availability (%)", "Status"],
      ...[...view.sites, ...view.inverters].map((row) => [row.name, view.plantName(row.plantId), row.capacityKw, row.energyKwh, row.specificYield, row.pr == null ? null : row.pr * 100, row.availability == null ? null : row.availability * 100, row.statusText]),
    ];
    const scope = filters.site === ALL ? "all-sites" : plants?.find((p) => p.id === filters.site)?.code ?? "site";
    downloadBlob(new Blob([`﻿${toCSV(rows)}`], { type: "text/csv;charset=utf-8" }), `ygate-energy-${scope}-${ymd(filters.from)}-${ymd(filters.to - 1)}.csv`);
  };

  const pick = (index: number) => {
    const next = DRILL[filters.granularity];
    if (!view || !next) return;
    const from = view.starts[index];
    update({ from, to: addUnits(from, filters.granularity, 1), granularity: next, preset: "" }, true);
  };

  return (
    <div className="content ea-page">
      <div className="section-heading">
        <div>
          <p>Analytics</p>
          <h2>Energy Analysis</h2>
          <div className="header-meta">{t("วิเคราะห์การผลิตพลังงาน ประสิทธิภาพโรงไฟฟ้า และแนวโน้มย้อนหลัง")}</div>
        </div>
        <div className="heading-actions">
          <Button variant="secondary" onClick={exportCSV} disabled={!view} title={t("ดาวน์โหลด CSV (เปิดด้วย Excel ได้)")}><Download size={16} />{t("Export CSV / Excel")}</Button>
          <Button variant="icon" onClick={() => setReload((n) => n + 1)} disabled={loading} title={t("รีเฟรช")} aria-label={t("รีเฟรช")}><RefreshCw size={16} /></Button>
        </div>
      </div>

      <FilterBar filters={filters} plants={plants ?? []} inverters={inverterOptions} update={update} />

      {error && (
        <FormMessage>
          {error} <Button variant="text" onClick={() => setReload((n) => n + 1)}>{t("ลองใหม่")}</Button>
        </FormMessage>
      )}
      {loading && view && <div className="analytics-loading" role="status" aria-live="polite"><span className="ts-loading-track" aria-hidden="true"><i /></span>{t("กำลังโหลดข้อมูล...")}</div>}

      {!view ? (!error && <Skeleton />) : view.empty ? (
        <div className="card"><ChartEmpty text={t("ไม่มี Inverter ที่ตั้ง Register role ด้านพลังงาน (AC_POWER / DAILY_YIELD / TOTAL_YIELD) ในขอบเขตนี้")} /></div>
      ) : (
        <Dashboard view={view} filters={filters} onPick={pick} history={history}
          onBack={() => { const previous = history.at(-1); if (previous) { setHistory((stack) => stack.slice(0, -1)); update(previous); } }}
          onSite={(site) => update({ site }, true)}
          onInverter={(plantId, deviceId) => update({ site: plantId, devices: [deviceId] }, true)} />
      )}
    </div>
  );
}

function FilterBar({ filters, plants, inverters, update }: {
  filters: Filters; plants: Plant[]; inverters: Array<{ label: string; value: string }>; update: (patch: Partial<Filters>) => void;
}) {
  const days = Math.round((filters.to - filters.from) / (24 * HOUR));
  const setDates = (from: number, to: number) => {
    if (!(from < to)) return;
    if ((to - from) / (24 * HOUR) > MAX_DAYS) return;
    update({ from, to, preset: "" });
  };
  return (
    <section className="ea-toolbar" aria-label={t("ตัวกรอง")}>
      <label className="ea-field">
        Site
        <Select value={filters.site} onValueChange={(site) => update({ site })}>
          <SelectTrigger aria-label="Site"><SelectValue placeholder={t("ทุก Site")} /></SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("ทุก Site")}</SelectItem>
            {plants.map((plant) => <SelectItem key={plant.id} value={plant.id}>{plant.name}</SelectItem>)}
          </SelectContent>
        </Select>
      </label>
      <label className="ea-field">
        Inverter
        <MultiSelect value={filters.devices} onValueChange={(devices) => update({ devices })} options={inverters}
          placeholder={filters.site === ALL ? t("เลือก Site ก่อน") : t("ทุก Inverter")} ariaLabel={t("เลือก Inverter")} disabled={filters.site === ALL || inverters.length === 0} />
      </label>
      <label className="ea-field ea-date">
        {t("ตั้งแต่")}
        <TextInput type="date" className="ea-input" value={ymd(filters.from)} max={ymd(filters.to - 1)} onChange={(e) => e.target.value && setDates(parseYmd(e.target.value), filters.to)} />
      </label>
      <label className="ea-field ea-date">
        {t("ถึง")}
        <TextInput type="date" className="ea-input" value={ymd(filters.to - 1)} min={ymd(filters.from)} onChange={(e) => e.target.value && setDates(filters.from, addUnits(parseYmd(e.target.value), "day", 1))} />
      </label>
      <label className="ea-field ea-narrow">
        {t("เปรียบเทียบกับ")}
        <Select value={filters.comparison} onValueChange={(comparison) => update({ comparison: comparison as Comparison })}>
          <SelectTrigger aria-label={t("เปรียบเทียบกับ")}><SelectValue /></SelectTrigger>
          <SelectContent>{COMPARISON.map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent>
        </Select>
      </label>
      <div className="ea-field ea-field-wide">
        {t("ช่วงเวลา")}
        <div className="ea-chips" role="group" aria-label={t("ช่วงเวลาสำเร็จรูป")}>
          {PRESETS.map(([key, label]) => (
            <button key={key} type="button" className="ea-chip" aria-pressed={filters.preset === key} onClick={() => update({ ...presetRange(key, Date.now()), preset: key })}>{label}</button>
          ))}
        </div>
      </div>
      <div className="ea-field ea-gran">
        {t("ความละเอียด")}
        <div className="ea-segmented" role="group" aria-label={t("ความละเอียด")}>
          {GRANULARITY.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={filters.granularity === key} disabled={key === "hour" && days > HOURLY_MAX_DAYS}
              title={key === "hour" && days > HOURLY_MAX_DAYS ? t("รายชั่วโมงใช้ได้กับช่วงไม่เกิน {0} วัน", [HOURLY_MAX_DAYS]) : undefined}
              onClick={() => update({ granularity: key })}>{label}</button>
          ))}
        </div>
      </div>
    </section>
  );
}

type View = NonNullable<ReturnType<typeof analyse>>;

/** Everything the dashboard draws, derived from the loaded data and filters. */
function analyse(data: Loaded, filters: Filters, plants: Plant[], forecasts: Record<string, PlantForecast | string>, tariffs: Record<string, Tariff | null>) {
  const { current, previous, now } = data;
  const g = filters.granularity;
  const starts = bucketStarts(filters, g);
  const ends = starts.map((s) => Math.min(addUnits(s, g, 1), filters.to));
  const elapsed = starts.map((s, i) => Math.max(0, Math.min(ends[i], now) - s) / HOUR);
  const actual = bucketize(current.hours, starts, g).map((v, i) => (elapsed[i] > 0 ? v : null));
  const compareRange = comparisonRange(filters, filters.comparison);
  const compareStarts = compareRange ? bucketStarts(compareRange, g) : [];
  const compareValues = previous ? bucketize(previous.hours, compareStarts, g) : [];
  const compare = starts.map((_, i) => (previous && i < compareValues.length ? compareValues[i] : null));
  const plantById = new Map(plants.map((plant) => [plant.id, plant]));
  const plantName = (id: string) => plantById.get(id)?.name ?? id;
  const deviceFilter = filters.devices.length > 0;
  const plantIds = [...new Set(current.devices.map((d) => d.plantId))];

  // Capacity: the selected inverters' Pmax, else the site's entered capacity or summed Pmax.
  const capacity = new Map(plantIds.map((id) => {
    const devices = current.devices.filter((d) => d.plantId === id);
    const rated = devices.reduce((total, d) => total + (d.ratedKw ?? 0), 0);
    if (deviceFilter) return [id, devices.every((d) => d.ratedKw) ? { kw: rated, source: "rated" as const } : null];
    return [id, plantCapacity(plantById.get(id), rated)];
  }));
  const capacityMissing = plantIds.filter((id) => !capacity.get(id));
  const capacityKw = plantIds.length > 0 && capacityMissing.length === 0 ? plantIds.reduce((total, id) => total + capacity.get(id)!.kw, 0) : null;
  const capacityNA = deviceFilter ? t("Inverter ที่เลือกบางตัวไม่มีค่า Pmax (Register role RATED_POWER)")
    : t("ไม่ทราบกำลังติดตั้งของ: {0} (กรอก Installed DC/AC kW ใน Site หรือตั้ง Register role RATED_POWER)", [capacityMissing.map(plantName).join(", ")]);

  // Weather model (Open-Meteo backcast), only when every site in scope has one.
  const models = new Map(plantIds.flatMap((id) => {
    const forecast = forecasts[id];
    return forecast && typeof forecast !== "string" ? [[id, forecastModel(forecast, now)] as const] : [];
  }));
  const modelReady = !deviceFilter && plantIds.length > 0 && models.size === plantIds.length;
  const modelNA = deviceFilter ? t("ค่าคาดการณ์คำนวณระดับ Site จึงใช้ไม่ได้เมื่อเลือก Inverter")
    : plantIds.some((id) => typeof forecasts[id] === "string") ? t("บาง Site ไม่มีพยากรณ์ (ต้องมีพิกัดและประวัติการผลิต): {0}", [plantIds.filter((id) => typeof forecasts[id] === "string").map(plantName).join(", ")])
      : t("ค่าคาดการณ์และค่าแดด (Open-Meteo) มีเฉพาะ 7 วันล่าสุดและวันนี้");
  const scopeModel = (start: number, end: number, gran: Granularity): (Model & { reference: number | null }) | null => {
    if (!modelReady) return null;
    let kwh = 0, reference: number | null = 0;
    for (const id of plantIds) {
      const m = modelFor(start, end, gran, models.get(id)!, now);
      if (!m) return null;
      kwh += m.kwh;
      const cap = capacity.get(id);
      reference = reference != null && cap ? reference + m.irradiation * cap.kw : null;
    }
    return { kwh, irradiation: 0, reference };
  };
  const bucketModel = starts.map((s, i) => scopeModel(s, ends[i], g));
  const expected = bucketModel.map((m) => m?.kwh ?? null);
  const pr = bucketModel.map((m, i) => (m?.reference && actual[i] != null ? actual[i]! / m.reference : null));
  const sy = actual.map((v) => (v != null && capacityKw ? v / capacityKw : null));

  // KPI totals; PR and expected over the days the weather model covers.
  const totals = (analysis: EnergyAnalysis | null, range: Range | null) => {
    if (!analysis || !range) return null;
    const energy = analysis.devices.reduce((total, d) => total + d.energyKwh, 0);
    const hours = Math.max(0, Math.min(range.to, now) - range.from) / HOUR;
    const days = bucketStarts(range, "day");
    const dayEnergy = bucketize(analysis.hours, days, "day");
    let prEnergy = 0, reference = 0, covered = 0, expectedKwh = 0, expectedActual = 0;
    days.forEach((day, i) => {
      const m = scopeModel(day, addUnits(day, "day", 1), "day");
      if (!m) return;
      covered++;
      expectedKwh += m.kwh;
      expectedActual += dayEnergy[i];
      if (m.reference) { prEnergy += dayEnergy[i]; reference += m.reference; }
    });
    const loss = peerLoss(analysis.devices, analysis.daylightHours);
    const lost = [...loss.values()].reduce((total, l) => ({ downtime: total.downtime + l.downtime, fault: total.fault + l.fault, under: total.under + l.under, potential: total.potential + l.potential }), { downtime: 0, fault: 0, under: 0, potential: 0 });
    // Revenue per site from its own tariff and TOU split.
    let revenue = 0, savings = 0, revenueLoss = 0, priced = 0;
    const currencies = new Set<string>();
    for (const id of new Set(analysis.devices.map((d) => d.plantId))) {
      const tariff = tariffs[id];
      if (!tariff?.configured) continue;
      const devices = analysis.devices.filter((d) => d.plantId === id);
      const kwh = devices.reduce((total, d) => total + d.energyKwh, 0);
      const bill = priceEnergy(kwh, devices.reduce((total, d) => total + d.peakKwh, 0), tariff);
      const lostKwh = devices.reduce((total, d) => { const l = loss.get(d.deviceId); return total + (l ? l.downtime + l.fault + l.under : 0); }, 0);
      revenue += bill.net;
      savings += bill.discount;
      revenueLoss += kwh > 0 ? (lostKwh * bill.net) / kwh : lostKwh * tariff.ratePeak;
      currencies.add(tariff.currency);
      priced++;
    }
    return {
      energy, hours, covered, expectedKwh: covered ? expectedKwh : null, expectedActual,
      pr: reference > 0 ? prEnergy / reference : null,
      sy: capacityKw ? energy / capacityKw : null,
      cf: capacityKw && hours > 0 ? energy / (capacityKw * hours) : null,
      loss: loss.size > 0 ? lost : null,
      revenue: priced && currencies.size === 1 ? revenue : null, savings: priced && currencies.size === 1 ? savings : null,
      revenueLoss: priced && currencies.size === 1 && loss.size > 0 ? revenueLoss : null,
      currency: currencies.size === 1 ? [...currencies][0] : null, priced, mixedCurrency: currencies.size > 1,
      co2: energy * GRID_KG_CO2_PER_KWH / 1000,
    };
  };
  const totalsNow = totals(current, filters)!;
  const before = totals(previous, compareRange);

  // Ranking rows.
  const loss = peerLoss(current.devices, current.daylightHours);
  const availability = (devices: EnergyAnalysis["devices"]) => current.daylightHours > 0 && devices.length > 0 ? devices.reduce((total, d) => total + d.okHours, 0) / (current.daylightHours * devices.length) : null;
  const rangeModel = (id: string) => (models.has(id) && !deviceFilter ? modelFor(filters.from, filters.to, "day", models.get(id)!, now) : null);
  const status = (devices: EnergyAnalysis["devices"], ratio: number | null): [Tone, string] => {
    const avail = availability(devices);
    if (devices.every((d) => d.dataHours === 0 && d.energyKwh === 0)) return ["off", t("ไม่มีข้อมูล")];
    if (avail != null && avail < 0.9) return ["bad", t("Availability ต่ำ")];
    if (ratio != null && ratio < 0.8) return ["warn", t("ผลิตต่ำกว่าเกณฑ์")];
    if (devices.some((d) => d.dataHours > d.okHours)) return ["warn", t("มี Fault")];
    return ["ok", t("ปกติ")];
  };
  const siteYield = new Map(plantIds.map((id) => {
    const cap = capacity.get(id);
    const energy = current.devices.filter((d) => d.plantId === id).reduce((total, d) => total + d.energyKwh, 0);
    return [id, cap ? energy / cap.kw : null];
  }));
  const yields = [...siteYield.values()].filter((v): v is number => v != null);
  const siteMedian = yields.length >= 3 ? median(yields) : null;
  const sourceNote = { dc: t("Installed DC"), ac: t("Installed AC"), rated: t("ผลรวม Pmax ของ Inverter") };
  const sites: Row[] = plantIds.map((id) => {
    const devices = current.devices.filter((d) => d.plantId === id);
    const cap = capacity.get(id);
    const energy = devices.reduce((total, d) => total + d.energyKwh, 0);
    const y = siteYield.get(id) ?? null;
    const m = rangeModel(id);
    const [tone, text] = status(devices, y != null && siteMedian ? y / siteMedian : null);
    return { id, plantId: id, name: plantName(id), capacityKw: cap?.kw ?? null, capacityNote: cap ? sourceNote[cap.source] : "", energyKwh: energy, specificYield: y,
      pr: m && cap && m.irradiation > 0 ? energy / (m.irradiation * cap.kw) : null, availability: availability(devices), status: tone, statusText: text };
  });
  const inverters: Row[] = current.devices.map((d) => {
    const l = loss.get(d.deviceId);
    const m = rangeModel(d.plantId);
    const [tone, text] = status([d], l && l.potential > 0 ? d.energyKwh / l.potential : null);
    return { id: d.deviceId, plantId: d.plantId, name: d.name, capacityKw: d.ratedKw, capacityNote: "Pmax", energyKwh: d.energyKwh, specificYield: d.ratedKw ? d.energyKwh / d.ratedKw : null,
      pr: m && d.ratedKw && m.irradiation > 0 ? d.energyKwh / (m.irradiation * d.ratedKw) : null, availability: availability([d]), status: tone, statusText: text };
  });

  return { empty: current.devices.length === 0, starts, labels: starts.map((s) => labelFormat[g].format(s)), actual, expected, compare, pr, sy, elapsed,
    capacityKw, capacityNA, modelReady, modelNA, now: totalsNow, before, sites, inverters, plantName, loss, siteMedian, current, data, plantCount: plantIds.length };
}

function Dashboard({ view, filters, onPick, history, onBack, onSite, onInverter }: {
  view: View; filters: Filters; onPick: (index: number) => void; history: Filters[]; onBack: () => void;
  onSite: (site: string) => void; onInverter: (plantId: string, deviceId: string) => void;
}) {
  const [trend, setTrend] = useState<"pr" | "sy">("sy");
  const { now: k, before } = view;
  const cmpLabel = COMPARISON.find(([key]) => key === filters.comparison)![1];
  const target = filters.comparison === "target";
  const deltaNote = target ? NO_TARGET : t("เทียบกับ{0}", [cmpLabel]);
  const [energyValue, energyUnit] = formatEnergy(k.energy);
  const lossTotal = k.loss ? k.loss.downtime + k.loss.fault + k.loss.under : null;
  const actualSeries: Series = { key: "actual", label: t("พลังงานจริง"), kind: "bar", tone: "actual", values: view.actual };
  const expectedSeries: Series = { key: "expected", label: t("พลังงานคาดการณ์"), kind: "line", tone: "expected", values: view.expected, na: view.expected.some((v) => v != null) ? undefined : view.modelNA };
  const targetSeries: Series = { key: "target", label: t("เป้าหมาย"), kind: "line", tone: "target", values: [], na: NO_TARGET };
  // Running total that stops at the first gap: a cumulative line past missing buckets would understate.
  const cumulative = (values: Array<number | null>) => {
    let total: number | null = 0;
    return values.map((v) => (total = total == null || v == null ? null : total + v));
  };
  const capacityPart = view.capacityKw == null ? view.capacityNA : t("กำลังติดตั้ง {0} kWp", [fmt(view.capacityKw, 0)]);
  const actualUpToNow = view.actual.filter((v): v is number => v != null);

  const kpis: Array<{ label: string; value: string; unit: string; delta: number | null; spark: number[]; info: string; foot: string; na?: string; invert?: boolean }> = [
    { label: t("พลังงานรวม"), value: energyValue, unit: energyUnit, delta: change(k.energy, before?.energy ?? null), spark: actualUpToNow,
      info: t("พลังงานที่ Inverter ผลิตได้ในช่วงที่เลือก จาก rollup รายชั่วโมง (TOTAL_YIELD / DAILY_YIELD / AC_POWER)"), foot: deltaNote },
    { label: t("การบรรลุเป้าหมาย"), value: "N/A", unit: "", delta: null, spark: [], info: NO_TARGET, foot: t("ไม่มีแหล่งข้อมูลเป้าหมาย"), na: NO_TARGET },
    { label: "Performance Ratio", value: pct(k.pr), unit: "", delta: target ? null : change(k.pr, before?.pr ?? null), spark: view.pr.filter((v): v is number => v != null),
      info: t("PR = พลังงานจริง ÷ (ค่าแดดสะสม kWh/m² × kWp) ใช้ค่าแดดแนวนอนจาก Open-Meteo จึงเป็นค่าประมาณ (ไม่ใช่ POA) คำนวณเฉพาะวันที่มีค่าแดด"),
      foot: k.pr == null ? (view.capacityKw == null ? view.capacityNA : view.modelNA) : t("จาก {0} วันที่มีค่าแดด", [k.covered]), na: k.pr == null ? (view.capacityKw == null ? view.capacityNA : view.modelNA) : undefined },
    { label: "Specific Yield", value: k.sy == null ? "N/A" : fmt(k.sy), unit: k.sy == null ? "" : "kWh/kWp", delta: target ? null : change(k.sy, before?.sy ?? null), spark: view.sy.filter((v): v is number => v != null),
      info: t("พลังงานจริง ÷ กำลังติดตั้ง (kWp) ใช้เทียบโรงไฟฟ้าต่างขนาดกัน"), foot: capacityPart, na: k.sy == null ? view.capacityNA : undefined },
    { label: "Capacity Factor", value: pct(k.cf), unit: "", delta: target ? null : change(k.cf, before?.cf ?? null),
      spark: view.actual.map((v, i) => (v != null && view.capacityKw && view.elapsed[i] > 0 ? v / (view.capacityKw * view.elapsed[i]) : null)).filter((v): v is number => v != null),
      info: t("พลังงานจริง ÷ (กำลังติดตั้ง × จำนวนชั่วโมงที่ผ่านไปในช่วง) รวมกลางคืน"), foot: capacityPart, na: k.cf == null ? view.capacityNA : undefined },
    { label: t("พลังงานที่สูญเสีย (ประมาณ)"), value: lossTotal == null ? "N/A" : formatEnergy(lossTotal)[0], unit: lossTotal == null ? "" : formatEnergy(lossTotal)[1],
      delta: target || !before?.loss || lossTotal == null ? null : change(lossTotal, before.loss.downtime + before.loss.fault + before.loss.under), invert: true, spark: [],
      info: t("ประมาณจากการเทียบ Inverter กับค่ากลาง kWh/kWp ของ Inverter อื่นใน Site เดียวกัน (สภาพอากาศเดียวกัน) ต้องมี Inverter ที่มี Pmax อย่างน้อย 3 ตัวต่อ Site"),
      foot: lossTotal != null && k.loss!.potential > 0 ? t("{0}% ของศักยภาพ", [fmt((lossTotal / k.loss!.potential) * 100, 1)]) : t("ต้องมี Inverter ที่มี Pmax ≥ 3 ตัวต่อ Site"), na: lossTotal == null ? t("ต้องมี Inverter ที่มี Pmax ≥ 3 ตัวต่อ Site") : undefined },
  ];

  const money = (value: number | null) => (value == null ? "N/A" : `${fmt(value, 0)} ${k.currency ?? ""}`);
  const tariffNA = k.mixedCurrency ? t("Site ใช้สกุลเงินต่างกัน จึงรวมกันไม่ได้") : t("ยังไม่ได้ตั้งค่า Tariff ของ Site (Site → Tariff)");
  const tariffFoot = k.priced > 0 && k.priced < view.plantCount ? t("คิดจาก {0} จาก {1} Site ที่ตั้ง Tariff", [k.priced, view.plantCount]) : t("ก่อน VAT");
  const finance = [
    { label: t("รายได้โดยประมาณ"), value: money(k.revenue), delta: target ? null : change(k.revenue, before?.revenue ?? null), na: k.revenue == null ? tariffNA : undefined,
      info: t("พลังงาน × อัตรา Tariff ของแต่ละ Site (TOU, Ft, ส่วนลด) ก่อน VAT คำนวณแบบเดียวกับรายงานบิล") , foot: tariffFoot },
    { label: t("ส่วนลดค่าไฟให้ลูกค้า"), value: money(k.savings), delta: target ? null : change(k.savings, before?.savings ?? null), na: k.savings == null ? tariffNA : undefined,
      info: t("ส่วนลดตาม Tariff ที่ผู้ซื้อไฟประหยัดได้เทียบกับอัตราเต็ม"), foot: tariffFoot },
    { label: t("รายได้ที่สูญเสีย (ประมาณ)"), value: money(k.revenueLoss), delta: null, na: k.revenueLoss == null ? (k.revenue == null ? tariffNA : t("ต้องมี Inverter ที่มี Pmax ≥ 3 ตัวต่อ Site")) : undefined,
      info: t("พลังงานที่สูญเสีย (ประมาณ) × อัตราเฉลี่ยต่อ kWh ของแต่ละ Site"), foot: t("จากพลังงานที่สูญเสีย") },
    { label: t("CO₂ ที่ลดได้"), value: `${fmt(k.co2, k.co2 >= 10 ? 1 : 2)} tCO₂e`, delta: target ? null : change(k.co2, before?.co2 ?? null),
      info: t("พลังงาน × {0} kgCO₂e/kWh (ค่า Emission factor ไฟฟ้ากริดของ อบก./TGO)", [GRID_KG_CO2_PER_KWH]), foot: t("Emission factor {0} kg/kWh", [GRID_KG_CO2_PER_KWH]) },
  ];

  const lossItems = k.loss ? [
    { label: t("ศักยภาพ (เทียบ Inverter ข้างเคียง)"), value: k.loss.potential, tone: "history" },
    { label: t("ไม่มีข้อมูล / หยุดทำงาน"), value: k.loss.downtime, tone: "bad" },
    { label: "Fault", value: k.loss.fault, tone: "bad" },
    { label: t("ผลิตต่ำกว่าเกณฑ์"), value: k.loss.under, tone: "warn" },
    { label: t("พลังงานจริง (Inverter ที่มี Pmax)"), value: k.loss.potential - k.loss.downtime - k.loss.fault - k.loss.under, tone: "actual" },
  ].map((item) => ({ ...item, text: formatEnergy(item.value).join(" ") })) : [];

  const heatDays = bucketStarts({ from: filters.from, to: Math.min(filters.to, view.data.now) }, "day").slice(-HEATMAP_DAYS);
  const byHour = new Map(view.current.hours.map(([seconds, kwh]) => [seconds * 1000, kwh]));
  const heatRows = heatDays.map((day) => ({ label: dayFormat.format(day), values: Array.from({ length: 24 }, (_, h) => byHour.get(day + h * HOUR) ?? null) }));

  const delta = change(k.energy, before?.energy ?? null);
  return (
    <>
      <section className="ea-kpis" aria-label={t("ตัวชี้วัดหลัก")}>
        {kpis.map((kpi, i) => (
          <div key={kpi.label} className={i === 0 ? "card ea-kpi hero" : "card ea-kpi"}>
            <span className="ea-kpi-head"><span className="kpi-label">{kpi.label}</span><Info text={kpi.info} /></span>
            <span className="kpi-value">{kpi.na ? <Info text={kpi.na}><b className="na">N/A</b></Info> : <><b>{kpi.value}</b>{kpi.unit && <span>{kpi.unit}</span>}</>}</span>
            <Spark values={kpi.spark} />
            <small>
              {kpi.delta != null && <Delta value={kpi.delta} invert={kpi.invert} />} {kpi.delta != null ? deltaNote : kpi.foot}
            </small>
          </div>
        ))}
      </section>

      <div className="ea-grid">
        <Panel span={8} title={t("พลังงานจริง เทียบ คาดการณ์ และเป้าหมาย")} info={t("แท่ง = พลังงานจริง, เส้นน้ำเงิน = คาดการณ์จากค่าแดด Open-Meteo, คลิกแท่งเพื่อเจาะลึก ปี → เดือน → วัน → ชั่วโมง")}
          actions={history.length > 0 && <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft size={14} />{t("ย้อนกลับ")}</Button>}>
          <BucketChart labels={view.labels} series={[actualSeries, expectedSeries, targetSeries]} onPick={DRILL[filters.granularity] ? onPick : undefined} pickHint={t("คลิกเพื่อดูรายละเอียด")} />
        </Panel>
        <Panel span={4} title={t("การสูญเสียพลังงาน")} info={t("แยกพลังงานที่ขาดไปเทียบกับศักยภาพ (ค่ากลาง kWh/kWp ของ Inverter ใน Site เดียวกัน) ตามชั่วโมงที่ไม่มีข้อมูล ชั่วโมงที่มี Fault และส่วนที่เหลือ (ผลิตต่ำ เช่น ฝุ่น เงา การจำกัดกำลัง)")}>
          {lossItems.length > 0 ? <HBars items={lossItems} /> : <ChartEmpty text={t("ต้องมี Inverter ที่มี Pmax (RATED_POWER) อย่างน้อย 3 ตัวต่อ Site จึงประมาณการสูญเสียได้")} />}
        </Panel>

        <Panel span={7} title={t("พลังงานสะสม")} info={t("ผลรวมสะสมตามช่วงเวลา เทียบกับคาดการณ์และช่วงเปรียบเทียบ")}>
          <BucketChart labels={view.labels} series={[
            { ...actualSeries, kind: "line", values: cumulative(view.actual) },
            { ...expectedSeries, values: cumulative(view.expected) },
            { key: "compare", label: cmpLabel, kind: "line", tone: "history", values: cumulative(view.compare), na: target ? NO_TARGET : undefined },
            { ...targetSeries, label: t("เป้าหมายสะสม") },
          ]} />
        </Panel>
        <Panel span={5} title={trend === "pr" ? t("แนวโน้ม Performance Ratio") : t("แนวโน้ม Specific Yield")}
          actions={<div className="ea-segmented small" role="group" aria-label={t("ตัวชี้วัด")}>
            <button type="button" aria-pressed={trend === "sy"} onClick={() => setTrend("sy")}>Specific Yield</button>
            <button type="button" aria-pressed={trend === "pr"} onClick={() => setTrend("pr")}>PR</button>
          </div>}>
          {trend === "pr"
            ? <BucketChart narrow labels={view.labels} unit="%" series={[{ key: "pr", label: "PR", kind: "line", tone: "actual", values: view.pr.map((v) => (v == null ? null : v * 100)), na: view.pr.some((v) => v != null) ? undefined : (view.capacityKw == null ? view.capacityNA : view.modelNA) }]} />
            : <BucketChart narrow labels={view.labels} unit="kWh/kWp" series={[{ key: "sy", label: "Specific Yield", kind: "bar", tone: "actual", values: view.sy, na: view.capacityKw == null ? view.capacityNA : undefined }]} />}
        </Panel>

        <Panel span={7} title={t("แผนที่ความร้อน วัน × ชั่วโมง")} info={t("พลังงานรายชั่วโมงของ {0} วันล่าสุดในช่วงที่เลือก ช่องเทา = ไม่มีข้อมูล", [HEATMAP_DAYS])}>
          <Heatmap rows={heatRows} />
        </Panel>
        <Panel span={5} title={t("เทียบช่วงเวลา")} info={t("ช่วงปัจจุบันเทียบกับ{0} โดยจับคู่ตามลำดับช่วงเวลา", [cmpLabel])}>
          {target ? <ChartEmpty text={NO_TARGET} /> : (
            <>
              <div className="ea-compare">
                <div><small>{t("ช่วงนี้")}</small><b>{formatEnergy(k.energy).join(" ")}</b></div>
                <div><small>{cmpLabel}</small><b>{formatEnergy(before?.energy).join(" ")}</b></div>
                <div><small>{t("เปลี่ยนแปลง")}</small><b>{delta == null ? "N/A" : <Delta value={delta} />}</b></div>
              </div>
              <BucketChart narrow labels={view.labels} series={[actualSeries, { key: "compare", label: cmpLabel, kind: "bar", tone: "history", values: view.compare }]} />
            </>
          )}
        </Panel>

        <Ranking view={view} onSite={onSite} onInverter={onInverter} siteScope={filters.site !== ALL} />

        <section className="ea-span-12 ea-finance" aria-label={t("การเงินและสิ่งแวดล้อม")}>
          {finance.map((item) => (
            <div key={item.label} className="card ea-kpi">
              <span className="ea-kpi-head"><span className="kpi-label">{item.label}</span><Info text={item.info} /></span>
              <span className="kpi-value">{item.na ? <Info text={item.na}><b className="na">N/A</b></Info> : <b>{item.value}</b>}</span>
              <small>{item.delta != null && <Delta value={item.delta} />} {item.delta != null ? deltaNote : item.foot}</small>
            </div>
          ))}
        </section>

        <Insights view={view} filters={filters} onSite={onSite} onInverter={onInverter} />
      </div>
    </>
  );
}

function Delta({ value, invert }: { value: number; invert?: boolean }) {
  const good = invert ? value <= 0 : value >= 0;
  return <span className={good ? "up" : "down"}>{value >= 0 ? "▲" : "▼"} {fmt(Math.abs(value) * 100, 1)}%</span>;
}

function Panel({ span, title, info, actions, children }: { span: number; title: string; info?: string; actions?: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  return (
    <section ref={ref} className={`card ea-panel-card ea-span-${span}`}>
      <div className="card-head">
        <h2>{title}{info && <> <Info text={info} /></>}</h2>
        <div className="ea-panel-actions">
          {actions}
          <Button variant="icon" size="sm" title={t("ขยายเต็มจอ")} aria-label={t("ขยายเต็มจอ")}
            onClick={() => (document.fullscreenElement ? void document.exitFullscreen() : void ref.current?.requestFullscreen?.())}><Maximize2 size={14} /></Button>
        </div>
      </div>
      <div className="card-body">{children}</div>
    </section>
  );
}

const STATUS_ICON: Record<Tone, typeof CheckCircle2> = { ok: CheckCircle2, warn: AlertTriangle, bad: XCircle, off: CircleOff };

function Ranking({ view, onSite, onInverter, siteScope }: { view: View; onSite: (site: string) => void; onInverter: (plantId: string, deviceId: string) => void; siteScope: boolean }) {
  const [tab, setTab] = useState<"sites" | "inverters">(siteScope ? "inverters" : "sites");
  const [search, setSearch] = useState("");
  useEffect(() => setTab(siteScope ? "inverters" : "sites"), [siteScope]);
  const rows = tab === "sites" ? view.sites : view.inverters;
  const shown = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query ? rows.filter((row) => row.name.toLowerCase().includes(query) || view.plantName(row.plantId).toLowerCase().includes(query)) : rows;
  }, [rows, search, view]);
  const num = (value: number | null, render: (v: number) => string) => (value == null ? <span className="stale">N/A</span> : render(value));
  return (
    <section className="card ea-span-12" aria-labelledby="ea-rank">
      <div className="card-head ea-rank-head">
        <h2 id="ea-rank">{t("อันดับ Site / Inverter")}</h2>
        <div className="ea-panel-actions">
          <div className="ea-segmented small" role="tablist" aria-label={t("อันดับ Site / Inverter")}>
            <button type="button" role="tab" aria-selected={tab === "sites"} aria-pressed={tab === "sites"} onClick={() => setTab("sites")}>Sites ({view.sites.length})</button>
            <button type="button" role="tab" aria-selected={tab === "inverters"} aria-pressed={tab === "inverters"} onClick={() => setTab("inverters")}>Inverters ({view.inverters.length})</button>
          </div>
          <TextInput className="ea-input ea-search" type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("ค้นหา...")} aria-label={t("ค้นหาชื่อ")} />
        </div>
      </div>
      <DataTable value={shown} dataKey="id" paginator rows={10} sortField="energyKwh" sortOrder={-1} aria-label={t("อันดับ Site / Inverter")}
        rowClassName={() => "ea-clickable"} onRowClick={(event) => { const row = event.data as Row; if (tab === "sites") onSite(row.id); else onInverter(row.plantId, row.id); }}
        emptyMessage={<div className="table-state">{search ? t("ไม่พบรายการที่ค้นหา") : t("ไม่มีข้อมูล")}</div>}>
        <TableColumn field="name" header={t("ชื่อ")} sortable body={(row: Row) => <div className="grid"><strong>{row.name}</strong>{tab === "inverters" && <small className="stale">{view.plantName(row.plantId)}</small>}</div>} />
        <TableColumn field="capacityKw" header={t("กำลังติดตั้ง")} sortable bodyClassName="num" body={(row: Row) => num(row.capacityKw, (v) => `${fmt(v, 0)} kW`)} />
        <TableColumn field="energyKwh" header={t("พลังงาน")} sortable bodyClassName="num" body={(row: Row) => formatEnergy(row.energyKwh).join(" ")} />
        <TableColumn field="specificYield" header="Specific Yield" sortable bodyClassName="num" body={(row: Row) => num(row.specificYield, (v) => `${fmt(v)} kWh/kWp`)} />
        <TableColumn field="pr" header="PR" sortable bodyClassName="num" body={(row: Row) => num(row.pr, (v) => pct(v))} />
        <TableColumn header={t("บรรลุเป้า")} bodyClassName="num" body={() => <Info text={NO_TARGET}><span className="stale">N/A</span></Info>} />
        <TableColumn field="availability" header="Availability" sortable bodyClassName="num" body={(row: Row) => num(row.availability, (v) => pct(v))} />
        <TableColumn field="status" header={t("สถานะ")} sortable body={(row: Row) => { const Icon = STATUS_ICON[row.status]; return <span className={`st-status ${row.status} ea-status`}><Icon size={12} aria-hidden />{row.statusText}</span>; }} />
      </DataTable>
      <p className="ea-footnote">{t("PR ต่อแถวคำนวณได้เมื่อทุกวันในช่วงมีค่าแดด (7 วันล่าสุด) · Availability = ชั่วโมงกลางวัน (06–18 น.) ที่มีข้อมูลและไม่มี Fault ÷ ชั่วโมงกลางวันทั้งหมด · คลิกแถวเพื่อเจาะลึก")}</p>
    </section>
  );
}

function Insights({ view, filters, onSite, onInverter }: { view: View; filters: Filters; onSite: (site: string) => void; onInverter: (plantId: string, deviceId: string) => void }) {
  const items: Array<{ tone: Tone; title: string; detail: string; action?: () => void }> = [];
  if (view.siteMedian) {
    for (const site of view.sites) {
      if (site.specificYield != null && site.specificYield < view.siteMedian * 0.8)
        items.push({ tone: site.specificYield < view.siteMedian * 0.6 ? "bad" : "warn", title: t("Site ผลิตต่ำ · {0}", [site.name]), detail: t("Specific yield {0}% ของค่ากลางทุก Site", [fmt((site.specificYield / view.siteMedian) * 100, 0)]), action: () => onSite(site.id) });
    }
  }
  for (const inv of view.inverters) {
    const l = view.loss.get(inv.id);
    if (l && l.potential > 0 && inv.energyKwh / l.potential < 0.8)
      items.push({ tone: inv.energyKwh / l.potential < 0.6 ? "bad" : "warn", title: t("Inverter ผิดปกติ · {0}", [inv.name]), detail: t("ผลิต {0}% ของค่ากลาง Inverter ใน {1}", [fmt((inv.energyKwh / l.potential) * 100, 0), view.plantName(inv.plantId)]), action: () => onInverter(inv.plantId, inv.id) });
  }
  const deviations = view.actual.map((v, i) => (v != null && view.expected[i] ? (v - view.expected[i]!) / view.expected[i]! : null)).map((d, i) => [d, i] as const).filter(([d]) => d != null && Math.abs(d) > 0.2);
  if (deviations.length > 0) {
    const [worst, at] = deviations.reduce((a, b) => (Math.abs(b[0]!) > Math.abs(a[0]!) ? b : a));
    items.push({ tone: "warn", title: t("ต่างจากคาดการณ์มาก {0} ช่วง", [deviations.length]), detail: t("มากสุด {0} ({1}%)", [view.labels[at], `${worst! > 0 ? "+" : ""}${fmt(worst! * 100, 0)}`]) });
  }
  const energyChange = change(view.now.energy, view.before?.energy ?? null);
  if (energyChange != null && Math.abs(energyChange) > 0.2 && filters.comparison !== "target")
    items.push({ tone: energyChange < 0 ? "warn" : "ok", title: t("พลังงาน{0} {1}% เทียบกับ{2}", [energyChange < 0 ? t("ลดลง") : t("เพิ่มขึ้น"), fmt(Math.abs(energyChange) * 100, 0), COMPARISON.find(([key]) => key === filters.comparison)![1]]), detail: t("ตรวจสภาพอากาศหรือการหยุดเครื่องในช่วงนั้น") });
  const daylight = view.current.daylightHours;
  for (const device of daylight > 0 ? view.current.devices : []) {
    const action = () => onInverter(device.plantId, device.deviceId);
    const missing = daylight - device.dataHours, faults = device.dataHours - device.okHours;
    if (device.dataHours === 0) items.push({ tone: "off", title: t("ไม่มีข้อมูล · {0}", [device.name]), detail: t("ไม่มีข้อมูลตลอดช่วงกลางวันที่เลือก ({0})", [view.plantName(device.plantId)]), action });
    else if (device.okHours < daylight * 0.9)
      items.push({ tone: "bad", title: missing >= faults ? t("ข้อมูลขาดหาย · {0}", [device.name]) : t("Downtime / Fault · {0}", [device.name]),
        detail: t("Availability {0}% · ไม่มีข้อมูล {1} ชม. · Fault {2} ชม. (จาก {3} ชม. กลางวัน)", [fmt((device.okHours / daylight) * 100, 0), missing, faults, daylight]), action });
  }
  const order: Tone[] = ["bad", "warn", "off", "ok"];
  items.sort((a, b) => order.indexOf(a.tone) - order.indexOf(b.tone));
  return (
    <section className="card ea-span-12" aria-labelledby="ea-insights">
      <div className="card-head"><h2 id="ea-insights">{t("ข้อสังเกตอัตโนมัติ")}</h2><span className="header-meta">{t("{0} รายการ", [items.length])}</span></div>
      {items.length === 0 ? <ChartEmpty text={t("ไม่พบความผิดปกติในช่วงที่เลือก")} /> : (
        <ul className="ea-insights">
          {items.slice(0, 12).map((item, i) => {
            const Icon = STATUS_ICON[item.tone];
            const body = <><Icon size={16} className={`ea-insight-icon ${item.tone}`} aria-hidden /><span><strong>{item.title}</strong><small>{item.detail}</small></span></>;
            return <li key={i}>{item.action ? <button type="button" onClick={item.action}>{body}</button> : <div>{body}</div>}</li>;
          })}
        </ul>
      )}
    </section>
  );
}

function Skeleton() {
  const block = (height: number) => <div className="card"><div className="card-body"><span className="skeleton" style={{ height }} /></div></div>;
  return (
    <div aria-hidden>
      <div className="ea-kpis">{[0, 1, 2, 3, 4, 5].map((k) => <div key={k} className="card ea-kpi"><span className="skeleton" style={{ width: "60%", height: 12 }} /><span className="skeleton" style={{ width: "75%", height: 30 }} /><span className="skeleton" style={{ height: 28 }} /></div>)}</div>
      <div className="ea-grid">
        <div className="ea-span-8">{block(280)}</div><div className="ea-span-4">{block(280)}</div>
        <div className="ea-span-7">{block(260)}</div><div className="ea-span-5">{block(260)}</div>
      </div>
    </div>
  );
}
