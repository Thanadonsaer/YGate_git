"use client";

import { useState, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "../../components/ui/tooltip";
import { t } from "../../lib/i18n";

// Hand-drawn SVG charts for the Analytics page, in the same style as the
// Portfolio charts (no chart library in this app). Colours come from CSS
// classes: actual = orange, expected = blue, target = ink, history = gray.

export type Tone = "actual" | "expected" | "target" | "history";
export type Series = {
  key: string; label: string; kind: "bar" | "line"; tone: Tone;
  values: Array<number | null>;
  /** Shown instead of the series when it has no data: why it is N/A. */
  na?: string;
};

/** Divisor and unit so energy reads as kWh, MWh or GWh. */
export function energyScale(max: number): [number, string] {
  if (max >= 1e6) return [1e6, "GWh"];
  return max >= 1000 ? [1000, "MWh"] : [1, "kWh"];
}

export const fmt = (value: number, digits = value >= 100 ? 0 : value >= 10 ? 1 : 2) =>
  value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

function niceMax(value: number): number {
  if (!(value > 0)) return 1;
  const step = 10 ** Math.floor(Math.log10(value));
  const n = value / step;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * step;
}

const H = 250, L = 50, R = 12, TOP = 24, B = 26;

/**
 * Bars and lines over one bucket axis. Energy series auto-scale to kWh/MWh/GWh;
 * otherwise `unit` is printed as given. Legend entries toggle their series;
 * `onPick` makes buckets clickable (drill-down).
 */
export function BucketChart({ labels, series, unit = "energy", onPick, pickHint, narrow }: {
  labels: string[]; series: Series[]; unit?: string; onPick?: (index: number) => void; pickHint?: string;
  /** Half-width panel: a narrower viewBox keeps the text the same size as in wide panels. */
  narrow?: boolean;
}) {
  const W = narrow ? 440 : 720;
  const [hidden, setHidden] = useState<string[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const shown = series.filter((s) => !s.na && !hidden.includes(s.key));
  const max = Math.max(0, ...shown.flatMap((s) => s.values.map((v) => v ?? 0)));
  const [div, label] = unit === "energy" ? energyScale(max) : [1, unit];
  const top = niceMax(max / div);
  const n = Math.max(labels.length, 1);
  const slot = (W - L - R) / n;
  const x = (i: number) => L + slot * (i + 0.5);
  const y = (v: number) => H - B - ((v / div) / top) * (H - B - TOP);
  const bars = shown.filter((s) => s.kind === "bar");
  const barWidth = Math.min(28, (slot * 0.72) / Math.max(bars.length, 1));
  const every = Math.ceil(n / 10);

  const line = (values: Array<number | null>) => {
    let d = "", pen = false;
    values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const value = (v: number | null) => (v == null ? "N/A" : `${fmt(v / div)} ${label}`);

  if (labels.length === 0) return <ChartEmpty />;
  return (
    <div className="ea-chart">
      <div className="ea-plot" onMouseLeave={() => setHover(null)}>
        <svg
          viewBox={`0 0 ${W} ${H}`} className={onPick ? "pf-chart pickable" : "pf-chart"} role="img"
          aria-label={series.map((s) => s.label).join(", ")}
          onMouseMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const i = Math.floor((((event.clientX - box.left) / box.width) * W - L) / slot);
            setHover(i >= 0 && i < n ? i : null);
          }}
          onClick={() => hover != null && onPick?.(hover)}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((f) => (
            <g key={f}><line x1={L} x2={W - R} y1={y(f * top * div)} y2={y(f * top * div)} className="grid" /><text x={L - 6} y={y(f * top * div) + 4} textAnchor="end">{fmt(f * top)}</text></g>
          ))}
          <text x={4} y={12} className="ea-axis-unit">{label}</text>
          {hover != null && <rect x={L + slot * hover} y={TOP} width={slot} height={H - B - TOP} className="ea-hover-band" />}
          {bars.map((s, k) => s.values.map((v, i) => v != null && v > 0 && (
            <rect key={`${s.key}${i}`} className={`ea-${s.tone}`} x={x(i) - (barWidth * bars.length) / 2 + k * barWidth} y={y(v)} width={Math.max(barWidth - 1, 1)} height={H - B - y(v)} rx={2} />
          )))}
          {shown.filter((s) => s.kind === "line").map((s) => <path key={s.key} d={line(s.values)} className={`line ea-${s.tone}`} />)}
          {shown.filter((s) => s.kind === "line").map((s) => s.values.map((v, i) => v != null && (s.values[i - 1] == null && s.values[i + 1] == null) && <circle key={`${s.key}${i}`} cx={x(i)} cy={y(v)} r={3} className={`ea-${s.tone}`} />))}
          {labels.map((text, i) => i % every === 0 && <text key={i} x={x(i)} y={H - 8} textAnchor="middle">{text}</text>)}
        </svg>
        {hover != null && (
          <div className="ea-tip" style={x(hover) / W > 0.6 ? { right: `${100 - (x(hover) / W) * 100}%` } : { left: `${(x(hover) / W) * 100}%` }} role="status">
            <strong>{labels[hover]}</strong>
            {series.filter((s) => !s.na && !hidden.includes(s.key)).map((s) => <span key={s.key}><i className={`ea-key ea-${s.tone}`} />{s.label}<b>{value(s.values[hover])}</b></span>)}
            {onPick && pickHint && <em>{pickHint}</em>}
          </div>
        )}
      </div>
      <Legend series={series} hidden={hidden} onToggle={(key) => setHidden((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]))} />
    </div>
  );
}

