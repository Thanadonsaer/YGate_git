"use client";

import { useEffect, useMemo, useState } from "react";
import { apiJson, formatDate } from "../../lib/api";
import { t } from "../../lib/i18n";

type DataHistoryDay = { date: string; pulls: number; batches: number; first: string; last: string };
type PlantDataHistory = {
  timezone: string; generatedAt: string;
  plantCreatedAt: string | null; firstDeviceAddedAt: string | null; firstReceivedAt: string | null; lastReceivedAt: string | null;
  loggingSince: string | null; gateways: string[]; days: DataHistoryDay[];
};

const DAY_MS = 86400000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
/** Calendar date of an instant in the plant's timezone (en-CA formats as YYYY-MM-DD). */
const localDay = (at: string, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));
const timeOnly = (at: string, timeZone: string) => new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }).format(new Date(at));
const thaiDate = (date: string) => { const [y, m, d] = date.split("-"); return `${d}/${m}/${y}`; };

/**
 * Data-arrival history from GET /plants/{id}/data-history. Built from the
 * append-only audit log, so it still shows commissioning-day evidence after
 * telemetry retention has dropped the readings themselves. `?evidence=YYYY-MM-DD`
 * preselects a day, for capturing the evidence screen directly.
 */
export function SiteDataHistory({ siteId }: { siteId: string }) {
  const [history, setHistory] = useState<PlantDataHistory | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string>("");

  useEffect(() => {
    setHistory(null); setFailed(false);
    const fromUrl = new URLSearchParams(window.location.search).get("evidence") ?? "";
    setSelected(/^\d{4}-\d{2}-\d{2}$/.test(fromUrl) ? fromUrl : "");
    apiJson<PlantDataHistory>(`/api/v1/plants/${encodeURIComponent(siteId)}/data-history`).then(setHistory).catch(() => setFailed(true));
  }, [siteId]);

  const view = useMemo(() => {
    if (!history) return null;
    const tz = history.timezone;
    const byDate = new Map(history.days.map((day) => [day.date, day]));
    const today = localDay(history.generatedAt, tz);
    const starts = [history.plantCreatedAt, history.loggingSince, history.firstReceivedAt].filter(Boolean).map((at) => localDay(at as string, tz)).sort();
    const start = starts[0] ?? today;
    // Monday-aligned weeks, oldest left, like a contribution calendar.
    const startMs = dayMs(start) - ((new Date(dayMs(start)).getUTCDay() + 6) % 7) * DAY_MS;
    const loggingDay = history.loggingSince ? localDay(history.loggingSince, tz) : null;
    const weeks: { date: string; state: "data" | "none" | "unlogged" | "future" | "before" }[][] = [];
    for (let ms = startMs; ms <= dayMs(today); ms += 7 * DAY_MS) {
      weeks.push(Array.from({ length: 7 }, (_, i) => {
        const date = isoDay(ms + i * DAY_MS);
        const state = date > today ? "future" : date < start ? "before" : byDate.has(date) ? "data" : loggingDay && date < loggingDay ? "unlogged" : "none";
        return { date, state };
      }));
    }
    const max = Math.max(1, ...history.days.map((day) => day.batches));
    return { tz, byDate, weeks, max, today };
  }, [history]);

  if (failed) return null;
  if (!history || !view) return <div className="card" aria-hidden><div className="card-body"><span className="skeleton" style={{ height: 180 }} /></div></div>;

  const pick = selected ? view.byDate.get(selected) : undefined;
  const stamp = (at: string | null) => (at ? formatDate(at) : "—");
  const monthLabel = (week: { date: string }[], i: number) => {
    const first = week[0].date.slice(0, 7);
    return i === 0 || view.weeks[i - 1][0].date.slice(0, 7) !== first ? new Date(`${first}-01T00:00:00Z`).toLocaleString("en-US", { month: "short", timeZone: "UTC" }) : "";
  };

  return (
    <section className="card" aria-labelledby="dh-title">
      <div className="card-head">
        <h2 id="dh-title">{t("ประวัติการรับข้อมูล")}</h2>
        <span className="header-meta">{t("จาก Audit Log (append-only) · ไม่ถูกลบตามรอบ retention ของ telemetry")}</span>
      </div>
      <div className="card-body dh-body">
        <div className="kpi-grid dh-kpis">
          <DhMetric label={t("สร้างไซต์ในระบบ")} value={stamp(history.plantCreatedAt)} />
          <DhMetric label={t("เพิ่มอุปกรณ์ครั้งแรก")} value={stamp(history.firstDeviceAddedAt)} />
          <DhMetric label={t("รับข้อมูลครั้งแรก")} value={stamp(history.firstReceivedAt)} />
          <DhMetric label={t("รับข้อมูลล่าสุด")} value={stamp(history.lastReceivedAt)} />
          <DhMetric label={t("จำนวนวันที่มีข้อมูล")} value={`${history.days.length} ${t("วัน")}`} />
          <DhMetric label="Gateway" value={history.gateways.length ? history.gateways.join(", ") : "—"} />
        </div>

        <div className="dh-calendar-wrap">
          <div className="dh-calendar" role="grid" aria-label={t("ปฏิทินวันที่มีข้อมูลเข้า")}>
            {view.weeks.map((week, i) => (
              <div className="dh-week" key={week[0].date} role="row">
                <span className="dh-month">{monthLabel(week, i)}</span>
                {week.map(({ date, state }) => {
                  const day = view.byDate.get(date);
                  const level = day ? Math.min(4, 1 + Math.floor((day.batches / view.max) * 4)) : 0;
                  const title = day
                    ? `${thaiDate(date)} · ${day.batches.toLocaleString("en-US")} batch · ${timeOnly(day.first, view.tz)}–${timeOnly(day.last, view.tz)}`
                    : `${thaiDate(date)} · ${state === "unlogged" ? t("ก่อนเริ่มบันทึก Audit") : t("ไม่มีข้อมูลเข้า")}`;
                  return (
                    <button
                      key={date}
                      type="button"
                      role="gridcell"
                      className={`dh-cell ${state} l${level}${selected === date ? " selected" : ""}`}
                      disabled={state === "future" || state === "before"}
                      title={title}
                      aria-label={title}
                      onClick={() => setSelected(selected === date ? "" : date)}
                    />
                  );
                })}
              </div>
            ))}
          </div>
          <div className="pf-legend">
            <span><i className="dh-swatch none" />{t("ไม่มีข้อมูลเข้า")}</span>
            <span><i className="dh-swatch l1" /><i className="dh-swatch l2" /><i className="dh-swatch l4" />{t("มีข้อมูลเข้า (เข้ม = จำนวน batch มาก)")}</span>
            {view.weeks.some((w) => w.some((d) => d.state === "unlogged")) && <span><i className="dh-swatch unlogged" />{t("ก่อนเริ่มบันทึก Audit ({0})", [stamp(history.loggingSince)])}</span>}
          </div>
        </div>

        <div className="dh-detail" aria-live="polite">
          <label>
            <span className="kpi-label">{t("ดูวันที่")}</span>
            <input type="date" value={selected} max={view.today} onChange={(event) => setSelected(event.target.value)} />
          </label>
          {!selected ? (
            <span className="kpi-label">{t("เลือกวันในปฏิทิน หรือระบุวันที่ติดตั้ง เพื่อดูรายละเอียดข้อมูลที่เข้ามาวันนั้น")}</span>
          ) : pick ? (
            <div className="dh-proof ok">
              <strong>{t("{0}: มีข้อมูลเข้าจริง", [thaiDate(selected)])}</strong>
              <span>{t("ครั้งแรก {0} · ล่าสุด {1} ({2})", [timeOnly(pick.first, view.tz), timeOnly(pick.last, view.tz), view.tz])}</span>
              <span>{t("รับ {0} batch จาก {1} รอบการดึงข้อมูลที่สำเร็จ", [pick.batches.toLocaleString("en-US"), pick.pulls.toLocaleString("en-US")])}</span>
            </div>
          ) : (
            <div className="dh-proof none">
              <strong>{t("{0}: ไม่พบข้อมูลเข้า", [thaiDate(selected)])}</strong>
              <span>{history.loggingSince && selected < localDay(history.loggingSince, view.tz) ? t("วันนี้อยู่ก่อนที่ระบบเริ่มบันทึกการดึงข้อมูลใน Audit Log จึงยืนยันไม่ได้") : t("Gateway ของไซต์ไม่ได้ส่งข้อมูลที่ระบบรับในวันนี้")}</span>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function DhMetric({ label, value }: { label: string; value: string }) {
  return <div className="kpi"><span className="kpi-label">{label}</span><span className="dh-value">{value}</span></div>;
}
