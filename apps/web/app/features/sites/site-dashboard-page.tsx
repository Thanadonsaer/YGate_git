"use client";

import { Activity, AlertTriangle, Bell, CheckCircle2, Clock, Cpu, Info, MapPin, PauseCircle, RefreshCw, Settings2, WifiOff, Zap, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePlatformSession } from "../../components/platform-shell";
import { Button } from "../../components/ui/button";
import { FormMessage } from "../../components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { apiJson, errorMessage, formatDate } from "../../lib/api";
import { EMPTY_ENERGY_FLOW, hasFlowNodes, resolveFlow, type EnergyFlowConfig, type FlowMode } from "../../lib/energy-flow";
import { can, hasPermission } from "../../lib/permissions";
import { calculateCapacityFactor } from "../../lib/portfolio-kpi";
import { usePlantTelemetry } from "../../lib/realtime";
import type { AlarmEvent, DashboardOverview, DashboardPlantStatus, Plant } from "../../lib/types";
import { EnergyFlowDiagram, MODE_LABEL } from "./energy-flow-diagram";
import { SiteTrends } from "./site-trends";
import { SiteDataHistory } from "./data-history";
import { EnergyFlowEditor } from "./energy-flow-editor";
import { formatEnergy, formatPower } from "./format";
import { t } from "../../lib/i18n";
import { storePlant } from "../../lib/scope";


export type SiteTab = "dashboard" | "devices" | "alarms";

type Tone = "success" | "warning" | "danger" | "neutral" | "brand";
function Badge({ tone, icon: Icon, children }: { tone: Tone; icon: LucideIcon; children: React.ReactNode }) {
  return <span className={`badge badge-${tone}`}><Icon size={14} aria-hidden />{children}</span>;
}
const COMM: Record<DashboardPlantStatus["communicationStatus"], { label: string; tone: Tone; icon: LucideIcon }> = {
  ONLINE: { label: t("ปกติ"), tone: "success", icon: CheckCircle2 },
  DEGRADED: { label: t("ไม่สมบูรณ์"), tone: "warning", icon: AlertTriangle },
  OFFLINE: { label: t("ออฟไลน์"), tone: "neutral", icon: WifiOff },
  NO_DEVICES: { label: t("ไม่มีอุปกรณ์"), tone: "neutral", icon: Info },
  DISABLED: { label: t("ปิดใช้งาน"), tone: "neutral", icon: PauseCircle },
};
const SEVERITY: Record<AlarmEvent["severity"], { label: string; tone: Tone }> = {
  critical: { label: "Critical", tone: "danger" }, major: { label: "Major", tone: "danger" }, warning: { label: "Warning", tone: "warning" },
  info: { label: "Info", tone: "neutral" },
};
const ESS_TONE: Partial<Record<FlowMode, Tone>> = { charging: "brand", discharging: "brand" };

function Metric({ label, value, unit, note }: { label: string; value: string; unit?: string; note?: string }) {
  return (
    <div className="kpi">
      <span className="kpi-label">{label}</span>
      <span className="kpi-value"><b>{value}</b>{unit && <span>{unit}</span>}</span>
      {note && <small>{note}</small>}
    </div>
  );
}

/**
 * One site, monitoring-first (genesis-DESIGN.md "Site Dashboard"): status
 * strip, live energy flow + KPI summary, recent alarms; Devices and Alarms
 * tabs stay scoped to this site. Everything here is read-only except the
 * energy-flow topology, which plant editors configure.
 */
