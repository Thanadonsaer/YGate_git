"use client";

import { Battery, Building2, Sun, UtilityPole, type LucideIcon } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import type { FlowMode, FlowNode, FlowNodeKey } from "../../lib/energy-flow";
import { formatEnergy, formatPower } from "./format";
import { t } from "../../lib/i18n";

export const NODE_LABEL: Record<FlowNodeKey, string> = { load: t("อาคาร / โหลด"), pv: "Solar PV", ess: t("แบตเตอรี่ (ESS)"), grid: t("การไฟฟ้า (Grid)") };
export const MODE_LABEL: Record<FlowMode, string> = {
  consuming: t("กำลังใช้ไฟ"), generating: t("กำลังผลิต"), import: t("ซื้อไฟ (Import)"), export: t("ขายไฟ (Export)"),
  charging: t("กำลังชาร์จ"), discharging: t("กำลังจ่ายไฟ"), standby: t("สแตนด์บาย"), idle: t("ไม่มีการไหล"), offline: t("ไม่มีข้อมูล"),
};
// three.js only loads with the Site Dashboard; the placeholder keeps the panel height.
const EnergyFlow3D = dynamic(() => import("./energy-flow-3d").then((mod) => mod.EnergyFlow3D), { ssr: false, loading: () => <div className="flow3d" /> });

const ICON: Record<FlowNodeKey, LucideIcon> = { load: Building2, pv: Sun, ess: Battery, grid: UtilityPole };

// Fixed conceptual layout (spec: facility top-center, ESS lower-left, grid
// lower-right; PV upper-left). Points run node -> bus; reversed when power
// flows from the bus to the node. Only configured nodes are drawn.
const GEOM: Record<FlowNodeKey, { pts: [number, number][]; cx: number; cy: number; tx: number; ty: number; anchor: "start" | "end" }> = {
  load: { pts: [[320, 124], [320, 208]], cx: 320, cy: 84, tx: 368, ty: 66, anchor: "start" },
  pv: { pts: [[110, 152], [110, 220], [240, 220]], cx: 110, cy: 112, tx: 158, ty: 94, anchor: "start" },
  ess: { pts: [[110, 290], [110, 240], [240, 240]], cx: 110, cy: 330, tx: 158, ty: 312, anchor: "start" },
  grid: { pts: [[530, 290], [530, 240], [400, 240]], cx: 530, cy: 330, tx: 482, ty: 312, anchor: "end" },
};

function FlowPath({ node }: { node: FlowNode }) {
  const g = GEOM[node.key];
  const pts = node.toBus ? g.pts : [...g.pts].reverse();
  const d = "M" + pts.map((p) => p.join(" ")).join(" L");
  if (node.state === "offline") return <path d={d} fill="none" stroke="var(--neutral)" strokeWidth={3} strokeDasharray="6 6" strokeLinecap="round" strokeLinejoin="round" />;
  if (node.state === "idle") return <path d={d} fill="none" stroke="var(--inactive-flow)" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" />;
  return (
    <>
      <path d={d} fill="none" stroke="var(--action)" strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" markerEnd="url(#flow-arrow)" />
      <path className="flow-dash" d={d} fill="none" stroke="#fff" strokeOpacity={0.95} strokeWidth={2.5} strokeDasharray="0.1 31.9" strokeLinecap="round" />
    </>
  );
}

function NodeArt({ node }: { node: FlowNode }) {
  const g = GEOM[node.key];
  const Icon = ICON[node.key];
  const active = node.state === "active";
  const soc = node.key === "ess" && node.socPercent != null ? Math.max(0, Math.min(100, node.socPercent)) : null;
  return (
    <g transform={`translate(${g.cx} ${g.cy})`}>
      <circle r={38} fill="var(--surface)" stroke={active ? "var(--action-border)" : "var(--line)"} strokeWidth={2} />
      <Icon x={-18} y={-18} width={36} height={36} stroke={active ? "var(--action-press)" : "var(--muted)"} strokeWidth={1.6} aria-hidden />
      {soc !== null && <rect x={-20} y={26} width={40 * (soc / 100)} height={4} rx={2} fill="var(--success)" />}
    </g>
  );
}

function NodeText({ node }: { node: FlowNode }) {
  const g = GEOM[node.key];
  const [value, unit] = formatPower(node.kw);
  const extra = node.key === "ess" && (node.socPercent !== undefined || node.storedKWh !== undefined)
    ? [node.socPercent !== undefined && `SOC ${node.socPercent == null ? "—" : `${Math.round(node.socPercent)}%`}`, node.storedKWh !== undefined && t("{0} ที่เก็บอยู่", [formatEnergy(node.storedKWh).join(" ")])].filter(Boolean).join(" · ")
    : "";
  return (
    <>
      <text x={g.tx} y={g.ty} textAnchor={g.anchor} fontSize={13} fontWeight={500} fill="var(--muted)">{NODE_LABEL[node.key]}</text>
      <text x={g.tx} y={g.ty + 26} textAnchor={g.anchor} fill="var(--ink)">
        <tspan fontSize={22} fontWeight={600}>{value}</tspan>
        <tspan fontSize={13} fill="var(--muted)" dx={4}>{unit}</tspan>
      </text>
      <text x={g.tx} y={g.ty + 44} textAnchor={g.anchor} fontSize={12} fontWeight={500} fill={node.state === "active" ? "var(--action-press)" : "var(--muted)"}>{MODE_LABEL[node.mode]}</text>
      {extra && <text x={g.tx} y={g.ty + 62} textAnchor={g.anchor} fontSize={12} fill="var(--muted)">{extra}</text>}
    </>
  );
}

export function EnergyFlowDiagram({ nodes, paused }: { nodes: FlowNode[]; paused: boolean }) {
  // No WebGL (old GPU, locked-down browser): fall back to the flat SVG.
  const [flat, setFlat] = useState(false);
  const onUnsupported = useCallback(() => setFlat(true), []);
  const summary = nodes.map((n) => `${NODE_LABEL[n.key]}: ${n.kw == null ? t("ไม่มีข้อมูล") : formatPower(n.kw).join(" ")} ${MODE_LABEL[n.mode]}`).join("; ");
  return (
    <div className={paused ? "flow-paused" : undefined}>
      {!flat && <div className="flow3d-wrap" role="img" aria-label={summary}><EnergyFlow3D nodes={nodes} paused={paused} onUnsupported={onUnsupported} /></div>}
      {flat && <svg className="flow-svg" viewBox="0 0 640 400" role="img" aria-label={summary}>
        <defs>
          <marker id="flow-arrow" viewBox="0 0 10 10" refX={7} refY={5} markerWidth={5} markerHeight={5} orient="auto-start-reverse">
            <path d="M0 0 10 5 0 10z" fill="var(--action)" />
          </marker>
        </defs>
        {nodes.map((n) => <FlowPath key={n.key} node={n} />)}
        <rect x={240} y={208} width={160} height={44} rx={22} fill="var(--surface)" stroke="var(--line)" strokeWidth={2} />
        <text x={320} y={235} textAnchor="middle" fontSize={12} fontWeight={500} fill="var(--muted)">{t("ตู้จ่ายไฟ AC")}</text>
        {nodes.map((n) => <NodeArt key={n.key} node={n} />)}
        {nodes.map((n) => <NodeText key={n.key} node={n} />)}
      </svg>}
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
