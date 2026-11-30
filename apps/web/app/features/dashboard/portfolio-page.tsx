"use client";

import { ArrowRight, CalendarDays, Gauge, RadioTower, RefreshCw, SunMedium, Zap, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../../components/ui/button";
import { FormMessage } from "../../components/ui/form";
import { MultiSelect } from "../../components/ui/multi-select";
import { apiJson, errorMessage, formatDate } from "../../lib/api";
import { t } from "../../lib/i18n";
import { STATUS_CLASS, stackDaily, type StatusClass } from "../../lib/portfolio";
import { readStoredPlant, storePlant } from "../../lib/scope";
import type { Plant, PortfolioPlant, PortfolioSummary } from "../../lib/types";
import { formatEnergy, formatPower } from "../sites/format";

const STATUS_LABEL: Record<StatusClass, string> = { ok: t("ปกติ"), warn: t("ต่ำกว่าเกณฑ์"), bad: t("ผลิตต่ำมาก"), off: t("ไม่มีข้อมูล") };
const SERIES = ["var(--series-1)", "var(--series-2)", "var(--series-3)", "var(--series-4)", "var(--series-5)"];
const STATUS_COLOR: Record<StatusClass, string> = { ok: "var(--success)", warn: "var(--warning)", bad: "var(--danger)", off: "var(--offline)" };
const FILTER_KEY = "ygate.portfolio.plants";

// The site filter is a per-viewer convenience; blocked storage just means "all sites".
function readFilter(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(FILTER_KEY) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}

function writeFilter(ids: string[]) {
  try {
    localStorage.setItem(FILTER_KEY, JSON.stringify(ids));
  } catch {
    // Private mode: the filter just resets on reload.
  }
}

/**
 * Portfolio Monitoring ("/"): production KPIs for managers plus plant status
 * for O&M, with nothing to pick first. Everything comes from the server-side
 * hourly rollup (spec 2026-11-30-monitoring-summary-redesign-design.md, B).
 */
export function PortfolioPage() {
  const [summary, setSummary] = useState<PortfolioSummary | null>(null);
  const [error, setError] = useState("");
  const [sites, setSites] = useState<Plant[]>([]);
  // Empty = every site the user can read.
  const [filter, setFilter] = useState<string[]>(readFilter);

  useEffect(() => {
    void apiJson<Plant[]>("/api/v1/plants").then((list) => setSites(list.filter((plant) => plant.isActive))).catch(() => undefined);
  }, []);

  const load = useCallback(async () => {
    try {
      const query = filter.length > 0 ? `?plants=${filter.map(encodeURIComponent).join(",")}` : "";
      const next = await apiJson<PortfolioSummary>(`/api/v1/portfolio/summary${query}`, { messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์ดูข้อมูล Device"), default: t("ไม่สามารถโหลดภาพรวม Portfolio ได้") } });
      // First visit: single-plant pages should open on today's top producer,
      // not whichever plant sorts first. A plant the user picked always wins.
      const top = [...next.plants].sort((a, b) => b.energyTodayKwh - a.energyTodayKwh)[0];
      if (!readStoredPlant() && top && top.energyTodayKwh > 0) storePlant(top.plantId);
      setSummary(next);
      setError("");
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }, [filter]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 60000);
    return () => window.clearInterval(timer);
  }, [load]);

  return (
    <div className="content portfolio-content">
      <div className="section-heading">
        <div>
          <p>Portfolio</p>
          <h2>{t("ภาพรวม Portfolio")}</h2>
          <div className="header-meta">{summary ? t("อัปเดตล่าสุด {0} · {1}", [formatDate(summary.generatedAt), summary.timezone]) : t("กำลังโหลด…")}</div>
        </div>
        <div className="heading-actions">
          {sites.length > 1 && (
            <MultiSelect
              className="pf-filter"
              value={filter}
              onValueChange={(ids) => { setFilter(ids); writeFilter(ids); }}
              options={sites.map((site) => ({ label: site.name, value: site.id, tag: site.code }))}
              placeholder={t("ทุก Site")}
              ariaLabel={t("เลือก Site ที่จะสรุป")}
            />
          )}
          <Button variant="icon" onClick={() => void load()} title={t("รีเฟรช")} aria-label={t("รีเฟรชข้อมูล Portfolio")}><RefreshCw size={16} /></Button>
        </div>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      {summary ? <PortfolioBody summary={summary} /> : !error && <PortfolioSkeleton />}
    </div>
  );
}

function PortfolioBody({ summary }: { summary: PortfolioSummary }) {
  const change = summary.energyYesterdayKwh > 0 ? (summary.energyTodayKwh / summary.energyYesterdayKwh - 1) * 100 : null;
  const [today, todayUnit] = formatEnergy(summary.energyTodayKwh);
  const [yesterday, yesterdayUnit] = formatEnergy(summary.energyYesterdayKwh);
  const [now, nowUnit] = formatPower(summary.powerNowKw);
  const [peak, peakUnit] = formatPower(summary.peakTodayKw);
  const [week, weekUnit] = formatEnergy(summary.energy7dKwh);
  const [capacity, capacityUnit] = formatPower(summary.capacityKw);
  const silent = summary.plantCount - summary.plantsReporting;
  const dailyTotals = summary.days.map((_, day) => summary.plants.reduce((sum, plant) => sum + (plant.dailyKwh[day] ?? 0), 0));
  const utilisation = summary.capacityKw > 0 ? (summary.powerNowKw / summary.capacityKw) * 100 : null;
  const versusYesterday = summary.energyYesterdayKwh > 0 ? (summary.energyTodayKwh / summary.energyYesterdayKwh) * 100 : null;

  return (
    <>
      <section className="pf-kpis" aria-label={t("ตัวชี้วัดหลัก")}>
        <Kpi hero icon={SunMedium} label={t("พลังงานวันนี้")} value={today} unit={todayUnit}
          visual={versusYesterday != null && <Meter percent={versusYesterday} label={t("{0}% ของพลังงานเมื่อวาน", [versusYesterday.toFixed(0)])} />}>
          {change != null && <span className={change >= 0 ? "up" : "down"}>{change >= 0 ? "▲" : "▼"} {Math.abs(change).toFixed(0)}%</span>} {t("เทียบเมื่อวาน {0} {1}", [yesterday, yesterdayUnit])}
        </Kpi>
        <Kpi icon={Zap} label={t("กำลังผลิตตอนนี้")} value={now} unit={nowUnit} visual={<MiniArea values={summary.hourlyTodayKw} />}>
          {summary.peakTodayHour != null ? t("Peak วันนี้ {0} {1} @{2}:00", [peak, peakUnit, String(summary.peakTodayHour).padStart(2, "0")]) : t("ยังไม่มี Peak วันนี้")}
        </Kpi>
        <Kpi icon={Gauge} label={t("Specific yield วันนี้")} value={summary.specificYieldToday == null ? "—" : summary.specificYieldToday.toFixed(2)} unit={summary.specificYieldToday == null ? "" : "kWh/kWp"}
          visual={utilisation != null && <Meter percent={utilisation} label={t("ผลิตอยู่ {0}% ของกำลังติดตั้ง", [utilisation.toFixed(0)])} />}>
          {utilisation != null ? t("ผลิตอยู่ {0}% ของ {1} {2}", [utilisation.toFixed(0), capacity, capacityUnit]) : t("ยังไม่มีข้อมูลกำลังติดตั้ง")}
        </Kpi>
        <Kpi icon={CalendarDays} label={t("พลังงาน 7 วัน")} value={week} unit={weekUnit} visual={<MiniBars values={dailyTotals} labels={summary.days} />}>
          {t("เฉลี่ย {0} ต่อวัน", [formatEnergy(summary.energy7dKwh / 7).join(" ")])}
        </Kpi>
        <Kpi icon={RadioTower} label={t("Plant ที่ส่งข้อมูล")} value={String(summary.plantsReporting)} unit={`/ ${summary.plantCount}`} visual={<StatusStrip plants={summary.plants} />}>
          Device {summary.devicesReporting}/{summary.deviceCount}
          {silent > 0 && <> · <span className="down">{t("{0} plant ไม่มีข้อมูล", [silent])}</span></>}
        </Kpi>
      </section>

      <Donuts summary={summary} />

      <div className="pf-row">
        <section className="card" aria-labelledby="pf-power">
          <div className="card-head"><h2 id="pf-power">{t("กำลังผลิตรวม (kW)")}</h2><AnalyzeLink /></div>
          <div className="card-body">
            <PowerCurve today={summary.hourlyTodayKw} yesterday={summary.hourlyYesterdayKw} peakHour={summary.peakTodayHour} />
            <div className="pf-legend"><span><i style={{ background: "var(--series-1)" }} />{t("วันนี้")}</span><span><i className="dashed" />{t("เมื่อวาน")}</span><span>{t("ค่าเฉลี่ยรายชั่วโมง")}</span></div>
          </div>
        </section>
        <DailyBars summary={summary} />
      </div>

      <Ranking plants={summary.plants} />
    </>
  );
}

type Slice = { label: string; value: number; color: string };

/** Ring chart: one stroke-dasharray arc per slice, value in the middle, legend beside it. */
function Donut({ slices, center, caption, format }: { slices: Slice[]; center: string; caption: string; format: (value: number) => string }) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  const r = 40, c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="pf-donut">
      <svg viewBox="0 0 100 100" role="img" aria-label={`${caption}: ${slices.map((s) => `${s.label} ${format(s.value)}`).join(", ")}`}>
        <circle cx={50} cy={50} r={r} className="track" />
        {total > 0 && slices.filter((s) => s.value > 0).map((slice) => {
          const length = (slice.value / total) * c;
          const arc = <circle key={slice.label} cx={50} cy={50} r={r} style={{ stroke: slice.color }} strokeDasharray={`${length} ${c - length}`} strokeDashoffset={-offset} transform="rotate(-90 50 50)"><title>{`${slice.label}: ${format(slice.value)}`}</title></circle>;
          offset += length;
          return arc;
        })}
        <text x={50} y={49} textAnchor="middle" className="value">{center}</text>
        <text x={50} y={62} textAnchor="middle">{caption}</text>
      </svg>
      <ul>
        {slices.map((slice) => (
          <li key={slice.label}><i style={{ background: slice.color }} /><span>{slice.label}</span><b>{format(slice.value)}</b><em>{total > 0 ? `${Math.round((slice.value / total) * 100)}%` : "—"}</em></li>
        ))}
      </ul>
    </div>
  );
}

