"use client";

import Link from "next/link";
import { Building2, ChartLine, Cpu, GripVertical, Pencil, RefreshCw, RotateCcw, Save, Settings2, Trash2, Upload, Wifi, WifiOff } from "lucide-react";
import { FormMessage, StatusTag, TextInput } from "../../components/ui/form";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { Responsive, useContainerWidth, type Layout, type ResponsiveLayouts } from "react-grid-layout";
import { api, apiJson, errorMessage, csrfToken, formatDate } from "../../lib/api";
import { usePlantTelemetry } from "../../lib/realtime";
import { fetchRange } from "../../lib/telemetry-history";
import { downsample, toSeries, type Point } from "../../lib/telemetry-math";
import type { DashboardLayout, DashboardLayoutItem, DashboardLayouts, DashboardOverview, DashboardPlantStatus, DashboardWidget, DashboardWidgetConfigs, Plant, PublishedDashboardLayout, TimeseriesWidgetConfig } from "../../lib/types";
import { usePlatformSession } from "../../components/platform-shell";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody } from "../../components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "../../components/ui/select";
import { Button } from "../../components/ui/button";
import { DataTable, TableColumn } from "../../components/ui/data-table";
import { t } from "../../lib/i18n";

type ChartWidgetSlot = "timeseries-line" | "energy-line";
const CHART_WIDGET_ADD_LABELS: Record<ChartWidgetSlot, string> = { "timeseries-line": t("เพิ่มกราฟ"), "energy-line": t("เพิ่มกราฟพลังงาน") };
const CHART_WIDGET_REMOVE_LABELS: Record<ChartWidgetSlot, string> = { "timeseries-line": t("ลบกราฟ"), "energy-line": t("ลบกราฟพลังงาน") };

function dashboardStatusLabel(status: DashboardPlantStatus["communicationStatus"]) {
  return { ONLINE: "Online", DEGRADED: "Partial", OFFLINE: "Offline", NO_DEVICES: "No devices", DISABLED: "Disabled" }[status];
}

