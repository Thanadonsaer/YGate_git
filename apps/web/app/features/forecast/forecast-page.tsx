"use client";

import { CalendarClock, CloudSun, RefreshCw, Sigma, Target } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "../../components/ui/button";
import { FormMessage } from "../../components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { apiJson, errorMessage, formatDate } from "../../lib/api";
import { t } from "../../lib/i18n";
import { usePlantScope } from "../../lib/scope";
import type { Plant } from "../../lib/types";
import { formatEnergy } from "../sites/format";

type ForecastHour = { time: string; irradianceWm2: number; forecastKwh: number; actualKwh: number | null };
type ForecastDay = { date: string; forecastKwh: number; actualKwh: number | null };
type PlantForecast = {
  plantId: string; name: string; timezone: string; generatedAt: string; source: string;
  calibration: "history" | "capacity"; calibrationDays: number; capacityKw: number | null; accuracyPct: number | null;
  hours: ForecastHour[]; days: ForecastDay[];
};

/** Index of "today" in days: the API returns 7 past days, today, then 2 ahead. */
const TODAY = 7;

/**
 * Production forecast: Open-Meteo irradiance for the plant's coordinates,
 * scaled by a factor fitted on the plant's last 14 days of production.
 */
export function ForecastPage() {
  const [plants, setPlants] = useState<Plant[]>([]);
  const plantIds = useMemo(() => plants.map((plant) => plant.id), [plants]);
  const [plantId, setPlantId] = usePlantScope(plantIds);
  const [forecast, setForecast] = useState<PlantForecast | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    void apiJson<Plant[]>("/api/v1/plants", { messages: { default: t("ไม่สามารถโหลด Plant ได้") } })
      .then((list) => setPlants(list.filter((plant) => plant.isActive)))
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, []);

  const load = useCallback(async () => {
    if (!plantId) return;
    setLoading(true);
    try {
      setForecast(await apiJson<PlantForecast>(`/api/v1/plants/${encodeURIComponent(plantId)}/forecast`, {
        messages: { 400: t("Plant นี้ยังพยากรณ์ไม่ได้: ต้องมีพิกัด และมีประวัติการผลิตหรือกำลังติดตั้ง (kWp)"), 502: t("เชื่อมต่อบริการพยากรณ์อากาศไม่ได้ (server ต้องออก internet ได้)"), default: t("ไม่สามารถโหลดการพยากรณ์ได้") },
      }));
      setError("");
    } catch (cause) {
      setForecast(null);
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [plantId]);

  useEffect(() => { void load(); }, [load]);

  return (
    <div className="content forecast-content">
      <div className="section-heading">
        <div>
          <p>Forecast</p>
          <h2>{t("พยากรณ์การผลิตไฟฟ้า")}</h2>
          <div className="header-meta">{forecast ? t("อัปเดต {0} · พยากรณ์อากาศจาก Open-Meteo", [formatDate(forecast.generatedAt)]) : loading ? t("กำลังโหลด…") : ""}</div>
        </div>
        <div className="heading-actions">
          {plants.length > 0 && (
            <Select value={plantId} onValueChange={setPlantId}>
              <SelectTrigger className="w-56" aria-label={t("เลือก Plant")}><SelectValue /></SelectTrigger>
              <SelectContent>{plants.map((plant) => <SelectItem key={plant.id} value={plant.id}>{plant.name}</SelectItem>)}</SelectContent>
            </Select>
          )}
          <Button variant="icon" onClick={() => void load()} disabled={loading} title={t("รีเฟรช")} aria-label={t("รีเฟรชการพยากรณ์")}><RefreshCw size={16} /></Button>
        </div>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      {forecast ? <ForecastBody forecast={forecast} /> : loading && <div className="pf-skeleton" aria-hidden><div className="pf-kpis fc-kpis">{[0, 1, 2, 3].map((k) => <div key={k} className="card pf-kpi"><span className="skeleton" style={{ width: "60%", height: 12 }} /><span className="skeleton" style={{ width: "70%", height: 34 }} /><span className="skeleton" style={{ width: "85%", height: 10 }} /></div>)}</div><div className="card"><div className="card-body"><span className="skeleton" style={{ height: 260 }} /></div></div></div>}
    </div>
  );
}

function ForecastBody({ forecast }: { forecast: PlantForecast }) {
  const today = forecast.days[TODAY], tomorrow = forecast.days[TODAY + 1];
  const ahead = forecast.days.slice(TODAY).reduce((sum, day) => sum + day.forecastKwh, 0);
  const soFar = today.actualKwh ?? 0;
  const progress = today.forecastKwh > 0 ? (soFar / today.forecastKwh) * 100 : null;
  return (
    <>
      <section className="pf-kpis fc-kpis" aria-label={t("สรุปการพยากรณ์")}>
        <Stat hero icon={CalendarClock} label={t("พรุ่งนี้คาดว่าผลิต")} energy={tomorrow.forecastKwh}>{tomorrow.date}</Stat>
        <Stat icon={CloudSun} label={t("วันนี้ (คาดการณ์)")} energy={today.forecastKwh}>
          {progress == null ? t("ไม่มีแดดที่คาดการณ์ไว้") : t("ผลิตแล้ว {0} ({1}%)", [formatEnergy(soFar).join(" "), progress.toFixed(0)])}
        </Stat>
        <Stat icon={Sigma} label={t("รวม 3 วัน (วันนี้ + 2 วัน)")} energy={ahead}>{t("เฉลี่ย {0} ต่อวัน", [formatEnergy(ahead / 3).join(" ")])}</Stat>
        <div className="card pf-kpi">
          <span className="pf-kpi-head"><span className="pf-kpi-icon"><Target size={16} aria-hidden /></span><span className="kpi-label">{t("ความแม่นยำย้อนหลัง 7 วัน")}</span></span>
          <span className="kpi-value"><b>{forecast.accuracyPct == null ? "—" : forecast.accuracyPct.toFixed(0)}</b>{forecast.accuracyPct != null && <span>%</span>}</span>
          <small>{forecast.calibration === "history" ? t("ปรับเทียบจากการผลิตจริง {0} วัน", [forecast.calibrationDays]) : t("ประวัติยังไม่พอ ใช้ kWp × 0.8 แทน")}</small>
        </div>
      </section>

      <section className="card" aria-labelledby="fc-hourly">
        <div className="card-head"><h2 id="fc-hourly">{t("พยากรณ์รายชั่วโมง 3 วัน (kWh)")}</h2></div>
        <div className="card-body">
          <HourlyChart hours={forecast.hours} timezone={forecast.timezone} />
          <div className="pf-legend"><span><i style={{ background: "var(--action)" }} />{t("คาดการณ์")}</span><span><i style={{ background: "var(--secondary)" }} />{t("ผลิตจริง")}</span></div>
        </div>
      </section>

      <section className="card" aria-labelledby="fc-daily">
        <div className="card-head"><h2 id="fc-daily">{t("รายวัน: คาดการณ์เทียบผลิตจริง (MWh)")}</h2><span className="header-meta">{t("7 วันย้อนหลังคือการพยากรณ์ย้อนหลัง ใช้วัดความแม่นยำ")}</span></div>
        <div className="card-body">
          <DailyChart days={forecast.days} />
          <div className="pf-legend"><span><i style={{ background: "color-mix(in srgb, var(--action) 35%, var(--neutral-tint))" }} />{t("คาดการณ์")}</span><span><i style={{ background: "var(--secondary)" }} />{t("ผลิตจริง")}</span></div>
        </div>
      </section>
    </>
  );
}

function Stat({ icon: Icon, label, energy, hero, children }: { icon: typeof Target; label: string; energy: number; hero?: boolean; children: React.ReactNode }) {
  const [value, unit] = formatEnergy(energy);
  return (
    <div className={hero ? "card pf-kpi hero" : "card pf-kpi"}>
      <span className="pf-kpi-head"><span className="pf-kpi-icon"><Icon size={16} aria-hidden /></span><span className="kpi-label">{label}</span></span>
      <span className="kpi-value"><b>{value}</b><span>{unit}</span></span>
      <small>{children}</small>
    </div>
  );
}

const W = 960, H = 240, LEFT = 44, BOTTOM = 26;

function niceMax(value: number) {
  if (value <= 0) return 1;
  const step = 10 ** Math.floor(Math.log10(value));
  return Math.ceil(value / step) * step;
}
const tick = (v: number) => (v >= 1000 ? `${Number((v / 1000).toFixed(1))}k` : String(Math.round(v)));

function HourlyChart({ hours, timezone }: { hours: ForecastHour[]; timezone: string }) {
  const max = niceMax(Math.max(...hours.map((h) => Math.max(h.forecastKwh, h.actualKwh ?? 0))));
  const x = (i: number) => LEFT + (i * (W - LEFT - 8)) / Math.max(hours.length - 1, 1);
  const y = (v: number) => H - BOTTOM - (v / max) * (H - BOTTOM - 12);
  const line = (values: (number | null)[]) => values.map((v, i) => (v == null ? "" : `${i && values[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`)).join("");
  const forecastLine = line(hours.map((h) => h.forecastKwh));
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, month: "short", day: "numeric", weekday: "short" });
  const hourOf = (h: ForecastHour) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", hourCycle: "h23" }).format(new Date(h.time)));
  return (
    <svg className="pf-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("กราฟพยากรณ์การผลิตรายชั่วโมง 3 วัน เทียบผลิตจริง")}>
      {[0, 0.5, 1].map((f) => <g key={f}><line x1={LEFT} x2={W - 8} y1={y(f * max)} y2={y(f * max)} className="grid" /><text x={LEFT - 6} y={y(f * max) + 4} textAnchor="end">{tick(f * max)}</text></g>)}
      {hours.map((h, i) => hourOf(h) === 0 && <g key={h.time}><line x1={x(i)} x2={x(i)} y1={12} y2={H - BOTTOM} className="grid" /><text x={x(i) + 4} y={H - 8}>{day.format(new Date(h.time))}</text></g>)}
      <path d={`${forecastLine}L${x(hours.length - 1)} ${y(0)}L${x(0)} ${y(0)}Z`} className="area" />
      <path d={forecastLine} className="line today" />
      <path d={line(hours.map((h) => h.actualKwh))} className="line fc-actual" />
      {hours.map((h, i) => <rect key={h.time} x={x(i) - 5} y={12} width={10} height={H - BOTTOM - 12} className="fc-hit"><title>{`${new Date(h.time).toLocaleString()} · ${t("คาดการณ์")} ${h.forecastKwh.toFixed(0)} kWh${h.actualKwh != null ? ` · ${t("ผลิตจริง")} ${h.actualKwh.toFixed(0)} kWh` : ""} · ${h.irradianceWm2.toFixed(0)} W/m²`}</title></rect>)}
    </svg>
  );
}

