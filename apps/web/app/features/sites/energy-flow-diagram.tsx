"use client";

import { Battery, Building2, Sun, UtilityPole, type LucideIcon } from "lucide-react";
import type { FlowMode, FlowNode, FlowNodeKey } from "../../lib/energy-flow";
import { formatEnergy, formatPower } from "./format";
import { t } from "../../lib/i18n";

export const NODE_LABEL: Record<FlowNodeKey, string> = { load: t("อาคาร / โหลด"), pv: "Solar PV", ess: t("แบตเตอรี่ (ESS)"), grid: t("การไฟฟ้า (Grid)") };
export const MODE_LABEL: Record<FlowMode, string> = {
  consuming: t("กำลังใช้ไฟ"), generating: t("กำลังผลิต"), import: t("ซื้อไฟ (Import)"), export: t("ขายไฟ (Export)"),
  charging: t("กำลังชาร์จ"), discharging: t("กำลังจ่ายไฟ"), standby: t("สแตนด์บาย"), idle: t("ไม่มีการไหล"), offline: t("ไม่มีข้อมูล"),
};
const ICON: Record<FlowNodeKey, LucideIcon> = { load: Building2, pv: Sun, ess: Battery, grid: UtilityPole };
const KEYS: FlowNodeKey[] = ["pv", "load", "ess", "grid"];

// Illustrations in public/energy-flow, drawn bottom-centre on each node's
// anchor at this size (viewBox units, native aspect ratio).
const ART: Record<FlowNodeKey, { src: string; w: number; h: number }> = {
  pv: { src: "/energy-flow/pv.png", w: 134, h: 96 },
  load: { src: "/energy-flow/load.png", w: 150, h: 131 },
  ess: { src: "/energy-flow/ess.png", w: 116, h: 113 },
  grid: { src: "/energy-flow/grid.png", w: 86, h: 133 },
};

// --- Layout -----------------------------------------------------------------
// Every node meets one AC bus point; points run node -> bus and are reversed
// when power flows from the bus to the node. Lines stop at the top of the art
// so a dimmed (unlinked) node does not show a line through it.
const BUS: [number, number] = [360, 178];
const GEOM: Record<FlowNodeKey, { at: [number, number]; pts: [number, number][]; text: [number, number]; anchor: "start" | "middle" }> = {
  pv: { at: [360, 116], pts: [[360, 108], BUS], text: [446, 50], anchor: "start" },
  load: { at: [360, 342], pts: [[360, 216], BUS], text: [452, 262], anchor: "start" },
  ess: { at: [140, 344], pts: [[140, 236], [140, BUS[1]], BUS], text: [140, 376], anchor: "middle" },
  grid: { at: [580, 344], pts: [[580, 214], [580, BUS[1]], BUS], text: [580, 376], anchor: "middle" },
};

/** Polyline with rounded corners. */
function rounded(pts: [number, number][], r = 18): string {
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [p, c, n] = [pts[i - 1], pts[i], pts[i + 1]];
    const into = Math.min(r, Math.hypot(c[0] - p[0], c[1] - p[1]) / 2), out = Math.min(r, Math.hypot(n[0] - c[0], n[1] - c[1]) / 2);
    const a = [c[0] - Math.sign(c[0] - p[0]) * into, c[1] - Math.sign(c[1] - p[1]) * into];
    const b = [c[0] + Math.sign(n[0] - c[0]) * out, c[1] + Math.sign(n[1] - c[1]) * out];
    d += ` L${a[0]} ${a[1]} Q${c[0]} ${c[1]} ${b[0]} ${b[1]}`;
  }
  const last = pts[pts.length - 1];
  return `${d} L${last[0]} ${last[1]}`;
}

function FlowPath({ k, node }: { k: FlowNodeKey; node?: FlowNode }) {
  const pts = GEOM[k].pts;
  const d = rounded(node?.state === "active" && !node.toBus ? [...pts].reverse() : pts);
  if (!node || node.state === "idle") return <path d={d} fill="none" stroke="var(--inactive-flow)" strokeWidth={4} strokeLinecap="round" opacity={node ? 1 : 0.6} />;
  if (node.state === "offline") return <path d={d} fill="none" stroke="var(--neutral)" strokeWidth={3} strokeDasharray="6 7" strokeLinecap="round" />;
  return (
    <>
      <path d={d} fill="none" stroke="var(--action-subtle)" strokeWidth={10} strokeLinecap="round" />
      <path d={d} fill="none" stroke="var(--action)" strokeWidth={4} strokeLinecap="round" />
      <path className="flow-dash" d={d} fill="none" stroke="var(--surface)" strokeWidth={3} strokeDasharray="0.1 31.9" strokeLinecap="round" />
    </>
  );
}