export function OverviewPage() {
  const { user, liveState, lastLiveAt } = usePlatformSession();
  const [dashboard, setDashboard] = useState<DashboardOverview | null>(null);
  const [dashboardError, setDashboardError] = useState("");

  const loadDashboard = useCallback(async () => {
    try {
      // No staleAfterSeconds override: the server default (10 min) is the single
      // source of truth, so Overview and Site map can't drift on what DEGRADED means.
      setDashboard(await apiJson<DashboardOverview>("/api/v1/dashboard/overview", { messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์ดูข้อมูล Device"), default: t("ไม่สามารถโหลดภาพรวมระบบได้") } }));
      setDashboardError("");
    } catch (cause) {
      setDashboardError(errorMessage(cause));
    }
  }, []);

  useEffect(() => {
    void loadDashboard();
    const timer = window.setInterval(() => void loadDashboard(), 15000);
    return () => window.clearInterval(timer);
  }, [loadDashboard]);

  return (
    <div className="content overview-content">
      <DashboardCanvas dashboard={dashboard} dashboardError={dashboardError} onRefresh={loadDashboard} />
      <section className="activity-band">
        <div><span className={`signal ${liveState}`} /><div><strong>Realtime connection</strong><p>WebSocket /api/v1/realtime</p></div></div>
        <time>{lastLiveAt ? t("อัปเดตล่าสุด {0}", [formatDate(lastLiveAt)]) : t("รอข้อความแรก")}</time>
      </section>
      <section className="account-section">
        <div className="section-heading"><div><p>{t("บัญชีผู้ใช้")}</p><h2>{user.displayName}</h2></div></div>
        <dl className="account-grid">
          <div><dt>{t("อีเมล")}</dt><dd>{user.email}</dd></div>
          <div><dt>User ID</dt><dd>{user.id}</dd></div>
          <div><dt>Organization ID</dt><dd>{user.organizationId ?? "-"}</dd></div>
        </dl>
      </section>
    </div>
  );
}

function DashboardCanvas({ dashboard, dashboardError, onRefresh }: { dashboard: DashboardOverview | null; dashboardError: string; onRefresh: () => Promise<void> }) {
  const [saved, setSaved] = useState<DashboardLayout | null>(null);
  const [published, setPublished] = useState<PublishedDashboardLayout | null>(null);
  const [layouts, setLayouts] = useState<DashboardLayouts | null>(null);
  const [widgetConfigs, setWidgetConfigs] = useState<DashboardWidgetConfigs>({});
  const [configEditorSlot, setConfigEditorSlot] = useState<ChartWidgetSlot | null>(null);
  const [editing, setEditing] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const { width, containerRef } = useContainerWidth({ initialWidth: 1100 });

  const loadLayouts = useCallback(async () => {
    const messages = { 403: t("บัญชีนี้ไม่มีสิทธิ์ดู Dashboard"), default: t("ไม่สามารถโหลด Dashboard layout ได้") };
    const [draft, live] = await Promise.all([
      apiJson<DashboardLayout>("/api/v1/dashboard/layout", { messages }),
      apiJson<PublishedDashboardLayout>("/api/v1/dashboard/layout/published", { messages }),
    ]);
    setSaved(draft);
    setPublished(live);
    setLayouts(normalizeDashboardLayouts(live.layouts));
    setWidgetConfigs(live.widgetConfigs ?? {});
    return { draft, live };
  }, []);

  useEffect(() => {
    void loadLayouts().catch((cause: unknown) => setMessage(cause instanceof Error ? cause.message : t("ไม่สามารถโหลด Dashboard layout ได้")));
  }, [loadLayouts]);

  async function saveLayout() {
    if (!saved || !layouts) return;
    setPending(true);
    setMessage("");
    try {
      const response = await api("/api/v1/dashboard/layout", {
        method: "PUT",
        headers: { "X-CSRF-Token": csrfToken() },
        body: JSON.stringify({ version: saved.version, layouts: normalizeDashboardLayouts(layouts), widgetConfigs }),
      });
      if (response.status === 409) {
        await loadLayouts();
        throw new Error(t("Layout ถูกแก้ไขจาก session อื่น ระบบโหลดข้อมูลล่าสุดให้แล้ว"));
      }
      if (!response.ok) throw new Error(response.status === 403 ? t("บัญชีนี้ไม่มีสิทธิ์แก้ไข Dashboard") : t("ไม่สามารถบันทึก Dashboard layout ได้"));
      const next = (await response.json()) as DashboardLayout;
      setSaved(next);
      if (published) {
        setLayouts(normalizeDashboardLayouts(published.layouts));
        setWidgetConfigs(published.widgetConfigs ?? {});
      }
      setEditing(false);
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : t("ไม่สามารถบันทึก Dashboard layout ได้"));
    } finally {
      setPending(false);
    }
  }

  async function publishLayout() {
    if (!saved || !published) return;
    setPending(true);
    setMessage("");
    try {
      const response = await api("/api/v1/dashboard/layout/publish", {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken() },
        body: JSON.stringify({ version: saved.version, publishedVersion: published.version }),
      });
      if (response.status === 409) {
        await loadLayouts();
        throw new Error(t("Dashboard ถูกแก้ไขจาก session อื่น ระบบโหลดข้อมูลล่าสุดให้แล้ว"));
      }
      if (!response.ok) throw new Error(response.status === 403 ? t("บัญชีนี้ไม่มีสิทธิ์เผยแพร่ Dashboard") : t("ไม่สามารถเผยแพร่ Dashboard ได้"));
      const next = (await response.json()) as PublishedDashboardLayout;
      setPublished(next);
      setLayouts(normalizeDashboardLayouts(next.layouts));
      setWidgetConfigs(next.widgetConfigs ?? {});
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : t("ไม่สามารถเผยแพร่ Dashboard ได้"));
    } finally {
      setPending(false);
    }
  }

  function beginEditing() {
    if (!saved) return;
    setLayouts(normalizeDashboardLayouts(saved.layouts));
    setWidgetConfigs(saved.widgetConfigs ?? {});
    setEditing(true);
    setMessage("");
  }

  function cancelEditing() {
    if (published) setLayouts(normalizeDashboardLayouts(published.layouts));
    if (published) setWidgetConfigs(published.widgetConfigs ?? {});
    setEditing(false);
    setMessage("");
  }

  const attentionDevices = (dashboard?.staleDeviceCount ?? 0) + (dashboard?.offlineDeviceCount ?? 0);
  const hasUnpublishedChanges = Boolean(saved && published && saved.version > published.sourceVersion);
  const chartWidgetEnabled = (slot: ChartWidgetSlot) => Boolean(layouts?.lg.some((item) => item.i === slot));
  const kpis: Record<string, { label: string; value: string; tone: "good" | "bad" | "warn" | "neutral"; icon: React.ReactNode }> = {
    "plant-count": { label: t("โรงไฟฟ้า"), value: dashboard ? dashboard.plantCount.toLocaleString() : "-", tone: "neutral", icon: <Building2 size={20} /> },
    "active-device-count": { label: "Active devices", value: dashboard ? dashboard.activeDeviceCount.toLocaleString() : "-", tone: "neutral", icon: <Cpu size={20} /> },
    "reporting-device-count": { label: "Reporting", value: dashboard ? dashboard.reportingDeviceCount.toLocaleString() : "-", tone: !dashboard || dashboard.activeDeviceCount === 0 ? "neutral" : dashboard.reportingDeviceCount === dashboard.activeDeviceCount ? "good" : "warn", icon: <Wifi size={20} /> },
    "attention-device-count": { label: t("ต้องตรวจสอบ"), value: dashboard ? attentionDevices.toLocaleString() : "-", tone: !dashboard ? "neutral" : attentionDevices > 0 ? "bad" : "good", icon: <WifiOff size={20} /> },
  };

  function renderWidget(widget: DashboardWidget) {
    if (widget.type === "timeseries.line") {
      const slot = widget.id as ChartWidgetSlot;
      return <TimeseriesWidget config={widgetConfigs[slot]} refreshKey={dashboard?.generatedAt} editing={editing} onConfigure={() => setConfigEditorSlot(slot)} />;
    }
    if (widget.type !== "plant-status") {
      const kpi = kpis[widget.type];
      if (!kpi) return null;
      return <div className={`dashboard-kpi ${kpi.tone}`}><span>{kpi.icon}</span><div><p>{kpi.label}</p><strong>{kpi.value}</strong></div></div>;
    }
    return (
      <div className="dashboard-widget-body">
        {dashboardError && <FormMessage>{dashboardError}</FormMessage>}
        <DataTable
          value={dashboard?.plants ?? []}
          dataKey="plantId"
          aria-label={t("สถานะการรับข้อมูลแต่ละโรงไฟฟ้า")}
          emptyMessage={
            <div className="table-state">
              {!dashboard && !dashboardError ? t("กำลังโหลดข้อมูล") : dashboard && dashboard.plants.length === 0 ? t("ยังไม่มีโรงไฟฟ้าในขอบเขตที่เข้าถึงได้") : ""}
            </div>
          }
        >
          <TableColumn field="name" header={t("โรงไฟฟ้า")} sortable body={(plant: DashboardPlantStatus) => (
            <div className="grid gap-1"><Link href={`/sites/${plant.plantId}`} className="font-semibold text-ink hover:text-brand-press hover:underline">{plant.name}</Link><small className="block text-[11px] text-ink-soft">{plant.code} · {plant.timezone}</small></div>
          )} />
          <TableColumn header="Device" body={(plant: DashboardPlantStatus) => (
            <div className="grid gap-1"><span>{plant.activeDeviceCount.toLocaleString()} active</span><small className="block text-[11px] text-ink-soft">{plant.deviceCount.toLocaleString()} {t("ทั้งหมด")}</small></div>
          )} />
          <TableColumn field="reportingDeviceCount" header="Reporting" sortable body={(plant: DashboardPlantStatus) => (
            <div className="grid gap-1"><span>{plant.reportingDeviceCount.toLocaleString()}</span><small className="block text-[11px] text-ink-soft">{plant.staleDeviceCount} stale · {plant.offlineDeviceCount} offline</small></div>
          )} />
          <TableColumn field="lastObservedAt" header={t("ข้อมูลล่าสุด")} sortable body={(plant: DashboardPlantStatus) => (
            <div className="grid gap-1"><span>{plant.lastObservedAt ? formatDate(plant.lastObservedAt) : "-"}</span><small className="block text-[11px] text-ink-soft">{t("ไม่มีข้อมูลเข้าเกิน")} {Math.round((dashboard?.staleAfterSeconds ?? 0) / 60)} {t("นาที = Offline")}</small></div>
          )} />
          <TableColumn field="communicationStatus" header={t("สถานะ")} sortable body={(plant: DashboardPlantStatus) => (
            <StatusTag tone={plant.communicationStatus.toLowerCase()}>{dashboardStatusLabel(plant.communicationStatus)}</StatusTag>
          )} />
        </DataTable>
      </div>
    );
  }

  return (
    <section className={editing ? "dashboard-canvas editing" : "dashboard-canvas"}>
      <div className="section-heading dashboard-toolbar">
        <div><p>Portfolio dashboard</p><h2>Portfolio Monitoring</h2></div>
        <div className="heading-actions">
          {published && <span className={hasUnpublishedChanges ? "dashboard-version draft" : "dashboard-version"}>{hasUnpublishedChanges ? `Draft v${saved?.version}` : `Published v${published.version}`}</span>}
          <Button variant="icon" onClick={() => { void onRefresh(); if (!editing) void loadLayouts(); }} disabled={pending} title={t("รีเฟรช")} aria-label={t("รีเฟรชภาพรวม")}><RefreshCw size={18} /></Button>
          {editing ? <>
            {(["timeseries-line", "energy-line"] as const).map((slot) => chartWidgetEnabled(slot) ? (
              <Button key={slot} variant="secondary" compact onClick={() => {
                setLayouts((current) => current ? {
                  lg: current.lg.filter((item) => item.i !== slot),
                  md: current.md.filter((item) => item.i !== slot),
                  sm: current.sm.filter((item) => item.i !== slot),
                } : current);
                setWidgetConfigs((current) => { const next = { ...current }; delete next[slot]; return next; });
              }} disabled={pending}><Trash2 size={17} /> {CHART_WIDGET_REMOVE_LABELS[slot]}</Button>
            ) : (
              <Button key={slot} variant="secondary" compact onClick={() => setConfigEditorSlot(slot)} disabled={pending}><ChartLine size={17} /> {CHART_WIDGET_ADD_LABELS[slot]}</Button>
            ))}
            <Button variant="secondary" compact onClick={cancelEditing} disabled={pending}><RotateCcw size={17} /> {t("ยกเลิก")}</Button>
            <Button compact onClick={() => void saveLayout()} disabled={pending}><Save size={17} /> {pending ? t("กำลังบันทึก") : t("บันทึก")}</Button>
          </> : <>
            {saved?.canPublish && hasUnpublishedChanges && <Button compact onClick={() => void publishLayout()} disabled={pending}><Upload size={17} /> {pending ? t("กำลังเผยแพร่") : t("เผยแพร่")}</Button>}
            {saved?.canEdit && <Button variant="secondary" compact onClick={beginEditing} disabled={pending}><Pencil size={17} /> {t("ปรับ Layout")}</Button>}
          </>}
        </div>
      </div>
      {message && <FormMessage>{message}</FormMessage>}
      <div ref={containerRef} className="dashboard-grid-container">
        {saved && published && layouts ? (
          <Responsive<"lg" | "md" | "sm">
            width={width}
            layouts={layouts as ResponsiveLayouts<"lg" | "md" | "sm">}
            breakpoints={{ lg: 1100, md: 700, sm: 0 }}
            cols={{ lg: 12, md: 8, sm: 4 }}
            rowHeight={45}
            margin={[14, 14]}
            containerPadding={[0, 0]}
            dragConfig={{ enabled: editing, bounded: true, handle: ".widget-handle" }}
            resizeConfig={{ enabled: editing, handles: ["se"] }}
            onLayoutChange={(_layout: Layout, next: ResponsiveLayouts<"lg" | "md" | "sm">) => {
              if (editing) setLayouts(normalizeDashboardLayouts(next));
            }}
          >
            {(editing ? saved.widgets : published.widgets).filter((widget) => layouts.lg.some((item) => item.i === widget.id)).map((widget) => (
              <article key={widget.id} className={`dashboard-widget ${widget.type === "plant-status" ? "plant-status-widget" : widget.type === "timeseries.line" ? "timeseries-line-widget" : "kpi-widget"}`}>
                <header className="widget-handle"><GripVertical size={16} /><span>{widget.title}</span></header>
                {renderWidget(widget)}
              </article>
            ))}
          </Responsive>
        ) : !message ? <div className="table-state">{t("กำลังโหลด Dashboard")}</div> : null}
      </div>
      {configEditorSlot && <TimeseriesConfigEditor
        initial={widgetConfigs[configEditorSlot]}
        slot={configEditorSlot}
        onClose={() => setConfigEditorSlot(null)}
        onSave={(config) => {
          const slot = configEditorSlot;
          if (!chartWidgetEnabled(slot)) {
            setLayouts((current) => current ? addTimeseriesLayout(current, slot) : current);
          }
          setWidgetConfigs((current) => ({ ...current, [slot]: config }));
          setConfigEditorSlot(null);
        }}
      />}
    </section>
  );
}