function Donuts({ summary }: { summary: PortfolioSummary }) {
  const stacks = useMemo(() => stackDaily(summary.plants), [summary.plants]);
  // Before sunrise the share for today is all zeros, so show yesterday instead of an empty ring.
  const day = stacks.some((stack) => stack.values[6] > 0) ? 6 : 5;
  const shareTotal = stacks.reduce((sum, stack) => sum + stack.values[day], 0);
  const active = summary.plants.filter((plant) => plant.isActive);
  const count = (key: StatusClass) => active.filter((plant) => STATUS_CLASS[plant.status] === key).length;
  const silentDevices = summary.deviceCount - summary.devicesReporting;
  const reportingPct = summary.deviceCount > 0 ? Math.round((summary.devicesReporting / summary.deviceCount) * 100) : 0;
  return (
    <div className="pf-donuts">
      <section className="card" aria-labelledby="pf-share">
        <div className="card-head"><h2 id="pf-share">{day === 6 ? t("สัดส่วนพลังงานวันนี้") : t("สัดส่วนพลังงานเมื่อวาน")}</h2></div>
        <div className="card-body">
          <Donut slices={stacks.map((stack, k) => ({ label: stack.name, value: stack.values[day], color: SERIES[k] }))} center={formatEnergy(shareTotal)[0]} caption={formatEnergy(shareTotal)[1]} format={(kwh) => formatEnergy(kwh).join(" ")} />
        </div>
      </section>
      <section className="card" aria-labelledby="pf-status">
        <div className="card-head"><h2 id="pf-status">{t("สถานะ Plant")}</h2></div>
        <div className="card-body">
          <Donut slices={(["ok", "warn", "bad", "off"] as StatusClass[]).map((key) => ({ label: STATUS_LABEL[key], value: count(key), color: STATUS_COLOR[key] }))} center={String(active.length)} caption="Plant" format={String} />
        </div>
      </section>
      <section className="card" aria-labelledby="pf-devices">
        <div className="card-head"><h2 id="pf-devices">{t("Device ที่ส่งข้อมูล")}</h2></div>
        <div className="card-body">
          <Donut
            slices={[{ label: t("ส่งข้อมูล"), value: summary.devicesReporting, color: "var(--success)" }, { label: t("ไม่ส่งข้อมูล"), value: silentDevices, color: "var(--offline)" }]}
            center={`${reportingPct}%`} caption={`${summary.devicesReporting}/${summary.deviceCount}`} format={String}
          />
        </div>
      </section>
    </div>
  );
}

