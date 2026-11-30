"use client";

import { ArrowRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiJson } from "../../lib/api";
import { t } from "../../lib/i18n";
import { PowerCurve } from "../dashboard/portfolio-page";
import { formatEnergy, formatPower } from "./format";

type InverterSummary = {
  deviceId: string; name: string; hasPowerRole: boolean; ratedKw: number | null; powerNowKw: number | null; lastReceivedAt: string | null;
  energyTodayKwh: number; dailyKwh: number[]; yield7d: number | null; ratio: number | null; status: InverterStatus;
};
type InverterStatus = "OK" | "LOW" | "VERY_LOW" | "NO_RATED" | "NO_DATA";
type PlantSummary = { days: string[]; hourlyTodayKw: number[]; hourlyYesterdayKw: number[]; dailyKwh: number[]; inverters: InverterSummary[] };

const STATUS: Record<InverterStatus, { label: string; tone: string }> = {
  VERY_LOW: { label: t("ผลิตต่ำมาก"), tone: "bad" },
  LOW: { label: t("ต่ำกว่าเกณฑ์"), tone: "warn" },
  NO_DATA: { label: t("ไม่มีข้อมูล"), tone: "off" },
  OK: { label: t("ปกติ"), tone: "ok" },
  NO_RATED: { label: t("ไม่มี Pmax"), tone: "off" },
};
// Problems first, so O&M sees the inverter to visit without scrolling.
const ORDER: InverterStatus[] = ["VERY_LOW", "LOW", "NO_DATA", "OK", "NO_RATED"];