function NodeText({ k, node }: { k: FlowNodeKey; node?: FlowNode }) {
  const { text: [x, y], anchor } = GEOM[k];
  const [value, unit] = formatPower(node?.kw);
  const extra = node && k === "ess"
    ? [node.socPercent != null && `SOC ${Math.round(node.socPercent)}%`, node.storedKWh != null && t("{0} ที่เก็บอยู่", [formatEnergy(node.storedKWh).join(" ")])].filter(Boolean).join(" · ")
    : "";
  return (
    <g textAnchor={anchor}>
      <text x={x} y={y} fontSize={13} fontWeight={500} fill="var(--muted)">{NODE_LABEL[k]}</text>
      {node ? (
        <>
          <text x={x} y={y + 30} fill="var(--ink)">
            <tspan fontSize={28} fontWeight={500} className="flow-value">{value}</tspan>
            <tspan fontSize={14} fill="var(--muted)" dx={5}>{unit}</tspan>
          </text>
          <text x={x} y={y + 50} fontSize={12} fontWeight={500} fill={node.state === "active" ? "var(--action-press)" : "var(--muted)"}>{MODE_LABEL[node.mode]}{extra && <tspan fill="var(--muted)" fontWeight={400}>{` · ${extra}`}</tspan>}</text>
        </>
      ) : (
        <text x={x} y={y + 22} fontSize={12} fill="var(--muted)">{t("ยังไม่ได้ผูกจุดวัด")}</text>
      )}
    </g>
  );
}

export function EnergyFlowDiagram({ nodes, paused }: { nodes: FlowNode[]; paused: boolean }) {
  const byKey = new Map(nodes.map((n) => [n.key, n]));
  const summary = nodes.map((n) => `${NODE_LABEL[n.key]}: ${n.kw == null ? t("ไม่มีข้อมูล") : formatPower(n.kw).join(" ")} ${MODE_LABEL[n.mode]}`).join("; ");
  return (
    <div className={paused ? "flow-paused" : undefined}>
      <svg className="flow-svg" viewBox="0 0 720 440" role="img" aria-label={summary}>
        {KEYS.map((k) => <FlowPath key={k} k={k} node={byKey.get(k)} />)}
        <circle cx={BUS[0]} cy={BUS[1]} r={6} fill="var(--surface)" stroke="var(--inactive-flow)" strokeWidth={2} />
        <text x={BUS[0] + 14} y={BUS[1] - 10} fontSize={11} fontWeight={500} fill="var(--muted)">{t("ตู้จ่ายไฟ AC")}</text>
        {KEYS.map((k) => (
          <image key={k} className="flow-art" href={ART[k].src} x={GEOM[k].at[0] - ART[k].w / 2} y={GEOM[k].at[1] - ART[k].h} width={ART[k].w} height={ART[k].h} opacity={byKey.has(k) ? 1 : 0.35} />
        ))}
        {KEYS.map((k) => <NodeText key={k} k={k} node={byKey.get(k)} />)}
      </svg>
      {/* Phones get a readable list instead of a scaled-down diagram. */}
      <ul className="flow-list">
        {nodes.map((n) => {
          const Icon = ICON[n.key];
          const [value, unit] = formatPower(n.kw);
          return (
            <li key={n.key} className={n.state}>
              <span className="fl-icon"><Icon size={18} aria-hidden /></span>
              <div>
                <strong>{NODE_LABEL[n.key]}</strong>
                <small>
                  {MODE_LABEL[n.mode]}
                  {n.state === "active" && (n.toBus ? t(" · จ่ายเข้า bus →") : t(" · ← รับจาก bus"))}
                  {n.key === "ess" && n.socPercent != null && ` · SOC ${Math.round(n.socPercent)}%`}
                </small>
              </div>
              <b>{value} <span>{unit}</span></b>
            </li>
          );
        })}
      </ul>
      <div className="flow-legend">
        <span><i style={{ borderColor: "var(--action)" }} />{t("Flow ที่ active (ทิศตามค่าที่วัดได้)")}</span>
        <span><i style={{ borderColor: "var(--inactive-flow)" }} />Idle</span>
        <span><i style={{ borderColor: "var(--neutral)", borderTopStyle: "dashed" }} />{t("ออฟไลน์ / ข้อมูลค้าง")}</span>
      </div>
    </div>
  );
}