function Kpi({ icon: Icon, label, value, unit, hero, visual, children }: { icon: LucideIcon; label: string; value: string; unit: string; hero?: boolean; visual?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={hero ? "card pf-kpi hero" : "card pf-kpi"}>
      <span className="pf-kpi-head"><span className="pf-kpi-icon"><Icon size={16} aria-hidden /></span><span className="kpi-label">{label}</span></span>
      <span className="kpi-value"><b>{value}</b>{unit && <span>{unit}</span>}</span>
      <span className="pf-kpi-visual">{visual}</span>
      <small>{children}</small>
    </div>
  );
}

/** Horizontal fill, capped at 100% (a day can beat yesterday). */
function Meter({ percent, label }: { percent: number; label: string }) {
  return <span className="pf-meter" role="img" aria-label={label} title={label}><i style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} /></span>;
}

/** Today's hourly power so far; trailing empty hours are cut so the line ends at "now". */
function MiniArea({ values }: { values: number[] }) {
  let last = values.length - 1;
  while (last > 0 && values[last] <= 0) last--;
  const shown = values.slice(0, last + 1);
  if (shown.length < 2) return null;
  const max = Math.max(...shown) || 1;
  const x = (i: number) => (i * 118) / 23 + 1;
  const y = (v: number) => 30 - (v / max) * 26;
  const line = shown.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  return (
    <svg className="pf-mini" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden>
      <path d={`${line}L${x(last).toFixed(1)} 31L1 31Z`} className="area" />
      <path d={line} className="line" />
    </svg>
  );
}

