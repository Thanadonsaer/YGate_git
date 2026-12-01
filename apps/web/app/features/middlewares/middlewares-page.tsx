"use client";

import { ArchiveX, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUpToLine, CheckCircle2, FileUp, Loader2, Pencil, Plus, RefreshCw, RotateCcw, Save, Search, Settings2, Trash2, X } from "lucide-react";
import { Checkbox, FormMessage, StatusTag, TextInput } from "../../components/ui/form";
import { type ReactNode, FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { api, apiJson, errorMessage, csrfToken } from "../../lib/api";
import { inputClass } from "../../components/ui";
import { cn } from "../../lib/cn";
import type { CreatedMiddlewareGateway, ImportMiddlewareConfigResult, MiddlewareConfigSnapshot, MiddlewareConnection, MiddlewareGateway, MiddlewarePatch, Plant } from "../../lib/types";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody } from "../../components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "../../components/ui/select";
import { DataTable, TableColumn } from "../../components/ui/data-table";
import { toast } from "../../components/ui/sonner";
import { Button } from "../../components/ui/button";
import { estimateDownloadRemainingMs, estimateRemainingMs, middlewareProgressLabel } from "../../lib/middleware-progress";
import { usePlatformSession } from "../../components/platform-shell";
import { can } from "../../lib/permissions";
import { t } from "../../lib/i18n";

function ProgressBar({ label }: { label: string }) {
  return (
    <div className="progress-status" role="status" aria-live="polite">
      <div className="progress-status-head"><span>{label}</span><Loader2 size={14} className="animate-spin" /></div>
      <div className="progress-status-track" aria-hidden="true"><span /></div>
    </div>
  );
}