/** Site Dashboard trends and inverter ranking from GET /plants/{id}/summary (spec E). */
export function SiteTrends({ siteId }: { siteId: string }) {
  const [summary, setSummary] = useState<PlantSummary | null>(null);
  useEffect(() => {
    setSummary(null);
    const load = () => void apiJson<PlantSummary>(`/api/v1/plants/${encodeURIComponent(siteId)}/summary`).then(setSummary).catch(() => undefined);
    load();
    const timer = window.setInterval(load, 60000);
    return () => window.clearInterval(timer);
  }, [siteId]);

  const rows = useMemo(() => [...(summary?.inverters ?? [])].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.ratio ?? 9) - (b.ratio ?? 9) || a.name.localeCompare(b.name)), [summary]);
  if (!summary) return <div className="pf-row" aria-hidden><div className="card"><div className="card-body"><span className="skeleton" style={{ height: 220 }} /></div></div><div className="card"><div className="card-body"><span className="skeleton" style={{ height: 220 }} /></div></div></div>;

  const peakHour = summary.hourlyTodayKw.some((kw) => kw > 0) ? summary.hourlyTodayKw.indexOf(Math.max(...summary.hourlyTodayKw)) : null;
  const best = Math.max(...rows.map((row) => row.yield7d ?? 0)) || 1;
  const flagged = rows.filter((row) => row.status === "LOW" || row.status === "VERY_LOW").length;
  const analyze = <Link className="text-link" href={`/energy-analysis?plant=${encodeURIComponent(siteId)}`}>{t("วิเคราะห์ต่อ")} <ArrowRight size={12} aria-hidden /></Link>;

  return (
    <>
      <div className="pf-row">
        <section className="card" aria-labelledby="st-power">
          <div className="card-head"><h2 id="st-power">{t("กำลังผลิต (kW)")}</h2>{analyze}</div>
          <div className="card-body">
            <PowerCurve today={summary.hourlyTodayKw} yesterday={summary.hourlyYesterdayKw} peakHour={peakHour} />
            <div className="pf-legend"><span><i style={{ background: "var(--series-1)" }} />{t("วันนี้")}</span><span><i className="dashed" />{t("เมื่อวาน")}</span><span>{t("ค่าเฉลี่ยรายชั่วโมง")}</span></div>
          </div>
        </section>
        <section className="card" aria-labelledby="st-daily">
          <div className="card-head"><h2 id="st-daily">{t("พลังงาน 7 วัน")}</h2><span className="header-meta">{formatEnergy(summary.dailyKwh.reduce((a, b) => a + b, 0)).join(" ")}</span></div>
          <div className="card-body"><WeekBars days={summary.days} values={summary.dailyKwh} /></div>
        </section>
      </div>

      <section className="card" aria-labelledby="st-rank">
        <div className="card-head">
          <h2 id="st-rank">{t("อันดับ Inverter")}</h2>
          <span className="header-meta">{flagged > 0 ? t("{0} ตัวผลิตต่ำกว่าค่ากลางของไซต์", [flagged]) : t("เทียบ kWh/kWp 7 วันกับค่ากลางของไซต์ (สภาพอากาศเดียวกัน)")}</span>
        </div>
        <div className="table-wrap">
          <table className="simple-table pf-ranking">
            <thead><tr><th>Inverter</th><th className="num">{t("ตอนนี้")}</th><th className="num">{t("วันนี้")}</th><th className="num">Pmax</th><th>{t("kWh/kWp 7 วัน")}</th><th>{t("7 วัน")}</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={6} className="table-state">{t("ไซต์นี้ยังไม่มีอุปกรณ์")}</td></tr>}
              {rows.map((row) => {
                const status = STATUS[row.status];
                return (
                  <tr key={row.deviceId}>
                    <td>
                      <span className={`pf-dot ${status.tone}`} aria-hidden /> <strong>{row.name}</strong>
                      <span className={`st-status ${status.tone}`}>{status.label}</span>
                      {!row.hasPowerRole && <span className="sub">{t("Model ยังไม่มี Register role AC_POWER")}</span>}
                    </td>
                    <td className="num">{row.powerNowKw == null ? "—" : formatPower(row.powerNowKw).join(" ")}</td>
                    <td className="num">{formatEnergy(row.energyTodayKwh).join(" ")}</td>
                    <td className="num">{row.ratedKw == null ? "—" : `${Math.round(row.ratedKw).toLocaleString("en-US")} kW`}</td>
                    <td>
                      {row.yield7d == null ? <span className="stale">—</span> : (
                        <div className="pf-yield" title={row.ratio == null ? undefined : t("{0}% ของค่ากลาง", [(row.ratio * 100).toFixed(0)])}>
                          <div className="pf-bar"><i className={status.tone} style={{ width: `${(row.yield7d / best) * 100}%` }} /></div>
                          <span>{row.yield7d.toFixed(1)}</span>
                        </div>
                      )}
                    </td>
                    <td><Spark values={row.dailyKwh} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function WeekBars({ days, values }: { days: string[]; values: number[] }) {
  const max = Math.max(...values) || 1;
  const W = 360, H = 200, slot = W / values.length, bar = slot * 0.6;
  return (
    <svg className="pf-chart" viewBox={`0 0 ${W} ${H + 20}`} role="img" aria-label={t("พลังงานรายวัน 7 วัน")}>
      {values.map((kwh, i) => {
        const h = Math.max(1, (kwh / max) * (H - 24));
        const x = i * slot + (slot - bar) / 2;
        return (
          <g key={days[i]}>
            <rect x={x} y={H - h} width={bar} height={h} rx={3} style={{ fill: i === values.length - 1 ? "var(--series-1)" : "color-mix(in srgb, var(--series-1) 35%, var(--neutral-tint))" }}><title>{`${days[i]} · ${formatEnergy(kwh).join(" ")}`}</title></rect>
            <text x={x + bar / 2} y={H - h - 6} textAnchor="middle">{formatEnergy(kwh)[0]}</text>
            <text x={x + bar / 2} y={H + 14} textAnchor="middle" className={i === values.length - 1 ? "strong" : undefined}>{days[i].slice(8)}</text>
          </g>
        );
      })}
    </svg>
  );
}

function Spark({ values }: { values: number[] }) {
  const max = Math.max(...values) || 1;
  const points = values.map((v, i) => `${(i * 88) / Math.max(values.length - 1, 1) + 1},${23 - (v / max) * 20}`).join(" ");
  return <svg className="pf-spark" viewBox="0 0 90 26" aria-hidden><polyline points={points} /></svg>;
}