export function Legend({ series, hidden, onToggle }: { series: Series[]; hidden: string[]; onToggle: (key: string) => void }) {
  return (
    <div className="ea-legend">
      {series.map((s) => s.na ? (
        <Info key={s.key} text={s.na}><span className="ea-legend-item na"><i className={`ea-key ea-${s.tone}`} />{s.label} · N/A</span></Info>
      ) : (
        <button key={s.key} type="button" className="ea-legend-item" aria-pressed={!hidden.includes(s.key)} onClick={() => onToggle(s.key)}>
          <i className={`ea-key ea-${s.tone}${s.kind === "line" ? " line" : ""}`} />{s.label}
        </button>
      ))}
    </div>
  );
}

/** Date x hour grid; darker = more energy. */
export function Heatmap({ rows }: { rows: Array<{ label: string; values: Array<number | null> }> }) {
  const [tip, setTip] = useState<string>("");
  const max = Math.max(0, ...rows.flatMap((row) => row.values.map((v) => v ?? 0)));
  const [div, unit] = energyScale(max);
  if (rows.length === 0) return <ChartEmpty />;
  return (
    <div className="ea-heat-wrap">
      <div className="ea-heat" role="img" aria-label={t("พลังงานรายชั่วโมงแยกตามวัน")} onMouseLeave={() => setTip("")}>
        <span />
        {Array.from({ length: 24 }, (_, h) => <small key={h} className="ea-heat-hour">{h % 3 === 0 ? String(h).padStart(2, "0") : ""}</small>)}
        {rows.map((row) => [
          <small key={row.label} className="ea-heat-day">{row.label}</small>,
          ...row.values.map((v, h) => (
            <i
              key={`${row.label}${h}`}
              className={v == null ? "empty" : undefined}
              style={v == null ? undefined : { background: `color-mix(in srgb, var(--action) ${Math.round(8 + (v / (max || 1)) * 92)}%, var(--neutral-tint))` }}
              onMouseEnter={() => setTip(`${row.label} ${String(h).padStart(2, "0")}:00 · ${v == null ? t("ไม่มีข้อมูล") : `${fmt(v / div)} ${unit}`}`)}
            />
          )),
        ])}
      </div>
      <div className="ea-heat-foot">
        <span className="ea-heat-scale" aria-hidden><i /></span>
        <span>0 – {fmt(max / div)} {unit}</span>
        <span className="ea-heat-tip" aria-live="polite">{tip}</span>
      </div>
    </div>
  );
}

/** Labelled horizontal bars, each scaled to the largest. */
export function HBars({ items }: { items: Array<{ label: string; value: number; tone: string; text: string }> }) {
  const max = Math.max(...items.map((item) => item.value), 0) || 1;
  return (
    <ul className="ea-hbars">
      {items.map((item) => (
        <li key={item.label}>
          <span>{item.label}</span>
          <span className="ea-hbar"><i className={item.tone} style={{ width: `${(item.value / max) * 100}%` }} /></span>
          <b>{item.text}</b>
        </li>
      ))}
    </ul>
  );
}

export function Spark({ values }: { values: number[] }) {
  if (values.length < 2) return <span className="ea-spark" aria-hidden />;
  const max = Math.max(...values), min = Math.min(0, ...values);
  const span = max - min || 1;
  const points = values.map((v, i) => `${((i * 118) / (values.length - 1) + 1).toFixed(1)},${(30 - ((v - min) / span) * 26).toFixed(1)}`).join(" ");
  return <svg className="ea-spark" viewBox="0 0 120 32" preserveAspectRatio="none" aria-hidden><polyline points={points} /></svg>;
}

export function Info({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {children ? <span tabIndex={0} className="ea-info-wrap" aria-label={text}>{children}</span>
          : <button type="button" className="ea-info" aria-label={text}>i</button>}
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

export function ChartEmpty({ text = t("ไม่มีข้อมูลในช่วงที่เลือก") }: { text?: string }) {
  return <div className="ea-empty">{text}</div>;
}