function DailyChart({ days }: { days: ForecastDay[] }) {
  const max = niceMax(Math.max(...days.map((d) => Math.max(d.forecastKwh, d.actualKwh ?? 0))));
  const slot = (W - LEFT - 8) / days.length, bar = slot * 0.3;
  const y = (v: number) => H - BOTTOM - (v / max) * (H - BOTTOM - 12);
  return (
    <svg className="pf-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t("กราฟพลังงานรายวัน คาดการณ์เทียบผลิตจริง")}>
      {[0, 0.5, 1].map((f) => <g key={f}><line x1={LEFT} x2={W - 8} y1={y(f * max)} y2={y(f * max)} className="grid" /><text x={LEFT - 6} y={y(f * max) + 4} textAnchor="end">{tick((f * max) / 1000)}</text></g>)}
      {days.map((d, i) => {
        const left = LEFT + i * slot + slot / 2 - bar;
        return (
          <g key={d.date}>
            {i === TODAY && <rect x={LEFT + i * slot + 2} y={8} width={slot - 4} height={H - BOTTOM - 8} className="fc-today" />}
            <rect x={left} y={y(d.forecastKwh)} width={bar} height={H - BOTTOM - y(d.forecastKwh)} rx={2} className="fc-forecast"><title>{`${d.date} · ${t("คาดการณ์")} ${formatEnergy(d.forecastKwh).join(" ")}`}</title></rect>
            {d.actualKwh != null && <rect x={left + bar} y={y(d.actualKwh)} width={bar} height={H - BOTTOM - y(d.actualKwh)} rx={2} className="fc-actual-bar"><title>{`${d.date} · ${t("ผลิตจริง")} ${formatEnergy(d.actualKwh).join(" ")}`}</title></rect>}
            <text x={left + bar} y={H - 8} textAnchor="middle" className={i === TODAY ? "strong" : undefined}>{i === TODAY ? t("วันนี้") : d.date.slice(5)}</text>
          </g>
        );
      })}
    </svg>
  );
}