function MiniBars({ values, labels }: { values: number[]; labels: string[] }) {
  const max = Math.max(...values) || 1;
  const slot = 120 / values.length;
  return (
    <svg className="pf-mini" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden>
      {values.map((v, i) => {
        const height = Math.max(1, (v / max) * 28);
        return (
          <rect key={labels[i]} x={i * slot + slot * 0.18} width={slot * 0.64} y={31 - height} height={height} rx={1.5} className={i === values.length - 1 ? "current" : undefined}>
            <title>{`${labels[i]} · ${formatEnergy(v).join(" ")}`}</title>
          </rect>
        );
      })}
    </svg>
  );
}

/** One tick per active plant, coloured by status, worst first. */
function StatusStrip({ plants }: { plants: PortfolioPlant[] }) {
  const order: StatusClass[] = ["bad", "off", "warn", "ok"];
  const rows = plants.filter((plant) => plant.isActive).sort((a, b) => order.indexOf(STATUS_CLASS[a.status]) - order.indexOf(STATUS_CLASS[b.status]));
  return (
    <span className="pf-strip">
      {rows.map((plant) => <i key={plant.plantId} className={STATUS_CLASS[plant.status]} title={`${plant.name} · ${STATUS_LABEL[STATUS_CLASS[plant.status]]}`} />)}
    </span>
  );
}