function addTimeseriesLayout(layouts: DashboardLayouts, slot: ChartWidgetSlot): DashboardLayouts {
  const sizes = { lg: { w: 12, h: 5 }, md: { w: 8, h: 5 }, sm: { w: 4, h: 6 } } as const;
  const append = (breakpoint: keyof DashboardLayouts) => {
    const items = layouts[breakpoint];
    const y = items.reduce((bottom, item) => Math.max(bottom, item.y + item.h), 0);
    return [...items, { i: slot, x: 0, y, ...sizes[breakpoint] }];
  };
  return { lg: append("lg"), md: append("md"), sm: append("sm") };
}

function TimeseriesWidget({ config, refreshKey, editing, onConfigure }: { config?: TimeseriesWidgetConfig; refreshKey?: string; editing: boolean; onConfigure: () => void }) {
  const [values, setValues] = useState<Point[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!config) {
      setValues([]);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      const to = new Date();
      const from = new Date(to.getTime() - config.dataBinding.timeRangeHours * 60 * 60 * 1000);
      try {
        // fetchRange follows the history cursor: one 500-row page is only ~8h of
        // 1-minute telemetry, so a single request silently charted part of a 24h/7d window.
        const page = await fetchRange(config.dataBinding.plantId, config.dataBinding.deviceId, from, to, controller.signal);
        if (controller.signal.aborted) return;
        setValues(toSeries(page.readings)[config.dataBinding.pointKey] ?? []);
        setTruncated(page.truncated);
        setError("");
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t("ไม่สามารถโหลดข้อมูลกราฟได้"));
      }
    })();
    return () => controller.abort();
  }, [config, refreshKey]);

  if (!config) return <div className="timeseries-empty"><ChartLine size={24} /><span>{t("ยังไม่ได้ตั้งค่ากราฟ")}</span>{editing && <Button variant="secondary" compact onClick={onConfigure}><Settings2 size={16} /> {t("ตั้งค่า")}</Button>}</div>;
  const numbers = values.map((point) => point.v);
  const minimum = numbers.length ? Math.min(...numbers) : 0;
  const maximum = numbers.length ? Math.max(...numbers) : 0;
  const range = maximum - minimum || 1;
  const plotted = downsample(values);
  const polyline = plotted.map((point, index) => `${plotted.length === 1 ? 50 : index * 100 / (plotted.length - 1)},${36 - (point.v - minimum) * 32 / range}`).join(" ");
  const format = (value: number) => `${value.toFixed(config.display.decimals)}${config.display.unit ? ` ${config.display.unit}` : ""}`;

  return <div className="dashboard-widget-body timeseries-widget-body">
    <div className="timeseries-meta">
      <div><strong>{config.dataBinding.pointKey}</strong><small>{config.dataBinding.timeRangeHours}h · {values.length} points{truncated ? t(" · ข้อมูลไม่ครบช่วง") : ""}</small></div>
      {editing && <Button variant="icon" onClick={onConfigure} title={t("ตั้งค่ากราฟ")} aria-label={t("ตั้งค่ากราฟ")}><Settings2 size={17} /></Button>}
    </div>
    {error ? <FormMessage>{error}</FormMessage> : values.length ? <>
      <svg className="timeseries-chart" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={t("กราฟ {0}", [config.dataBinding.pointKey])}>
        <line x1="0" y1="36" x2="100" y2="36" />
        <polyline points={polyline} />
      </svg>
      <div className="timeseries-stats"><span>Min <strong>{format(minimum)}</strong></span><span>Max <strong>{format(maximum)}</strong></span><span>Latest <strong>{format(values[values.length - 1].v)}</strong></span></div>
    </> : <div className="table-state">{t("ไม่มีค่า")} {config.dataBinding.pointKey} {t("ในช่วงเวลานี้")}</div>}
  </div>;
}