export function SiteDashboardPage({ siteId, tab }: { siteId: string; tab: SiteTab }) {
  const { user } = usePlatformSession();
  const router = useRouter();
  const [plant, setPlant] = useState<Plant | null>(null);
  const [plants, setPlants] = useState<Plant[]>([]);
  const [overview, setOverview] = useState<DashboardOverview | null>(null);
  const [flowConfig, setFlowConfig] = useState<EnergyFlowConfig>(EMPTY_ENERGY_FLOW);
  const [alarms, setAlarms] = useState<AlarmEvent[]>([]);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // Catalogs carry each register's unit; without it a W meter would read as kW.
  const telemetry = usePlantTelemetry(siteId, { catalogs: true });
  useEffect(() => storePlant(siteId), [siteId]);
  const canAlarms = hasPermission(user, "alarm:read");

  const load = useCallback(async () => {
    setError("");
    const base = `/api/v1/plants/${encodeURIComponent(siteId)}`;
    try {
      const [nextPlant, nextPlants, nextOverview, nextFlow, nextAlarms] = await Promise.all([
        apiJson<Plant>(base, { messages: { 404: t("ไม่พบไซต์นี้ หรือบัญชีนี้ไม่มีสิทธิ์เข้าถึง"), default: t("ไม่สามารถโหลดข้อมูลไซต์ได้") } }),
        apiJson<Plant[]>("/api/v1/plants").catch(() => [] as Plant[]),
        apiJson<DashboardOverview>("/api/v1/dashboard/overview").catch(() => null),
        apiJson<EnergyFlowConfig>(`${base}/energy-flow`).catch(() => EMPTY_ENERGY_FLOW),
        canAlarms ? apiJson<AlarmEvent[]>(`${base}/alarms/events?limit=50`).catch(() => [] as AlarmEvent[]) : Promise.resolve([] as AlarmEvent[]),
      ]);
      setPlant(nextPlant);
      setPlants(nextPlants);
      setOverview(nextOverview);
      setFlowConfig(nextFlow);
      setAlarms(nextAlarms);
    } catch (cause) {
      setPlant(null);
      setError(errorMessage(cause));
    }
  }, [siteId, canAlarms]);

  useEffect(() => { void load(); }, [load]);
  // Re-evaluate staleness even when no new message arrives.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  const status = overview?.plants.find((item) => item.plantId === siteId);
  const staleAfterMs = (overview?.staleAfterSeconds ?? 600) * 1000;
  const units = telemetry.catalogs;
  const nodes = useMemo(() => resolveFlow(flowConfig, {
    latest: telemetry.latestByDevice, now, staleAfterMs,
    // Unknown unit (catalog not loaded / point gone) reads as no data, never a guess.
    unitOf: (b) => units[b.deviceId]?.[b.pointKey]?.unit ?? "?",
  }), [flowConfig, telemetry.latestByDevice, now, staleAfterMs, units]);
  const pvNode = nodes.find((n) => n.key === "pv");
  const essNode = nodes.find((n) => n.key === "ess");
  const openAlarms = alarms.filter((a) => !a.clearedAt);
  const deviceName = (id: string) => telemetry.devices.find((d) => d.id === id)?.name ?? id.slice(0, 8);
  const flowPaused = status?.communicationStatus === "OFFLINE" || nodes.every((n) => n.state === "offline");

  if (error && !plant) {
    return (
      <div className="content">
        <FormMessage>{error}</FormMessage>
        <Link className="secondary-button" href="/" style={{ marginTop: 16 }}>{t("กลับไปภาพรวม")}</Link>
      </div>
    );
  }

  const comm = status ? COMM[status.communicationStatus] : null;
  const [pvValue, pvUnit] = formatPower(pvNode?.kw);
  const capacityFactor = pvNode?.kw != null && plant?.installedAcKw ? calculateCapacityFactor(pvNode.kw, plant.installedAcKw) : null;
  const tabs: [SiteTab, string, LucideIcon, string][] = [
    ["dashboard", "Dashboard", Activity, ""],
    ["devices", t("อุปกรณ์"), Cpu, "/devices"],
    ...(canAlarms ? [["alarms", "Alarms", Bell, "/alarms"] as [SiteTab, string, LucideIcon, string]] : []),
  ];

  return (
    <div className="content site-content">
      <div className="section-heading">
        <div>
          <p>Site · {plant?.code ?? "…"}</p>
          <h2>{plant?.name ?? t("กำลังโหลด…")}</h2>
          {plant && <div className="header-meta"><MapPin size={14} aria-hidden /> {plant.organizationName} · {plant.timezone}</div>}
        </div>
        <div className="heading-actions">
          {plants.length > 1 && (
            <Select value={siteId} onValueChange={(id) => router.push(`/sites/${id}${tabs.find(([key]) => key === tab)?.[3] ?? ""}`)}>
              <SelectTrigger className="w-56" aria-label={t("เปลี่ยนไซต์")}><SelectValue /></SelectTrigger>
              <SelectContent>{plants.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}</SelectContent>
            </Select>
          )}
          {tab === "dashboard" && can(user, "plant", "update") && (
            <Button variant="secondary" onClick={() => setEditing(true)}><Settings2 size={16} /> {t("ตั้งค่า Energy flow")}</Button>
          )}
          <Button variant="icon" onClick={() => { void load(); telemetry.reload(); }} title={t("รีเฟรช")} aria-label={t("รีเฟรชข้อมูลไซต์")}><RefreshCw size={16} /></Button>
        </div>
      </div>

      <nav className="site-tabs" aria-label={t("หน้าของไซต์")}>
        {tabs.map(([key, label, Icon, path]) => (
          <Link key={key} href={`/sites/${siteId}${path}`} aria-current={tab === key ? "page" : undefined}><Icon size={16} aria-hidden />{label}</Link>
        ))}
      </nav>

      {error && <FormMessage>{error}</FormMessage>}
      {telemetry.error && <FormMessage severity="warn">{telemetry.error}</FormMessage>}

      {tab === "dashboard" && (
        <>
          <div className="status-strip" role="group" aria-label={t("สถานะไซต์")}>
            <div>
              <span className="label">{t("การสื่อสาร")}</span>
              {comm ? <Badge tone={comm.tone} icon={comm.icon}>{comm.label}</Badge> : <span>—</span>}
              <span className={status?.communicationStatus === "ONLINE" ? "label" : "stale"}>
                {status?.lastObservedAt ? t("ข้อมูลล่าสุด {0}", [formatDate(status.lastObservedAt)]) : t("ยังไม่มีข้อมูล")}
              </span>
            </div>
            {essNode && (
              <div><span className="label">{t("สถานะ ESS")}</span><Badge tone={ESS_TONE[essNode.mode] ?? "neutral"} icon={essNode.state === "offline" ? WifiOff : Zap}>{MODE_LABEL[essNode.mode]}</Badge></div>
            )}
            {status && <div><span className="label">{t("อุปกรณ์รายงาน")}</span><b>{status.reportingDeviceCount}/{status.activeDeviceCount}</b></div>}
            <div className="right"><span className="label">{t("ทำงานปลอดภัยต่อเนื่อง")}</span><b>—</b><span className="label">{t("ยังไม่มีบันทึก")}</span></div>
          </div>

          <div className="site-hero">
            <section className="card flow-card" aria-labelledby="flow-title">
              <div className="card-head">
                <h2 id="flow-title">{t("Energy flow สด")}</h2>
                <span className="header-meta">{flowPaused ? <><AlertTriangle size={14} aria-hidden /> {t("หยุดแสดง flow · ข้อมูลค้าง")}</> : <><Clock size={14} aria-hidden /> {t("อัปเดตอัตโนมัติ")}</>}</span>
              </div>
              {hasFlowNodes(flowConfig) ? (
                <EnergyFlowDiagram nodes={nodes} paused={flowPaused} />
              ) : (
                <div className="table-state">
                  <div style={{ display: "grid", gap: 8, justifyItems: "center" }}>
                    <strong>{t("ยังไม่ได้ตั้งค่า Energy flow")}</strong>
                    <span>{t("ระบุว่าจุดวัดไหนคือ PV, โหลด, Grid และแบตเตอรี่ของไซต์นี้ แผนภาพจึงจะแสดงค่าจริง")}</span>
                    {can(user, "plant", "update") && <Button variant="secondary" size="sm" onClick={() => setEditing(true)}><Settings2 size={16} /> {t("ตั้งค่าตอนนี้")}</Button>}
                  </div>
                </div>
              )}
            </section>
            <section className="card kpi-card" aria-labelledby="kpi-title">
              <div className="card-head"><h2 id="kpi-title">{t("ประสิทธิภาพไซต์")}</h2></div>
              <div className="card-body">
                <div className="kpi-group">
                  <h3>{t("การผลิต")}</h3>
                  <div className="kpi-grid">
                    <Metric label={t("กำลังผลิต PV ตอนนี้")} value={pvValue} unit={pvUnit} note={pvNode ? undefined : t("ยังไม่ได้ผูกจุดวัด PV")} />
                    <Metric label="Capacity factor" value={capacityFactor == null ? "—" : capacityFactor.toFixed(1)} unit={capacityFactor == null ? undefined : "%"} note={t("เทียบกับกำลังติดตั้ง AC")} />
                    <Metric label={t("กำลังติดตั้ง DC")} value={plant?.installedDcKw != null ? plant.installedDcKw.toLocaleString("en-US") : "—"} unit={plant?.installedDcKw != null ? "kWp" : undefined} />
                    <Metric label={t("กำลังติดตั้ง AC")} value={plant?.installedAcKw != null ? plant.installedAcKw.toLocaleString("en-US") : "—"} unit={plant?.installedAcKw != null ? "kW" : undefined} />
                  </div>
                </div>
                {essNode && (
                  <div className="kpi-group">
                    <h3>{t("แบตเตอรี่ (ESS)")}</h3>
                    <div className="kpi-grid">
                      <Metric label="SOC" value={essNode.socPercent == null ? "—" : String(Math.round(essNode.socPercent))} unit={essNode.socPercent == null ? undefined : "%"} />
                      <Metric label={t("พลังงานที่เก็บอยู่")} value={formatEnergy(essNode.storedKWh)[0]} unit={formatEnergy(essNode.storedKWh)[1]} note={t("ค่าที่อุปกรณ์รายงาน")} />
                    </div>
                  </div>
                )}
                <div className="kpi-group">
                  <h3>{t("อุปกรณ์")}</h3>
                  <div className="kpi-grid">
                    <Metric label={t("รายงานข้อมูล")} value={status ? `${status.reportingDeviceCount}` : "—"} unit={status ? `/ ${status.activeDeviceCount}` : undefined} />
                    <Metric label={t("Alarm ที่ยังเปิดอยู่")} value={canAlarms ? String(openAlarms.length) : "—"} />
                  </div>
                </div>
                <p className="kpi-footnote">{t("Power factor, พลังงานสะสม ESS และรายได้ จะแสดงเมื่อมีแหล่งข้อมูลจาก backend (ยังไม่ประมาณค่าเอง)")}</p>
              </div>
            </section>
          </div>

          <SiteTrends siteId={siteId} />

          <SiteDataHistory siteId={siteId} />

          {canAlarms && (
            <section className="card" aria-labelledby="ra-title">
              <div className="card-head"><h2 id="ra-title">{t("Alarm ล่าสุด")}</h2><Link className="text-link" href={`/sites/${siteId}/alarms`}>{t("ดูทั้งหมด")}</Link></div>
              <AlarmTable events={alarms.slice(0, 5)} deviceName={deviceName} />
            </section>
          )}
        </>
      )}

      {tab === "devices" && (
        <section className="card">
          <div className="table-wrap">
            <table className="simple-table">
              <thead><tr><th>{t("อุปกรณ์")}</th><th>{t("ประเภท")}</th><th>Model</th><th>{t("สถานะ")}</th><th>{t("ข้อมูลล่าสุด")}</th></tr></thead>
              <tbody>
                {telemetry.devices.length === 0 && <tr><td colSpan={5} className="table-state">{telemetry.loading ? t("กำลังโหลดข้อมูล") : t("ไซต์นี้ยังไม่มีอุปกรณ์")}</td></tr>}
                {telemetry.devices.map((device) => {
                  const reading = telemetry.latestByDevice[device.id];
                  const fresh = reading && now - Date.parse(reading.observedAt) <= staleAfterMs;
                  return (
                    <tr key={device.id}>
                      <td><strong>{device.name}</strong><span className="sub">{device.externalId}</span></td>
                      <td>{device.deviceType}</td>
                      <td>{device.manufacturer} {device.model}</td>
                      <td>{!device.isActive ? <Badge tone="neutral" icon={PauseCircle}>{t("ปิดใช้งาน")}</Badge> : fresh ? <Badge tone="success" icon={CheckCircle2}>{t("ออนไลน์")}</Badge> : <Badge tone="neutral" icon={WifiOff}>{reading ? t("ข้อมูลค้าง") : t("ไม่มีข้อมูล")}</Badge>}</td>
                      <td className={fresh ? undefined : "stale"}>{reading ? formatDate(reading.observedAt) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "alarms" && canAlarms && (
        <section className="card">
          <div className="card-head"><h2>{t("Alarm ของไซต์นี้")}</h2><Link className="text-link" href="/alarms">{t("จัดการใน Alarms & Event Logbook")}</Link></div>
          <AlarmTable events={alarms} deviceName={deviceName} />
        </section>
      )}

      {editing && plant && (
        <EnergyFlowEditor
          plantId={siteId}
          config={flowConfig}
          devices={telemetry.devices}
          catalogs={telemetry.catalogs}
          onClose={() => setEditing(false)}
          onSaved={(saved) => { setFlowConfig(saved); setEditing(false); }}
        />
      )}
    </div>
  );
}

function AlarmTable({ events, deviceName }: { events: AlarmEvent[]; deviceName: (id: string) => string }) {
  if (events.length === 0) return <div className="table-state">{t("ไม่มี Alarm ของไซต์นี้")}</div>;
  return (
    <div className="table-wrap">
      <table className="simple-table">
        <thead><tr><th>{t("เวลา")}</th><th>{t("อุปกรณ์")}</th><th>Severity</th><th>{t("สถานะ")}</th></tr></thead>
        <tbody>
          {events.map((event) => {
            // Unknown severities must not take the whole page down.
            const severity = SEVERITY[event.severity] ?? { label: event.severity, tone: "neutral" as Tone };
            return (
            <tr key={event.id}>
              <td>{formatDate(event.breachedAt)}</td>
              <td><strong>{deviceName(event.deviceId)}</strong>{event.registerSnapshot && <span className="sub">{event.registerSnapshot.displayValue}</span>}</td>
              <td><Badge tone={severity.tone} icon={AlertTriangle}>{severity.label}</Badge></td>
              <td>{event.clearedAt ? <Badge tone="success" icon={CheckCircle2}>{t("หายแล้ว")}</Badge> : event.acknowledgedAt ? <Badge tone="neutral" icon={CheckCircle2}>{t("รับทราบแล้ว")}</Badge> : <Badge tone="danger" icon={Bell}>{t("ยังเกิดอยู่")}</Badge>}</td>
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