/** Same grid as the loaded page, so nothing jumps when data lands. */
function PortfolioSkeleton() {
  const line = (width: string | number, height: number) => <span className="skeleton" style={{ width, height }} />;
  return (
    <div className="pf-skeleton" aria-hidden>
      <div className="pf-kpis">
        {[0, 1, 2, 3, 4].map((k) => <div key={k} className="card pf-kpi">{line("60%", 12)}{line("75%", 34)}{line("100%", 28)}{line("85%", 10)}</div>)}
      </div>
      <div className="pf-donuts">
        {[0, 1, 2].map((k) => (
          <div key={k} className="card"><div className="card-body pf-donut"><span className="skeleton round" style={{ width: 132, height: 132 }} /><span className="pf-skeleton-lines">{line("90%", 10)}{line("70%", 10)}{line("80%", 10)}</span></div></div>
        ))}
      </div>
      <div className="pf-row">
        <div className="card"><div className="card-body">{line("100%", 220)}</div></div>
        <div className="card"><div className="card-body">{line("100%", 220)}</div></div>
      </div>
    </div>
  );
}

function AnalyzeLink() {
  return <Link className="text-link" href="/energy-analysis">{t("วิเคราะห์ต่อ")} <ArrowRight size={12} aria-hidden /></Link>;
}

const W = 640, H = 220, LEFT = 36, BOTTOM = 24;

/** Short axis label; the card title carries the unit. */
const tick = (value: number) => (value >= 1000 ? `${Number((value / 1000).toFixed(1))}k` : String(Number(value.toFixed(1))));

/** Nice round axis maximum, so gridlines land on readable numbers. */
function niceMax(value: number): number {
  if (value <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / step) * step;
}

export function PowerCurve({ today, yesterday, peakHour }: { today: number[]; yesterday: number[]; peakHour: number | null }) {
  const max = niceMax(Math.max(...today, ...yesterday));
  const x = (hour: number) => LEFT + (hour * (W - LEFT - 8)) / 23;
  const y = (kw: number) => H - BOTTOM - (kw / max) * (H - BOTTOM - 12);
  const path = (values: number[]) => values.map((kw, hour) => `${hour ? "L" : "M"}${x(hour).toFixed(1)} ${y(kw).toFixed(1)}`).join("");
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);
  return (
    <svg className="pf-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("กราฟกำลังผลิตรวมรายชั่วโมง วันนี้เทียบเมื่อวาน")}>
      {ticks.map((kw) => (
        <g key={kw}><line x1={LEFT} x2={W - 8} y1={y(kw)} y2={y(kw)} className="grid" /><text x={LEFT - 6} y={y(kw) + 4} textAnchor="end">{tick(kw)}</text></g>
      ))}
      {[0, 3, 6, 9, 12, 15, 18, 21].map((hour) => <text key={hour} x={x(hour)} y={H - 6} textAnchor="middle">{String(hour).padStart(2, "0")}:00</text>)}
      <path d={`${path(today)}L${x(23)} ${y(0)}L${x(0)} ${y(0)}Z`} className="area" />
      <path d={path(yesterday)} className="line yesterday" />
      <path d={path(today)} className="line today" />
      {peakHour != null && today[peakHour] > 0 && (
        <g><circle cx={x(peakHour)} cy={y(today[peakHour])} r={4} className="peak" /><text x={x(peakHour) + 8} y={y(today[peakHour]) - 6} className="strong">Peak {formatPower(today[peakHour]).join(" ")}</text></g>
      )}
    </svg>
  );
}