function TimeseriesConfigEditor({ initial, slot, onClose, onSave }: { initial?: TimeseriesWidgetConfig; slot: ChartWidgetSlot; onClose: () => void; onSave: (config: TimeseriesWidgetConfig) => void }) {
  const [plants, setPlants] = useState<Plant[]>([]);
  const [plantId, setPlantId] = useState(initial?.dataBinding.plantId ?? "");
  const { devices, latestByDevice, error: telemetryError } = usePlantTelemetry(plantId || undefined);
  const [deviceId, setDeviceId] = useState(initial?.dataBinding.deviceId ?? "");
  const [pointKey, setPointKey] = useState(initial?.dataBinding.pointKey ?? "");
  const [timeRangeHours, setTimeRangeHours] = useState<1 | 6 | 24 | 168>(initial?.dataBinding.timeRangeHours ?? 24);
  const [unit, setUnit] = useState(initial?.display.unit ?? "");
  const [decimals, setDecimals] = useState(initial?.display.decimals ?? 1);
  const [error, setError] = useState("");

  useEffect(() => {
    void apiJson<Plant[]>("/api/v1/plants", { messages: { default: t("ไม่สามารถโหลด Plant ได้") } }).then(setPlants).catch((cause: unknown) => setError(errorMessage(cause)));
  }, []);

  const pointOptions = Object.keys(latestByDevice[deviceId]?.dataItemMap ?? {}).sort();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!plantId || !deviceId || !pointKey.trim() || decimals < 0 || decimals > 6) {
      setError(t("กรุณาระบุ Plant, Device, point key และ decimals ให้ครบ"));
      return;
    }
    onSave({ version: 1, dataBinding: { plantId, deviceId, pointKey: pointKey.trim(), timeRangeHours }, display: { unit: unit.trim(), decimals } });
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <div><DialogDescription>{slot === "energy-line" ? "Energy widget" : "Timeseries widget"}</DialogDescription><DialogTitle>{slot === "energy-line" ? t("ตั้งค่ากราฟพลังงาน") : t("ตั้งค่ากราฟ")}</DialogTitle></div>
        </DialogHeader>
        <DialogBody>
          <form className="grid grid-cols-2 gap-4" onSubmit={submit}>
            <label className="grid gap-1.5 text-xs font-semibold text-ink">Plant
              <Select value={plantId} onValueChange={(value) => { setPlantId(value); setDeviceId(""); setPointKey(""); }}>
                <SelectTrigger><SelectValue placeholder={t("เลือก Plant")} /></SelectTrigger>
                <SelectContent>{plants.map((plant) => <SelectItem key={plant.id} value={plant.id}>{plant.name} ({plant.code})</SelectItem>)}</SelectContent>
              </Select>
            </label>
            <label className="grid gap-1.5 text-xs font-semibold text-ink">Device
              <Select value={deviceId} onValueChange={(value) => { setDeviceId(value); setPointKey(""); }} disabled={!plantId}>
                <SelectTrigger><SelectValue placeholder={t("เลือก Device")} /></SelectTrigger>
                <SelectContent>{devices.map((device) => <SelectItem key={device.id} value={device.id}>{device.name} ({device.externalId})</SelectItem>)}</SelectContent>
              </Select>
            </label>
            <label className="col-span-2 grid gap-1.5 text-xs font-semibold text-ink">Point key
              <TextInput className="h-10 rounded-[var(--radius-sm)] border border-line px-3 text-sm" list="timeseries-point-keys" value={pointKey} onChange={(event) => setPointKey(event.target.value)} maxLength={200} required />
              <datalist id="timeseries-point-keys">{pointOptions.map((key) => <option key={key} value={key} />)}</datalist>
            </label>
            <label className="grid gap-1.5 text-xs font-semibold text-ink">{t("ช่วงเวลา")}
              <Select value={String(timeRangeHours)} onValueChange={(value) => setTimeRangeHours(Number(value) as 1 | 6 | 24 | 168)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">{t("1 ชั่วโมง")}</SelectItem>
                  <SelectItem value="6">{t("6 ชั่วโมง")}</SelectItem>
                  <SelectItem value="24">{t("24 ชั่วโมง")}</SelectItem>
                  <SelectItem value="168">{t("7 วัน")}</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="grid gap-1.5 text-xs font-semibold text-ink">Unit<TextInput className="h-10 rounded-[var(--radius-sm)] border border-line px-3 text-sm" value={unit} onChange={(event) => setUnit(event.target.value)} maxLength={20} placeholder="kW" /></label>
            <label className="grid gap-1.5 text-xs font-semibold text-ink">Decimals<TextInput className="h-10 rounded-[var(--radius-sm)] border border-line px-3 text-sm" type="number" min="0" max="6" value={String(decimals)} onChange={(event) => setDecimals(Number(event.target.value))} required /></label>
            {(error || telemetryError) && <FormMessage className="col-span-2">{error || telemetryError}</FormMessage>}
            <div className="editor-actions col-span-2"><Button type="button" variant="secondary" onClick={onClose}>{t("ยกเลิก")}</Button><Button><Save size={17} /> {t("บันทึกการตั้งค่า")}</Button></div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function normalizeDashboardLayouts(layouts: ResponsiveLayouts<"lg" | "md" | "sm"> | DashboardLayouts): DashboardLayouts {
  const normalize = (items: readonly DashboardLayoutItem[] | undefined) => (items ?? []).map(({ i, x, y, w, h }) => ({ i, x, y, w, h }));
  return { lg: normalize(layouts.lg), md: normalize(layouts.md), sm: normalize(layouts.sm) };
}