function formatElapsed(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}` : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function formatMiB(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function middlewareItemProgress(item: { status: string; phase?: string; downloadedBytes?: number; totalBytes?: number; startedAt?: string; error?: string; durationMs?: number }): string {
  if (item.status === "running" && item.totalBytes) {
    const percent = Math.min(100, Math.round(((item.downloadedBytes || 0) / item.totalBytes) * 100));
    const eta = estimateDownloadRemainingMs([item]);
    return `${item.phase === "download" ? t("กำลังส่ง") : t("กำลังเตรียม")} ${percent}% · ${formatMiB(item.downloadedBytes || 0)} / ${formatMiB(item.totalBytes)}${eta === null ? "" : t(" · เหลือประมาณ {0}", [formatElapsed(eta)])}`;
  }
  if (item.status === "running") return t("กำลังทำงาน");
  if (item.status === "succeeded") return t("สำเร็จ ({0})", [formatElapsed(item.durationMs || 0)]);
  if (item.status === "failed") return item.error || t("ล้มเหลว");
  return t("รอคิว");
}

type MiddlewareUpdateJob = {
  id: string; action: "stage" | "apply"; status: "running" | "succeeded" | "failed";
  createdAt: string; startedAt?: string; finishedAt?: string; durationMs?: number;
  items: Record<string, { middlewareId: string; status: string; error?: string; startedAt?: string; finishedAt?: string; durationMs?: number; phase?: string; downloadedBytes?: number; totalBytes?: number }>;
};

export function MiddlewaresPage({ defaultOrganizationId }: { defaultOrganizationId?: string }) {
  const { user } = usePlatformSession();
  const canCreateGateway = can(user, "middleware_client", "create");
  const canUpdateGateway = can(user, "middleware_client", "update");
  const canHardDeleteGateway = can(user, "middleware_client", "hard_delete");
  const canUpdatePatch = can(user, "middleware_patch", "update");
  const [gateways, setGateways] = useState<MiddlewareGateway[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<MiddlewareGateway | "create" | null>(null);
  const [createdKey, setCreatedKey] = useState<CreatedMiddlewareGateway | null>(null);
  const [selected, setSelected] = useState<MiddlewareGateway | null>(null);
  const [search, setSearch] = useState("");
  const [batchPatches, setBatchPatches] = useState<MiddlewarePatch[]>([]);
  const [batchPatchId, setBatchPatchId] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectionMode, setSelectionMode] = useState(false);
  const [batchJob, setBatchJob] = useState<MiddlewareUpdateJob | null>(null);


  const loadGateways = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setGateways(await apiJson<MiddlewareGateway[]>("/api/v1/admin/middlewares", { messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์จัดการ Middleware"), default: t("ไม่สามารถโหลดรายการ Middleware ได้") } }));
      const patches = await apiJson<MiddlewarePatch[]>("/api/v1/admin/middleware-patches").catch(() => undefined);
      if (patches) setBatchPatches(patches);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadGateways(); }, [loadGateways]);

  useEffect(() => {
    if (!batchJob || batchJob.status !== "running") return;
    const timer = window.setInterval(async () => {
      const next = await apiJson<MiddlewareUpdateJob>(`/api/v1/admin/middleware-update-jobs/${encodeURIComponent(batchJob.id)}`).catch(() => undefined);
      if (next) setBatchJob(next);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [batchJob]);

  const filteredGateways = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return gateways;
    return gateways.filter((gateway) =>
      gateway.name.toLowerCase().includes(q)
      || gateway.siteName?.toLowerCase().includes(q)
      || gateway.organizationName?.toLowerCase().includes(q)
      || gateway.id.toLowerCase().includes(q),
    );
  }, [gateways, search]);

  async function setGatewayActive(gateway: MiddlewareGateway, isActive: boolean) {
    if (!isActive && !window.confirm(t("ปิดใช้งาน Middleware \"{0}\"? Gateway นี้จะเชื่อมต่อ realtime ไม่ได้ทันที", [gateway.name]))) return;
    try {
      await apiJson(`/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}`, {
        method: "PUT",
        body: {
          name: gateway.name, siteName: gateway.siteName, autoOnboard: gateway.autoOnboard, isActive,
          pollIntervalSeconds: gateway.pollIntervalSeconds, commandTimeoutSeconds: gateway.commandTimeoutSeconds,
          idleHeartbeatSeconds: gateway.idleHeartbeatSeconds, apiPollingEnabled: gateway.apiPollingEnabled,
        },
        messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์เปลี่ยนสถานะ Middleware"), default: t("ไม่สามารถเปลี่ยนสถานะ Middleware ได้") },
      });
    } catch (cause) { setError(errorMessage(cause)); return; }
    toast.success(isActive ? t("เปิดใช้งาน \"{0}\" แล้ว", [gateway.name]) : t("ปิดใช้งาน \"{0}\" แล้ว", [gateway.name])); await loadGateways();
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function stopSelectionMode() {
    setSelectionMode(false);
    setSelectedIds([]);
    setBatchPatchId("");
  }

  async function startBatch(action: "stage" | "apply") {
    if (selectedIds.length === 0) return;
    if (action === "stage" && !batchPatchId) return;
    if (action === "apply" && !window.confirm(t("Apply patch ให้ Middleware {0} เครื่อง? ทุกเครื่องจะ restart service", [selectedIds.length]))) return;
    setError("");
    const response = await api("/api/v1/admin/middleware-update-jobs", {
      method: "POST", headers: { "X-CSRF-Token": csrfToken() },
      body: JSON.stringify({ action, patchId: action === "stage" ? batchPatchId : undefined, middlewareIds: selectedIds }),
    });
    if (!response.ok) { setError(await middlewareLifecycleError(response, t("เริ่มงาน Update ไม่สำเร็จ"))); return; }
    setBatchJob((await response.json()) as MiddlewareUpdateJob);
  }

  async function hardDeleteGateway(gateway: MiddlewareGateway) {
    const expected = "DELETE";
    if (window.prompt(t("คำสั่งนี้จะลบ Middleware Gateway และ ingestion history ของ client นี้ถาวร\nพิมพ์ {0}", [expected])) !== expected) return;
    // Deletes by id from the shared middleware_client row, so the same endpoint
    // the old API Keys page used still applies here — see platform-api's
    // hardDeleteAPIKeyHandler / HardDeleteAPIKey.
    try {
      await apiJson(`/api/v1/admin/api-keys/${encodeURIComponent(gateway.id)}`, {
        method: "DELETE",
        headers: { "X-Hard-Delete-Confirm": expected },
        messages: { 403: t("เฉพาะ System Admin เท่านั้นที่ลบ Middleware ถาวรได้"), default: t("ไม่สามารถลบ Middleware ถาวรได้") },
      });
    } catch (cause) { setError(errorMessage(cause)); return; }
    toast.success(t("ลบ Middleware \"{0}\" ถาวรแล้ว", [gateway.name])); await loadGateways();
  }

  if (selected) {
    return <MiddlewareConfigEditor gateway={selected} onBack={() => setSelected(null)} canManageGateway={canUpdateGateway} canManagePlants={can(user, "middleware_plant", "update")} canCreatePatch={can(user, "middleware_patch", "create")} canUpdatePatch={canUpdatePatch} canDeletePatch={can(user, "middleware_patch", "delete")} />;
  }

  return (
    <div className="content">
      <div className="section-heading">
        <div><p>Site gateways</p><h2>Middleware Gateways</h2></div>
        <div className="heading-actions">
          <Button variant="icon" onClick={() => void loadGateways()} title={t("รีเฟรช")} aria-label={t("รีเฟรช Middleware")}><RefreshCw size={18} /></Button>
          {canCreateGateway && <Button compact onClick={() => setEditor("create")}><Plus size={18} /> {t("เพิ่ม Middleware")}</Button>}
        </div>
      </div>
      {createdKey && (
        <section className="mb-4 grid grid-cols-[minmax(180px,.8fr)_minmax(0,1.4fr)_auto_36px] items-center gap-3 border border-[var(--success-border)] bg-[var(--success-tint)] p-3.5">
          <div className="grid min-w-0 gap-1">
            <strong className="min-w-0 truncate text-ink">{t("API key ใหม่สำหรับ")} {createdKey.name}</strong>
            <small className="min-w-0 truncate text-[11px] text-[var(--success-ink)]">{t("ระบบจะแสดง key เต็มเฉพาะครั้งนี้ ใช้ตั้งค่าที่ site ด้วย -api-key flag หรือ gateway-config")}</small>
          </div>
          <code className="min-w-0 overflow-auto whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--success-border)] bg-surface px-2.5 py-2 font-mono text-xs text-[var(--success-ink)]">{createdKey.apiKey}</code>
          <Button variant="secondary" compact onClick={() => void navigator.clipboard.writeText(createdKey.apiKey)}>{t("คัดลอก")}</Button>
          <Button variant="icon" onClick={() => setCreatedKey(null)} title={t("ปิด")} aria-label={t("ปิดข้อความ API key")}><X size={17} /></Button>
        </section>
      )}
      {error && <FormMessage>{error}</FormMessage>}
      {loading && <ProgressBar label={t("กำลังโหลด Middleware...")} />}
      {loading ? (
        <div className="table-state">{t("กำลังโหลด Middleware")}</div>
      ) : (
        <>
          <label className="relative mb-3 block w-full max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-soft" size={16} />
            <span className="sr-only">{t("ค้นหา Middleware")}</span>
            <TextInput className={`${inputClass} pl-9`} type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("ค้นหา Middleware ด้วยชื่อ, Site หรือ Organization")} />
          </label>
          {canUpdatePatch && !selectionMode && <Button variant="secondary" compact onClick={() => setSelectionMode(true)}>{t("เลือก Middleware สำหรับ Update")}</Button>}
          {selectionMode && <section className="mb-3 flex flex-wrap items-center gap-2 rounded-[var(--radius-md)] border border-line bg-surface p-3">
            <strong className="text-sm">{t("Update หลาย Middleware")}</strong>
            <Select value={batchPatchId} onValueChange={setBatchPatchId} disabled={batchPatches.length === 0 || Boolean(batchJob?.status === "running")}>
              <SelectTrigger className="w-56"><SelectValue placeholder={t("เลือก Patch...")} /></SelectTrigger>
              <SelectContent>{batchPatches.map((p) => <SelectItem key={p.id} value={p.id}>{p.version} ({p.os}/{p.arch})</SelectItem>)}</SelectContent>
            </Select>
            <Button variant="secondary" compact disabled={!batchPatchId || selectedIds.length === 0 || batchJob?.status === "running"} onClick={() => void startBatch("stage")}>Send to middleware ({selectedIds.length})</Button>
            <Button compact disabled={selectedIds.length === 0 || batchJob?.status === "running"} onClick={() => void startBatch("apply")}>{t("Apply ที่เลือก (")}{selectedIds.length})</Button>
            <Button variant="text" compact disabled={batchJob?.status === "running"} onClick={stopSelectionMode}>{t("ยกเลิก")}</Button>
          </section>}
          {batchJob && <section className="mb-3 rounded-[var(--radius-md)] border border-line bg-surface p-3 text-xs">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><strong>Batch {batchJob.action === "stage" ? "Send to middleware" : "Apply"}: {batchJob.status === "running" ? t("กำลังทำงาน") : batchJob.status === "succeeded" ? t("สำเร็จ") : t("เสร็จแล้ว — มีบางเครื่องไม่สำเร็จ")}</strong><span>{batchJob.status === "running" ? (() => { const remaining = batchJob.action === "stage" ? estimateDownloadRemainingMs(Object.values(batchJob.items)) : estimateRemainingMs(Object.values(batchJob.items)); return remaining === null ? t("กำลังประเมินเวลาที่เหลือ...") : t("เหลือประมาณ {0}", [formatElapsed(remaining)]); })() : batchJob.durationMs ? t("ใช้เวลารวม {0}", [formatElapsed(batchJob.durationMs)]) : "-"}</span></div>
            <div className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">{Object.values(batchJob.items).map((item) => <div key={item.middlewareId} className="flex items-center justify-between gap-2 rounded border border-line px-2 py-1"><span className="truncate">{gateways.find((g) => g.id === item.middlewareId)?.name || item.middlewareId}</span><span className={item.status === "failed" ? "text-danger-ink" : item.status === "succeeded" ? "text-success-ink" : "text-ink-soft"}>{middlewareItemProgress(item)}</span></div>)}</div>
          </section>}
          <DataTable key={`${selectionMode}:${selectedIds.join(",")}`} value={filteredGateways} dataKey="id" aria-label="Middleware Gateways" emptyMessage={<div className="table-state">{gateways.length === 0 ? t("ยังไม่มี Middleware Gateway") : t("ไม่พบ Middleware ที่ค้นหา")}</div>}>
            {selectionMode && <TableColumn header={<Checkbox checked={filteredGateways.length > 0 && filteredGateways.every((g) => selectedIds.includes(g.id))} onChange={(checked) => setSelectedIds(checked ? filteredGateways.map((g) => g.id) : [])} />} body={(row: MiddlewareGateway) => <Checkbox checked={selectedIds.includes(row.id)} onChange={() => toggleSelected(row.id)} />} />}
            <TableColumn field="name" header="Gateway" sortable body={(row: MiddlewareGateway) => (
              <div className="grid min-w-0 gap-1"><strong className="truncate text-ink">{row.name}</strong><small className="truncate text-[11px] text-ink-soft">{row.id}</small></div>
            )} />
            <TableColumn field="siteName" header="Site" sortable body={(row: MiddlewareGateway) => (
              <div className="grid min-w-0 gap-1"><span className="truncate">{row.siteName || "-"}</span><small className="truncate text-[11px] text-ink-soft">{row.organizationName}</small></div>
            )} />
            <TableColumn header="Key" body={(row: MiddlewareGateway) => (
              <div className="grid min-w-0 gap-1"><span className="truncate">{row.keyPrefix}...</span><small className="truncate text-[11px] text-ink-soft">{t("ไม่แสดง secret หลังสร้าง")}</small></div>
            )} />
            <TableColumn field="autoOnboard" header="Auto onboard" sortable body={(row: MiddlewareGateway) => <StatusTag tone={row.autoOnboard ? "active" : "revoked"}>{row.autoOnboard ? t("เปิด") : t("ปิด")}</StatusTag>} />
            <TableColumn field="isOnline" header={t("เชื่อมต่อ")} sortable body={(row: MiddlewareGateway) => <StatusTag tone={row.isOnline ? "online" : "offline"}>{row.isOnline ? "Online" : "Offline"}</StatusTag>} />
            <TableColumn field="configVersion" header="Config version" sortable body={(row: MiddlewareGateway) => (
              <div className="grid min-w-0 gap-1"><span>v{row.configAppliedVersion} / v{row.configVersion}</span><small className={`text-[11px] ${row.configAppliedVersion < row.configVersion ? "font-semibold text-warning-ink" : "text-ink-soft"}`}>{row.configAppliedVersion < row.configVersion ? t("รอ push ไป gateway") : t("อัปเดตล่าสุดแล้ว")}</small></div>
            )} />
            <TableColumn field="isActive" header={t("สถานะ")} sortable body={(row: MiddlewareGateway) => <StatusTag tone={row.isActive ? "active" : "revoked"}>{row.isActive ? t("ใช้งาน") : t("ปิดใช้งาน")}</StatusTag>} />
            <TableColumn header={t("คำสั่ง")} body={(row: MiddlewareGateway) => (
              <div className="row-actions">
                <Button variant="icon" onClick={() => setSelected(row)} title={t("ตั้งค่า Config")} aria-label={t("ตั้งค่า Config ของ {0}", [row.name])}><Settings2 size={17} /></Button>
                {canUpdateGateway && <Button variant="icon" onClick={() => setEditor(row)} title={t("แก้ไข")} aria-label={t("แก้ไข {0}", [row.name])}><Pencil size={17} /></Button>}
                {canUpdateGateway && <Button variant="icon" onClick={() => void setGatewayActive(row, !row.isActive)} title={row.isActive ? t("ปิดใช้งาน") : t("เปิดใช้งาน")} aria-label={row.isActive ? t("ปิดใช้งาน {0}", [row.name]) : t("เปิดใช้งาน {0}", [row.name])}>
                  {row.isActive ? <ArchiveX size={17} /> : <CheckCircle2 size={17} />}
                </Button>}
                {canHardDeleteGateway && <Button variant="icon" danger onClick={() => void hardDeleteGateway(row)} title={t("ลบถาวร (System Admin)")} aria-label={t("ลบ {0} ถาวร", [row.name])}><Trash2 size={17} /></Button>}
              </div>
            )} />
          </DataTable>
        </>
      )}
      {editor && (
        <MiddlewareEditor
          gateway={editor === "create" ? undefined : editor}
          defaultOrganizationId={defaultOrganizationId}
          onClose={() => setEditor(null)}
          onSaved={(created) => { setEditor(null); if (created) setCreatedKey(created); void loadGateways(); }}
        />
      )}
    </div>
  );
}

function MiddlewareEditor({ gateway, defaultOrganizationId, onClose, onSaved }: { gateway?: MiddlewareGateway; defaultOrganizationId?: string; onClose: () => void; onSaved: (created?: CreatedMiddlewareGateway) => void }) {
  const [organizationId, setOrganizationId] = useState(gateway?.organizationId ?? defaultOrganizationId ?? "");
  const [name, setName] = useState(gateway?.name ?? "");
  const [siteName, setSiteName] = useState(gateway?.siteName ?? "");
  const [autoOnboard, setAutoOnboard] = useState(gateway?.autoOnboard ?? true);
  const [pollIntervalMinutes, setPollIntervalMinutes] = useState(gateway ? Math.max(1, Math.round(gateway.pollIntervalSeconds / 60)).toString() : "1");
  const [commandTimeoutSeconds, setCommandTimeoutSeconds] = useState((gateway?.commandTimeoutSeconds ?? 60).toString());
  const [idleHeartbeatMinutes, setIdleHeartbeatMinutes] = useState(gateway ? Math.max(1, Math.round(gateway.idleHeartbeatSeconds / 60)).toString() : "30");
  const [apiPollingEnabled, setApiPollingEnabled] = useState(gateway?.apiPollingEnabled ?? false);
  const [isActive, setIsActive] = useState(gateway?.isActive ?? true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const pollIntervalSeconds = Number(pollIntervalMinutes) * 60;
      const idleHeartbeatSeconds = Number(idleHeartbeatMinutes) * 60;
      const saved = await apiJson<CreatedMiddlewareGateway>(gateway ? `/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}` : "/api/v1/admin/middlewares", {
        method: gateway ? "PUT" : "POST",
        body: gateway
          ? { name, siteName, autoOnboard, isActive, pollIntervalSeconds, commandTimeoutSeconds: Number(commandTimeoutSeconds), idleHeartbeatSeconds, apiPollingEnabled }
          : { organizationId, name, siteName, autoOnboard, pollIntervalSeconds, commandTimeoutSeconds: Number(commandTimeoutSeconds), idleHeartbeatSeconds, apiPollingEnabled },
        messages: { 409: t("ชื่อ Middleware นี้มีอยู่แล้ว"), 403: t("บัญชีนี้ไม่มีสิทธิ์จัดการ Middleware"), default: t("ไม่สามารถบันทึก Middleware ได้") },
      });
      onSaved(gateway ? undefined : saved);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div><DialogDescription>Middleware gateway</DialogDescription><DialogTitle>{gateway ? t("แก้ไข Middleware") : t("เพิ่ม Middleware")}</DialogTitle></div>
        </DialogHeader>
        <DialogBody>
          <form className="plant-editor-form" onSubmit={submit}>
            <label className="full-field">{t("ชื่อ Gateway")}<TextInput autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={200} required /></label>
            <label className="full-field">{t("ชื่อ Site")}<TextInput value={siteName} onChange={(event) => setSiteName(event.target.value)} maxLength={200} placeholder={t("เช่น VT1 - Vientiane Solar")} /></label>
            {!gateway && <label className="full-field">Organization ID<TextInput value={organizationId} onChange={(event) => setOrganizationId(event.target.value)} required /></label>}
            <label>{t("ส่งข้อมูลทุก (นาที)")}<TextInput type="number" min="1" max="60" value={pollIntervalMinutes} onChange={(event) => setPollIntervalMinutes(event.target.value)} /></label>
            <label>{t("Command timeout (วินาที)")}<TextInput type="number" min="5" max="300" value={commandTimeoutSeconds} onChange={(event) => setCommandTimeoutSeconds(event.target.value)} required /></label>
            <label>{t("บันทึกซ้ำเมื่อค่านิ่ง ทุก (นาที)")}
              <TextInput type="number" min="1" max="1440" value={idleHeartbeatMinutes} onChange={(event) => setIdleHeartbeatMinutes(event.target.value)} />
              <small className="muted-text">{t("ถ้าค่า register ไม่เปลี่ยน Gateway จะหยุดบันทึก แล้วส่งซ้ำ 1 ครั้งทุกช่วงนี้ เพื่อให้ยังรู้ว่า Device ออนไลน์อยู่")}</small>
            </label>
            <label className="toggle-field full-field"><Checkbox checked={apiPollingEnabled} onChange={setApiPollingEnabled} /> {t("เปิดใช้งาน Telemetry Pull (platform ดึงข้อมูลผ่าน WebSocket)")}</label>
            <label className="toggle-field full-field"><Checkbox checked={autoOnboard} onChange={setAutoOnboard} /> Auto onboard Plant/Device</label>
            {gateway && <label className="toggle-field full-field"><Checkbox checked={isActive} onChange={setIsActive} /> {t("เปิดใช้งาน Middleware")}</label>}
            {error && <FormMessage className="full-field">{error}</FormMessage>}
            <div className="editor-actions full-field"><Button type="button" variant="secondary" onClick={onClose} disabled={pending}>{t("ยกเลิก")}</Button><Button disabled={pending}><Save size={17} /> {pending ? t("กำลังบันทึก") : t("บันทึก Middleware")}</Button></div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

// The lifecycle endpoints (stage/apply/rollback/restart) return the real
// reason as the response body (see writeMiddlewareError in platform-api) --
// prefer that over a guess, since "offline" is only one of several distinct
// failure modes (missing server config, unsupported old middleware build,
// no staged patch, etc) that a generic message would otherwise conflate.
async function middlewareLifecycleError(response: Response, fallbackHint: string): Promise<string> {
  const body = (await response.text()).trim();
  try {
    const diagnostic = JSON.parse(body) as { code?: string; phase?: string; detail?: string; message?: string };
    if (diagnostic.code) return `[${diagnostic.code}${diagnostic.phase ? `/${diagnostic.phase}` : ""}] ${diagnostic.detail || diagnostic.message || fallbackHint}`;
  } catch {}
  if (response.status === 503) return t("Middleware ออฟไลน์อยู่");
  if (response.status === 504) return t("Middleware เชื่อมต่ออยู่ (online) แต่ไม่ตอบสนองคำสั่งนี้ — อาจเป็น Middleware เวอร์ชันเก่าที่ยังไม่รองรับ remote update");
  return body || t("ดำเนินการไม่สำเร็จ ({0})", [fallbackHint]);
}

/** Shared card shell for the single-page gateway dashboard. */
function Card({ title, subtitle, className, children }: { title: string; subtitle?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cn("rounded-[var(--radius-md)] border border-line bg-surface p-4", className)}>
      <header className="mb-3">
        <h3 className="text-sm font-semibold text-ink">{title}</h3>
        {subtitle && <p className="mt-1 text-xs text-ink-soft">{subtitle}</p>}
      </header>
      {children}
    </section>
  );
}

function PlantsCard({ assignedPlants, unassignedPlants, addPlantId, setAddPlantId, pending, loading, onAssign, onUnassign, canManage }: {
  assignedPlants: Plant[];
  unassignedPlants: Plant[];
  addPlantId: string;
  setAddPlantId: (value: string) => void;
  pending: boolean;
  loading: boolean;
  onAssign: () => void;
  onUnassign: (plant: Plant) => void;
  canManage: boolean;
}) {
  return (
    <Card
      title={`Plants (${assignedPlants.length})`}
      subtitle={t("เลือก Device ที่ต้อง poll ผ่านหน้า Plants → Devices ของแต่ละ Plant — config ที่ส่งไป Middleware คำนวณอัตโนมัติจาก Device ที่ตั้งค่า IP/Port ไว้แล้ว")}
    >
      <ul className="m-0 mb-3 flex list-none flex-col gap-1.5 p-0">
        {assignedPlants.map((plant) => (
          <li key={plant.id} className="flex items-center justify-between gap-2 rounded-[var(--radius-sm)] border border-line bg-canvas/40 px-3 py-2 text-sm">
            <div className="min-w-0"><strong className="block truncate text-ink">{plant.name}</strong><small className="block truncate text-[11px] text-ink-soft">{plant.code} · {plant.timezone}</small></div>
            {canManage && <Button variant="icon" danger disabled={pending} onClick={() => onUnassign(plant)} title={t("เอาออก")} aria-label={t("เอา {0} ออก", [plant.name])}><Trash2 size={16} /></Button>}
          </li>
        ))}
        {!loading && assignedPlants.length === 0 && <li className="table-state">{t("ยังไม่ได้มอบหมาย Plant ให้ Middleware นี้")}</li>}
      </ul>
      {canManage && <div className="row-actions" style={{ justifyContent: "flex-start" }}>
        <Select value={addPlantId} onValueChange={setAddPlantId} disabled={unassignedPlants.length === 0}>
          <SelectTrigger className="w-56"><SelectValue placeholder={t("เลือก Plant ที่จะมอบหมาย...")} /></SelectTrigger>
          <SelectContent>{unassignedPlants.map((p) => <SelectItem key={p.id} value={p.id}>{p.code} - {p.name}</SelectItem>)}</SelectContent>
        </Select>
        <Button compact disabled={!addPlantId || pending} onClick={onAssign}><Plus size={16} /> {t("เพิ่ม Plant")}</Button>
      </div>}
    </Card>
  );
}

function ConfigCard({ isOnline, pushing, importing, onPush, onImport, canManage }: { isOnline: boolean; pushing: boolean; importing: boolean; onPush: () => void; onImport: () => void; canManage: boolean }) {
  return (
    <Card title="Push / Pull Config" subtitle={t("\"ส่ง Config\" เขียนทับค่าบน Middleware ด้วยค่าจาก ygate — \"ดึง Config\" อ่านค่าเดิมจาก Middleware เข้ามาไว้ใน ygate (ใช้ตอน onboard Middleware เก่า) — ไม่ส่งอัตโนมัติ ต้องกดเอง")}>
      {canManage ? <div className="flex flex-col gap-2">
        <Button variant="secondary" className="items-center justify-start text-left" disabled={pushing || importing} onClick={onPush}>
          {pushing ? <Loader2 size={17} className="animate-spin shrink-0" /> : <ArrowUpToLine size={17} className="shrink-0" />}
          <span className="flex flex-col items-start">
            <span>{pushing ? t("กำลังส่ง Config...") : t("ส่ง Config ไปที่ Middleware")}</span>
            <span className="text-[11px] font-normal text-ink-soft">{t("เขียนทับค่าเดิมบน Middleware ด้วยค่าจาก ygate")}</span>
          </span>
        </Button>
        <Button variant="secondary" className="items-center justify-start text-left" disabled={!isOnline || importing || pushing} onClick={onImport}>
          {importing ? <Loader2 size={17} className="animate-spin shrink-0" /> : <ArrowDownToLine size={17} className="shrink-0" />}
          <span className="flex flex-col items-start">
            <span>{t("ดึง Config จาก Middleware")}</span>
            <span className="text-[11px] font-normal text-ink-soft">{!isOnline ? t("Middleware ต้อง Online ก่อนจึงจะดึงได้") : importing ? t("กำลังดึง Config...") : t("อ่านค่าเดิมจาก Middleware เข้ามาไว้ใน ygate")}</span>
          </span>
        </Button>
      </div> : <p className="text-sm text-ink-soft">{t("คุณมีสิทธิ์ดู Config อย่างเดียว")}</p>}
    </Card>
  );
}

function SoftwareCard({ softwareVersion, patches, selectedPatchId, setSelectedPatchId, lifecycleBusy, uploading, staging, applying, rollingBack, restarting, onUpload, onStage, onApply, onRollback, onDeletePatch, onRestart, canCreatePatch, canUpdatePatch, canDeletePatch, middlewareId, stageJob }: {
  softwareVersion?: string | null;
  patches: MiddlewarePatch[];
  selectedPatchId: string;
  setSelectedPatchId: (value: string) => void;
  lifecycleBusy: boolean;
  uploading: boolean;
  staging: boolean;
  applying: boolean;
  rollingBack: boolean;
  restarting: boolean;
  onUpload: (file: File) => void;
  onStage: () => void;
  onApply: () => void;
  onRollback: () => void;
  onDeletePatch: () => void;
  onRestart: () => void;
  canCreatePatch: boolean;
  canUpdatePatch: boolean;
  canDeletePatch: boolean;
  middlewareId: string;
  stageJob: MiddlewareUpdateJob | null;
}) {
  const progressLabel = middlewareProgressLabel({ uploading, staging, applying, rollingBack, restarting });
  return (
    <Card title="Software Update" subtitle={t("Version ปัจจุบัน: {0} — upload patch, stage ไปที่เครื่องนี้, แล้วค่อย Apply แยกกัน (ไม่ auto)", [softwareVersion || t("ไม่ทราบ (Middleware ยังไม่เคยส่ง version มา)")])}>
      <div className="flex flex-col gap-3">
        {progressLabel && <ProgressBar label={progressLabel} />}
        {stageJob && <div className="rounded-[var(--radius-sm)] border border-line bg-canvas/40 p-2 text-xs" role="status" aria-live="polite">
          <strong>{stageJob.status === "running" ? t("Maintenance: หยุดอ่าน Modbus ชั่วคราวระหว่างส่ง patch") : stageJob.status === "succeeded" ? t("ส่ง patch สำเร็จ — พร้อม Apply") : t("ส่ง patch ไม่สำเร็จ")}</strong>
          <div>{middlewareItemProgress(stageJob.items[middlewareId] || { status: stageJob.status })}</div>
          {stageJob.items[middlewareId]?.error && <div className="text-red-600">{stageJob.items[middlewareId].error}</div>}
        </div>}
        <div className="row-actions" style={{ justifyContent: "flex-start" }}>
          <Select value={selectedPatchId} onValueChange={setSelectedPatchId} disabled={patches.length === 0}>
            <SelectTrigger className="w-56"><SelectValue placeholder={t("เลือก Patch...")} /></SelectTrigger>
            <SelectContent>{patches.map((p) => <SelectItem key={p.id} value={p.id}>{p.version} ({p.os}/{p.arch})</SelectItem>)}</SelectContent>
          </Select>
          {canCreatePatch && <label
            className={cn(
              "inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-[var(--radius-md)] border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink transition hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
              lifecycleBusy && "pointer-events-none opacity-48",
            )}
          >
            {uploading ? <Loader2 size={16} className="animate-spin" /> : <FileUp size={16} />}
            Upload Patch (.zip)
            <input
              type="file"
              accept=".zip"
              disabled={lifecycleBusy}
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) onUpload(file);
              }}
            />
          </label>}
          {canDeletePatch && <Button variant="text" compact danger disabled={!selectedPatchId || lifecycleBusy} onClick={onDeletePatch}>{t("ลบ Patch")}</Button>}
        </div>

        {canUpdatePatch && <div className="flex flex-wrap items-center gap-2 rounded-[var(--radius-sm)] border border-dashed border-line bg-canvas/40 p-2.5">
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-ink-soft text-[10px] font-semibold text-white">1</span>
          <Button variant="secondary" compact disabled={!selectedPatchId || lifecycleBusy} onClick={onStage}>{staging ? t("กำลังส่งไปยัง Middleware...") : "Send to middleware"}</Button>
          <ArrowRight size={14} className="shrink-0 text-ink-soft" />
          <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-ink-soft text-[10px] font-semibold text-white">2</span>
          <Button compact disabled={lifecycleBusy} onClick={onApply}>{applying ? t("กำลัง Apply...") : "Apply"}</Button>
          <span className="text-[11px] text-ink-soft">{t("ต้องส่ง patch ไปยัง Middleware ก่อน — Apply จะ restart service")}</span>
        </div>}

        {canUpdatePatch && <div className="row-actions" style={{ justifyContent: "flex-start" }}>
          <Button variant="text" compact disabled={lifecycleBusy} onClick={onRollback}>{rollingBack ? t("กำลัง Rollback...") : t("Rollback ไป version ก่อนหน้า")}</Button>
          <Button variant="text" compact disabled={lifecycleBusy} onClick={onRestart}>
            {restarting ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />} {restarting ? t("กำลัง Restart...") : "Restart Service"}
          </Button>
        </div>}
      </div>
    </Card>
  );
}

function ConnectionsCard({ snapshot }: { snapshot: MiddlewareConfigSnapshot | null }) {
  const connections = snapshot?.connections ?? [];
  return (
    <Card
      title={`Connections${snapshot ? ` (v${snapshot.version})` : ""}`}
      subtitle={t("อ่านอย่างเดียว — มาจาก Device ในแต่ละ Plant ที่มอบหมายไว้ในการ์ด Plants ด้านบน")}
    >
      <DataTable
        value={connections}
        dataKey="connectionId"
        aria-label="Connections"
        paginator={connections.length > 10}
        rows={10}
        emptyMessage={<div className="table-state">{t("ยังไม่มี Device ที่ตั้งค่า IP/Port ใน Plant ที่มอบหมายไว้")}</div>}
      >
        <TableColumn header="Connection" body={(row: MiddlewareConnection) => (
          <div className="grid min-w-0 gap-1"><strong className="truncate text-ink">{row.connectionName}</strong><small className="truncate text-[11px] text-ink-soft">{row.devDn || "-"}</small></div>
        )} />
        <TableColumn header="Host:Port" body={(row: MiddlewareConnection) => `${row.host}:${row.port}`} />
        <TableColumn header="Device Set" body={(row: MiddlewareConnection) => snapshot?.deviceSets.find((ds) => ds.deviceSetId === row.deviceSetId)?.devModel ?? "-"} />
        <TableColumn field="plantCode" header="Plant" sortable body={(row: MiddlewareConnection) => row.plantCode || "-"} />
        <TableColumn field="enabled" header={t("สถานะ")} sortable body={(row: MiddlewareConnection) => <StatusTag tone={row.enabled ? "active" : "revoked"}>{row.enabled ? t("เปิด") : t("ปิด")}</StatusTag>} />
      </DataTable>
    </Card>
  );
}

function MiddlewareConfigEditor({ gateway, onBack, canManageGateway, canManagePlants, canCreatePatch, canUpdatePatch, canDeletePatch }: { gateway: MiddlewareGateway; onBack: () => void; canManageGateway: boolean; canManagePlants: boolean; canCreatePatch: boolean; canUpdatePatch: boolean; canDeletePatch: boolean }) {
  const [snapshot, setSnapshot] = useState<MiddlewareConfigSnapshot | null>(null);
  const [assignedPlants, setAssignedPlants] = useState<Plant[]>([]);
  const [allPlants, setAllPlants] = useState<Plant[]>([]);
  const [addPlantId, setAddPlantId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [importing, setImporting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [patches, setPatches] = useState<MiddlewarePatch[]>([]);
  const [selectedPatchId, setSelectedPatchId] = useState("");
  const [uploading, setUploading] = useState(false);
  const [staging, setStaging] = useState(false);
  const [stageJob, setStageJob] = useState<MiddlewareUpdateJob | null>(null);
  const [applying, setApplying] = useState(false);
  // Tracks the freshest copy of this gateway's own list-row fields (online
  // state, config version, software version) so the status header above the
  // cards reflects reality after a push/apply instead of the stale snapshot
  // captured at the moment the operator clicked into this page.
  const [liveGateway, setLiveGateway] = useState<MiddlewareGateway>(gateway);
  const [rollingBack, setRollingBack] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const lifecycleBusy = uploading || staging || applying || rollingBack || restarting || stageJob?.status === "running";

  useEffect(() => {
    if (!stageJob || stageJob.status !== "running") return;
    const timer = window.setInterval(async () => {
      const next = await apiJson<MiddlewareUpdateJob>(`/api/v1/admin/middleware-update-jobs/${encodeURIComponent(stageJob.id)}`).catch(() => undefined);
      if (!next) return;
      setStageJob(next);
      if (next.status !== "running") setStaging(false);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [stageJob]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const messages = { default: t("ไม่สามารถโหลดข้อมูล Middleware ได้") };
      const [config, plants, everyPlant, patches, gateways] = await Promise.all([
        apiJson<MiddlewareConfigSnapshot>(`/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}/config`, { messages }),
        apiJson<Plant[]>(`/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}/plants`, { messages }),
        apiJson<Plant[]>("/api/v1/plants", { messages }),
        apiJson<MiddlewarePatch[]>("/api/v1/admin/middleware-patches").catch(() => undefined),
        apiJson<MiddlewareGateway[]>("/api/v1/admin/middlewares").catch(() => undefined),
      ]);
      setSnapshot(config);
      setAssignedPlants(plants);
      setAllPlants(everyPlant);
      if (patches) setPatches(patches);
      const current = gateways?.find((item) => item.id === gateway.id);
      if (current) setLiveGateway(current);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [gateway.id]);

  useEffect(() => { void load(); }, [load]);

  const unassignedPlants = allPlants.filter((p) => !assignedPlants.some((a) => a.id === p.id));

  async function waitForSoftwareVersion(target: string) {
    const deadline = Date.now() + 30000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const gateways = await apiJson<MiddlewareGateway[]>("/api/v1/admin/middlewares").catch(() => undefined);
      if (!gateways) continue;
      const current = gateways.find((item) => item.id === gateway.id);
      if (current) setLiveGateway(current);
      if (current?.softwareVersion === target) return true;
    }
    return false;
  }

  async function assignPlant() {
    if (!addPlantId) return;
    setPending(true);
    setError("");
    try {
      await apiJson(`/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}/plants`, {
        method: "POST",
        body: { plantId: addPlantId },
        messages: { default: t("ไม่สามารถมอบหมาย Plant ได้ (Plant นี้อาจถูกมอบหมายให้ Middleware อื่นแล้ว)") },
      });
      toast.success(t("มอบหมาย Plant ให้ {0} แล้ว", [gateway.name]));
      setAddPlantId("");
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  async function unassignPlant(plant: Plant) {
    if (!window.confirm(t("เอา Plant \"{0}\" ออกจาก Middleware นี้?", [plant.name]))) return;
    setPending(true);
    setError("");
    try {
      await apiJson(`/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}/plants/${encodeURIComponent(plant.id)}`, { method: "DELETE", messages: { default: t("ไม่สามารถเอา Plant ออกได้") } });
      toast.success(t("เอา \"{0}\" ออกจาก {1} แล้ว", [plant.name, gateway.name]));
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  async function importConfig() {
    if (!window.confirm(t("ดึง Config จาก \"{0}\" มาสร้าง/อัปเดต Device Model, Register Metadata และ Device (IP/Port/Unit ID) ของ Plant ที่มีอยู่แล้ว?", [gateway.name]))) return;
    setImporting(true);
    setError("");
    try {
      const result = await apiJson<ImportMiddlewareConfigResult>(`/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}/import-config`, {
        method: "POST",
        messages: { 504: t("Middleware ไม่ตอบสนองภายในเวลาที่กำหนด"), default: t("ไม่สามารถดึง Config จาก Middleware ได้") },
      });
      toast.success(
        t("Import สำเร็จ: {0} Model ใหม่, {1} Model เดิม, {2} Register, {3} Device ใหม่, {4} Device อัปเดต IP/Port", [result.deviceModelsCreated, result.deviceModelsReused, result.registerMetadataUpserted, result.devicesCreated, result.devicesUpdated])
        + `${result.registerMetadataSkipped > 0 ? t(", ข้าม {0} Register ที่ import ไม่ได้", [result.registerMetadataSkipped]) : ""}`
        + `${result.registerMetadataPruned > 0 ? t(", ลบ {0} Register เก่าที่ไม่มีใน Middleware แล้ว", [result.registerMetadataPruned]) : ""}`
        + `${result.devicesSkipped > 0 ? t(", ข้าม {0} Connection (Plant ยังไม่มีในระบบ หรือไม่มี external_id)", [result.devicesSkipped]) : ""}`,
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setImporting(false);
    }
  }

  async function pushConfig() {
    if (!window.confirm(t("ส่ง Config ที่คำนวณจาก Device ปัจจุบันไปที่ \"{0}\"? การตั้งค่าเดิมบน Middleware จะถูกเขียนทับ", [gateway.name]))) return;
    setPushing(true);
    setError("");
    try {
      const result = await apiJson<{ plantCount: number; deviceCount: number; deviceSetCount: number; delivered: boolean }>(`/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}/push-config`, {
        method: "POST",
        messages: { default: t("ไม่สามารถส่ง Config ไปที่ Middleware ได้") },
      });
      if (result.deviceCount === 0) {
        toast.error(
          result.plantCount === 0
            ? t("ไม่มี Plant ที่ assign ให้ Middleware นี้ — ไปที่การ์ด Plants ก่อน")
            : t("Assign Plant แล้วแต่ไม่มี Device พร้อม push — ตรวจว่า Device ตั้ง Modbus host/port ครบ และ Device Model มี Register Metadata ที่กรอก Modbus Function Code/Register แล้ว"),
        );
      } else if (result.delivered) {
        toast.success(t("ส่ง Config ไปที่ {0} แล้ว ({1} device, {2} device set)", [gateway.name, result.deviceCount, result.deviceSetCount]));
      } else {
        toast.error(t("คำนวณ Config ไว้แล้ว ({0} device) แต่ยังไม่ถึง {1} — Middleware ไม่ได้เชื่อมต่ออยู่จริงตอนนี้ กด \"ส่ง Config\" อีกครั้งหลังเชื่อมต่อ", [result.deviceCount, gateway.name]));
      }
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPushing(false);
    }
  }

  async function uploadPatch(file: File) {
    setUploading(true);
    setError("");
    try {
      const form = new FormData();
      form.append("patch", file);
      const response = await api("/api/v1/admin/middleware-patches", {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken() },
        body: form,
      });
      if (response.status === 403) throw new Error(t("เฉพาะ Platform Admin เท่านั้นที่ upload patch ได้"));
      if (response.status === 409) throw new Error(t("มี patch สำหรับ version/os/arch นี้อยู่แล้ว"));
      if (!response.ok) throw new Error(t("Upload patch ไม่สำเร็จ (ตรวจสอบ manifest/signature ในไฟล์)"));
      toast.success(t("Upload patch สำเร็จ"));
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setUploading(false);
    }
  }

  async function deletePatch() {
    const patch = patches.find((item) => item.id === selectedPatchId);
    if (!patch || !window.confirm(t("ลบ Patch {0} ({1}/{2}) หรือไม่?", [patch.version, patch.os, patch.arch]))) return;
    setError("");
    try {
      const response = await api(`/api/v1/admin/middleware-patches/${encodeURIComponent(patch.id)}`, {
        method: "DELETE",
        headers: { "X-CSRF-Token": csrfToken() },
      });
      if (!response.ok) throw new Error(response.status === 403 ? t("เฉพาะ Platform Admin เท่านั้นที่ลบ patch ได้") : await middlewareLifecycleError(response, t("ลบ patch ไม่สำเร็จ")));
      setSelectedPatchId("");
      toast.success(t("ลบ Patch {0} แล้ว", [patch.version]));
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  async function stageUpdate() {
    if (!selectedPatchId) return;
    if (!liveGateway.isOnline) {
      setError(t("Middleware ยัง Offline อยู่ จึงเริ่มส่ง patch ไม่ได้"));
      return;
    }
    setStaging(true);
    setError("");
    try {
      const response = await api("/api/v1/admin/middleware-update-jobs", {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken() },
        body: JSON.stringify({ action: "stage", patchId: selectedPatchId, middlewareIds: [gateway.id] }),
      });
      if (!response.ok) throw new Error(await middlewareLifecycleError(response, t("เริ่มส่ง patch ไม่สำเร็จ")));
      setStageJob((await response.json()) as MiddlewareUpdateJob);
      toast.success(t("เริ่มส่ง patch ไปยัง {0} แล้ว", [gateway.name]));
    } catch (cause) {
      setError(errorMessage(cause));
      setStaging(false);
    }
  }

  async function applyUpdate() {
    if (!window.confirm(t("Apply patch ที่ stage ไว้บน \"{0}\"? Service จะ restart", [gateway.name]))) return;
    setApplying(true);
    setError("");
    try {
      const targetVersion = patches.find((patch) => patch.id === selectedPatchId)?.version;
      const response = await api(`/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}/update/apply`, {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken() },
      });
      if (!response.ok) throw new Error(await middlewareLifecycleError(response, t("ตรวจสอบว่า stage patch ไว้แล้วหรือยัง")));
      if (targetVersion && await waitForSoftwareVersion(targetVersion)) {
        toast.success(t("อัปเดต Middleware เป็น {0} สำเร็จ", [targetVersion]));
      } else {
        toast.error(t("คำสั่ง Apply ถูกส่งแล้ว แต่ยังยืนยัน version {0} ไม่ได้ — ตรวจสอบ service และ last-result.txt ที่เครื่อง Middleware", [targetVersion || t("ใหม่")]));
      }
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setApplying(false);
    }
  }

  async function rollbackUpdate() {
    if (!window.confirm(t("Rollback \"{0}\" กลับไป version ก่อนหน้า? Service จะ restart", [gateway.name]))) return;
    setRollingBack(true);
    setError("");
    try {
      const response = await api(`/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}/update/rollback`, {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken() },
      });
      if (!response.ok) throw new Error(await middlewareLifecycleError(response, t("อาจไม่มี backup")));
      toast.success(t("Rollback เริ่มแล้ว — Middleware จะ offline ชั่วครู่ระหว่าง restart"));
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRollingBack(false);
    }
  }

  async function restartMiddlewareService() {
    if (!window.confirm(t("Restart service ของ \"{0}\"? ไม่เปลี่ยน binary แค่ restart", [gateway.name]))) return;
    setRestarting(true);
    setError("");
    try {
      const response = await api(`/api/v1/admin/middlewares/${encodeURIComponent(gateway.id)}/restart`, {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken() },
      });
      if (!response.ok) throw new Error(await middlewareLifecycleError(response, t("Middleware อาจไม่ได้รันเป็น Service")));
      toast.success(t("Restart เริ่มแล้ว"));
      await load();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRestarting(false);
    }
  }

  return (
    <div className="content">
      <div className="section-heading">
        <div className="registry-title">
          <Button variant="icon" onClick={onBack} title={t("กลับไป Middleware")} aria-label={t("กลับไป Middleware")}><ArrowLeft size={18} /></Button>
          <div><p>{gateway.siteName || gateway.name}</p><h2>{gateway.name}</h2></div>
        </div>
        <div className="row-actions">
          <Button variant="icon" onClick={() => void load()} title={t("รีเฟรช")} aria-label={t("รีเฟรช")}><RefreshCw size={18} /></Button>
        </div>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      {loading && <ProgressBar label={t("กำลังโหลดข้อมูล Middleware...")} />}
      {loading && <div className="table-state">{t("กำลังโหลดข้อมูล")}</div>}

      <div className="mb-4 flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[var(--radius-md)] border border-line bg-surface px-4 py-3 text-sm">
        <StatusTag tone={liveGateway.isOnline ? "online" : "offline"}>{liveGateway.isOnline ? "Online" : "Offline"}</StatusTag>
        <span className="text-ink-soft">Config <strong className="text-ink">v{liveGateway.configAppliedVersion}</strong> / <strong className="text-ink">v{liveGateway.configVersion}</strong></span>
        <StatusTag tone={liveGateway.configAppliedVersion < liveGateway.configVersion ? "degraded" : "active"}>
          {liveGateway.configAppliedVersion < liveGateway.configVersion ? t("รอ push") : t("อัปเดตล่าสุดแล้ว")}
        </StatusTag>
        <span className="text-ink-soft">Software <strong className="text-ink">{liveGateway.softwareVersion || t("ไม่ทราบ")}</strong></span>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <PlantsCard
          assignedPlants={assignedPlants}
          unassignedPlants={unassignedPlants}
          addPlantId={addPlantId}
          setAddPlantId={setAddPlantId}
          pending={pending}
          loading={loading}
          onAssign={() => void assignPlant()}
          onUnassign={(plant) => void unassignPlant(plant)}
          canManage={canManagePlants}
        />
        <ConfigCard
          isOnline={liveGateway.isOnline}
          pushing={pushing}
          importing={importing}
          onPush={() => void pushConfig()}
          onImport={() => void importConfig()}
          canManage={canManageGateway}
        />
        <SoftwareCard
          softwareVersion={liveGateway.softwareVersion}
          patches={patches}
          selectedPatchId={selectedPatchId}
          setSelectedPatchId={setSelectedPatchId}
          lifecycleBusy={lifecycleBusy}
          uploading={uploading}
          staging={staging}
          applying={applying}
          rollingBack={rollingBack}
          restarting={restarting}
          onUpload={(file) => void uploadPatch(file)}
          onStage={() => void stageUpdate()}
          onApply={() => void applyUpdate()}
          onRollback={() => void rollbackUpdate()}
          onDeletePatch={() => void deletePatch()}
          onRestart={() => void restartMiddlewareService()}
          middlewareId={gateway.id}
          stageJob={stageJob}
          canCreatePatch={canCreatePatch}
          canUpdatePatch={canUpdatePatch}
          canDeletePatch={canDeletePatch}
        />
        <div className="lg:col-span-2">
          <ConnectionsCard snapshot={snapshot} />
        </div>
      </div>
    </div>
  );
}