function DailyBars({ summary }: { summary: PortfolioSummary }) {
  const stacks = useMemo(() => stackDaily(summary.plants), [summary.plants]);
  const totals = summary.days.map((_, day) => stacks.reduce((sum, stack) => sum + stack.values[day], 0));
  const max = niceMax(Math.max(...totals));
  const width = 360, slot = (width - LEFT - 8) / summary.days.length, bar = slot * 0.62;
  const y = (kwh: number) => H - BOTTOM - (kwh / max) * (H - BOTTOM - 12);
  return (
    <section className="card" aria-labelledby="pf-daily">
      <div className="card-head"><h2 id="pf-daily">{t("พลังงานรายวัน (MWh)")}</h2><AnalyzeLink /></div>
      <div className="card-body">
        <svg className="pf-chart" viewBox={`0 0 ${width} ${H}`} role="img" aria-label={t("กราฟพลังงานรายวัน 7 วันล่าสุด แยกตาม Plant")}>
          {[0, 0.5, 1].map((f) => (
            <g key={f}><line x1={LEFT} x2={width - 8} y1={y(f * max)} y2={y(f * max)} className="grid" /><text x={LEFT - 6} y={y(f * max) + 4} textAnchor="end">{tick((f * max) / 1000)}</text></g>
          ))}
          {summary.days.map((day, index) => {
            let base = 0;
            const left = LEFT + index * slot + (slot - bar) / 2;
            return (
              <g key={day}>
                {stacks.map((stack, k) => {
                  const top = base + stack.values[index];
                  const rect = <rect key={stack.name} x={left} y={y(top)} width={bar} height={Math.max(0, y(base) - y(top))} style={{ fill: SERIES[k] }}><title>{`${stack.name} · ${day} · ${formatEnergy(stack.values[index]).join(" ")}`}</title></rect>;
                  base = top;
                  return rect;
                })}
                <text x={left + bar / 2} y={H - 6} textAnchor="middle" className={index === summary.days.length - 1 ? "strong" : undefined}>{day.slice(8)}</text>
              </g>
            );
          })}
        </svg>
        <div className="pf-legend">{stacks.map((stack, k) => <span key={stack.name}><i style={{ background: SERIES[k] }} />{stack.name}</span>)}</div>
      </div>
    </section>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const max = Math.max(...values) || 1;
  const points = values.map((v, i) => `${(i * 88) / Math.max(values.length - 1, 1) + 1},${23 - (v / max) * 20}`).join(" ");
  return <svg className="pf-spark" viewBox="0 0 90 26" aria-hidden><polyline points={points} /></svg>;
}

function Ranking({ plants }: { plants: PortfolioPlant[] }) {
  const router = useRouter();
  // Specific yield first (comparable across plant sizes), plants without it after.
  const rows = useMemo(() => [...plants].filter((plant) => plant.isActive).sort((a, b) => (b.specificYieldToday ?? -1) - (a.specificYieldToday ?? -1) || b.energyTodayKwh - a.energyTodayKwh), [plants]);
  const best = Math.max(...rows.map((plant) => plant.specificYieldToday ?? 0)) || 1;
  return (
    <section className="card" aria-labelledby="pf-ranking">
      <div className="card-head"><h2 id="pf-ranking">Plant ranking</h2><span className="header-meta">{t("เรียงตาม Specific yield (kWh/kWp)")}</span></div>
      <div className="table-wrap">
        <table className="simple-table pf-ranking">
          <thead><tr><th>Plant</th><th className="num">Devices</th><th className="num">kWp</th><th className="num">{t("วันนี้")}</th><th>Specific yield</th><th>{t("7 วัน")}</th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} className="table-state">{t("ยังไม่มี Plant ที่เข้าถึงได้")}</td></tr>}
            {rows.map((plant) => {
              const status = STATUS_CLASS[plant.status];
              return (
                <tr key={plant.plantId} className="clickable" onClick={() => router.push(`/sites/${plant.plantId}`)}>
                  <td><span className={`pf-dot ${status}`} title={STATUS_LABEL[status]} /> <Link href={`/sites/${plant.plantId}`} onClick={(event) => event.stopPropagation()}><strong>{plant.name}</strong></Link></td>
                  <td className="num">{plant.devicesReporting}/{plant.deviceCount}</td>
                  <td className="num" title={plant.capacitySource === "rated_power" ? t("จาก Pmax ของ inverter") : undefined}>{plant.capacityKw == null ? "—" : Math.round(plant.capacityKw).toLocaleString("en-US")}</td>
                  <td className="num">{formatEnergy(plant.energyTodayKwh).join(" ")}</td>
                  <td>
                    {plant.specificYieldToday == null ? <span className="stale">{plant.capacityKw == null ? t("ไม่มี kWp") : "—"}</span> : (
                      <div className="pf-yield"><div className="pf-bar"><i className={status} style={{ width: `${(plant.specificYieldToday / best) * 100}%` }} /></div><span>{plant.specificYieldToday.toFixed(2)}</span></div>
                    )}
                  </td>
                  <td><Sparkline values={plant.dailyKwh} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
