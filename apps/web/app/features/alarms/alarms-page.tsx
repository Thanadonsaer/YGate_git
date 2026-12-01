"use client";

import { Check, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Checkbox, FormMessage, StatusTag, TextInput } from "../../components/ui/form";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { apiJson, errorMessage, formatDate } from "../../lib/api";
import { loadRegisterCatalog, loadRegisterCatalogs, pointMeta, pointOptions, type PointMeta } from "../../lib/telemetry-history";
import { useRealtimeSocket } from "../../lib/realtime";
import type { AlarmEvent, AlarmNotifyRole, AlarmRule, AlarmRuleCondition, ConditionLogic, Device, EventLogbookEntry, Plant } from "../../lib/types";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody } from "../../components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "../../components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "../../components/ui/tabs";
import { toast } from "../../components/ui/sonner";
import { Button } from "../../components/ui/button";
import { DataTable, TableColumn } from "../../components/ui/data-table";
import { usePlatformSession } from "../../components/platform-shell";
import { can } from "../../lib/permissions";
import { t } from "../../lib/i18n";
import { usePlantScope } from "../../lib/scope";


const severityTone: Record<AlarmEvent["severity"], string> = {
  info: "disabled",
  warning: "no_devices",
  major: "degraded",
  critical: "offline",
};

export function AlarmsPage() {
  const { user } = usePlatformSession();
  const [plants, setPlants] = useState<Plant[]>([]);
  const plantIds = useMemo(() => plants.map((plant) => plant.id), [plants]);
  const [plantId, setPlantId] = usePlantScope(plantIds);
  const [tab, setTab] = useState<"log" | "logbook" | "rules">("log");
  const [rules, setRules] = useState<AlarmRule[]>([]);
  const [events, setEvents] = useState<AlarmEvent[]>([]);
  const [logbook, setLogbook] = useState<EventLogbookEntry[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [notifyRoles, setNotifyRoles] = useState<AlarmNotifyRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<AlarmRule | "create" | null>(null);

  const loadPlants = useCallback(async () => {
    const list = await apiJson<Plant[]>("/api/v1/plants").catch(() => undefined);
    if (list) {
      setPlants(list);
    }
  }, []);

  useEffect(() => { void loadPlants(); }, [loadPlants]);

  const loadAlarms = useCallback(async () => {
    if (!plantId) return;
    setLoading(true);
    setError("");
    try {
      const messages = { 403: t("บัญชีนี้ไม่มีสิทธิ์ดู Alarm ของโรงไฟฟ้านี้"), default: t("ไม่สามารถโหลดข้อมูล Alarm ได้") };
      const [rules, events, devices, notifyRoles, logbook] = await Promise.all([
        apiJson<AlarmRule[]>(`/api/v1/plants/${plantId}/alarms/rules`, { messages }),
        apiJson<AlarmEvent[]>(`/api/v1/plants/${plantId}/alarms/events`, { messages }),
        apiJson<Device[]>(`/api/v1/plants/${plantId}/devices`).catch(() => []),
        apiJson<AlarmNotifyRole[]>(`/api/v1/plants/${plantId}/alarms/notify-roles`).catch(() => []),
        apiJson<EventLogbookEntry[]>(`/api/v1/plants/${plantId}/alarms/logbook`).catch(() => []),
      ]);
      setRules(rules);
      setEvents(events);
      setLogbook(logbook);
      setDevices(devices);
      setNotifyRoles(notifyRoles);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, [plantId]);

  useEffect(() => { void loadAlarms(); }, [loadAlarms]);

  const [catalogs, setCatalogs] = useState<Record<string, Record<string, PointMeta>>>({});
  useEffect(() => {
    if (!plantId || devices.length === 0) return;
    const controller = new AbortController();
    // Best-effort: without it the tables fall back to raw address keys, which
    // is what they always showed.
    void loadRegisterCatalogs(plantId, devices, controller.signal).then(setCatalogs).catch(() => undefined);
    return () => controller.abort();
  }, [plantId, devices]);

  useRealtimeSocket(plantId, (message) => {
    if (message.type !== "alarm.event") return;
    setEvents((current) => {
      const existingIds = new Set(current.map((event) => event.id));
      const fresh = message.data.filter((event) => !existingIds.has(event.id));
      if (fresh.length === 0) return current;
      return [...fresh, ...current].sort((a, b) => b.id - a.id);
    });
  }, Boolean(plantId));

  async function deleteRule(rule: AlarmRule) {
    if (!window.confirm(t("ลบกฎแจ้งเตือน “{0}”?", [rule.label]))) return;
    try {
      await apiJson(`/api/v1/plants/${plantId}/alarms/rules/${encodeURIComponent(rule.id)}`, { method: "DELETE", messages: { default: t("ไม่สามารถลบกฎแจ้งเตือนได้") } });
    } catch (cause) { setError(errorMessage(cause)); return; }
    toast.success(t("ลบกฎ \"{0}\" แล้ว", [rule.label])); await loadAlarms();
  }

  async function acknowledge(event: AlarmEvent) {
    try {
      await apiJson(`/api/v1/plants/${plantId}/alarms/events/${event.id}/ack`, { method: "POST", body: { note: "" }, messages: { default: t("ไม่สามารถ Acknowledge Alarm ได้") } });
    } catch (cause) { setError(errorMessage(cause)); return; }
    toast.success(t("Acknowledge alarm แล้ว")); await loadAlarms();
  }

  async function createLogbookEntry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      await apiJson(`/api/v1/plants/${plantId}/alarms/logbook`, {
        method: "POST",
        body: {
          deviceId: String(form.get("deviceId") || ""), eventType: String(form.get("eventType") || "NOTE"),
          category: String(form.get("category") || ""), title: String(form.get("title") || ""),
          startsAt: new Date(String(form.get("startsAt"))).toISOString(), note: String(form.get("note") || ""), source: "MANUAL",
        },
        messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์เพิ่ม Event Logbook"), default: t("ไม่สามารถบันทึก Event Logbook ได้") },
      });
    } catch (cause) { setError(errorMessage(cause)); return; }
    toast.success(t("บันทึก Event Logbook แล้ว"));
    event.currentTarget.reset();
    await loadAlarms();
  }

  function deviceName(deviceId: string) {
    return devices.find((device) => device.id === deviceId)?.name ?? deviceId;
  }

  // Same display names the rule editor's Point dropdown offers, so a rule reads
  // the same in the table and the log as it did when it was written.
  function pointLabel(deviceId: string, key: string) {
    return pointMeta(catalogs[deviceId] ?? {}, key).displayName;
  }

  function notifyRoleName(roleId?: string | null) {
    return roleId ? notifyRoles.find((role) => role.id === roleId)?.name ?? "-" : null;
  }

  function conditionThreshold(condition: { minValue?: number | null; maxValue?: number | null }) {
    return [condition.minValue != null ? `min ${condition.minValue}` : null, condition.maxValue != null ? `max ${condition.maxValue}` : null].filter(Boolean).join(" / ") || "-";
  }

  return (
    <div className="content plants-content">
      <div className="section-heading">
        <div><p>Operational alarms</p><h2>Alarm Monitoring</h2></div>
        <div className="heading-actions">
          <Select value={plantId} onValueChange={setPlantId}>
            <SelectTrigger className="w-48" aria-label={t("เลือกโรงไฟฟ้า")}><SelectValue /></SelectTrigger>
            <SelectContent>{plants.map((plant) => <SelectItem key={plant.id} value={plant.id}>{plant.name}</SelectItem>)}</SelectContent>
          </Select>
          <Tabs value={tab} onValueChange={(value) => setTab(value as "log" | "logbook" | "rules")}>
            <TabsList aria-label={t("มุมมอง Alarm")}>
              <TabsTrigger value="log">Log</TabsTrigger>
              <TabsTrigger value="logbook">Event Logbook</TabsTrigger>
              <TabsTrigger value="rules">Rules</TabsTrigger>
            </TabsList>
          </Tabs>
          <Button variant="icon" onClick={() => void loadAlarms()} title={t("รีเฟรช")} aria-label={t("รีเฟรช Alarm")}><RefreshCw size={18} /></Button>
          {tab === "rules" && can(user, "alarm", "create") && <Button compact onClick={() => setEditor("create")}><Plus size={18} /> {t("เพิ่มกฎ")}</Button>}
        </div>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      {tab === "log" ? (
        loading ? (
          <div className="table-state">{t("กำลังโหลดข้อมูล")}</div>
        ) : (
          <DataTable value={events} dataKey="id" aria-label="Alarm Log" emptyMessage={<div className="table-state">{error ? "" : t("ยังไม่มี Alarm Event สำหรับโรงไฟฟ้านี้")}</div>}>
            <TableColumn field="breachedAt" header={t("เวลา")} sortable body={(event: AlarmEvent) => (
              <div className="grid gap-1"><strong>{formatDate(event.breachedAt)}</strong><small className="block text-[11px] text-ink-soft">{event.clearedAt ? `Cleared ${formatDate(event.clearedAt)}` : t("เปิดอยู่")}</small></div>
            )} />
            <TableColumn header="Point" body={(event: AlarmEvent) => (
              <div className="grid gap-1"><strong>{deviceName(event.deviceId)}</strong><small className="block text-[11px] text-ink-soft">{event.sourceType === "REGISTER" && event.registerSnapshot ? `${event.registerSnapshot.addressKey} · Register Alarm` : (event.conditionSnapshot ?? []).map((c) => pointLabel(event.deviceId, c.pointKey)).join(", ") || "-"}</small></div>
            )} />
            <TableColumn header={t("ค่า / Threshold")} body={(event: AlarmEvent) => (
              <div className="grid gap-1">
                {event.sourceType === "REGISTER" && event.registerSnapshot ? (
                  <div><strong>⚠ {event.registerSnapshot.displayValue}</strong><small className="block text-[11px] text-ink-soft">raw {event.registerSnapshot.rawValue.toLocaleString()} · numeric {event.registerSnapshot.numericValue.toLocaleString()}</small></div>
                ) : (event.conditionSnapshot ?? []).map((c) => (
                  <div key={c.pointKey}><strong>{c.breached ? "⚠ " : ""}{c.value.toLocaleString()}</strong><small> {conditionThreshold(c)}</small></div>
                ))}
              </div>
            )} />
            <TableColumn field="severity" header="Severity" sortable body={(event: AlarmEvent) => <StatusTag tone={severityTone[event.severity]}>{event.severity}</StatusTag>} />
            <TableColumn header={t("สถานะ")} body={(event: AlarmEvent) => (
              event.acknowledgedBy ? (
                <StatusTag tone="active">Acked {event.acknowledgedAt ? formatDate(event.acknowledgedAt) : ""}</StatusTag>
              ) : can(user, "alarm", "update") ? (
                <Button variant="icon" onClick={() => void acknowledge(event)} title="Acknowledge" aria-label={`Acknowledge alarm ${event.id}`}><Check size={17} /></Button>
              ) : null
            )} />
          </DataTable>
        )
      ) : tab === "logbook" ? (
        <div className="grid gap-4">
          {can(user, "alarm", "create") && <form className="alarm-logbook-form" onSubmit={(event) => void createLogbookEntry(event)}>
            <label>{t("ประเภท")}
              <select className="ea-input" name="eventType" defaultValue="NOTE"><option value="FAULT">Fault</option><option value="MAINTENANCE">Maintenance</option><option value="CURTAILMENT">Curtailment</option><option value="NOTE">Note</option></select>
            </label>
            <label>{t("Device (ถ้ามี)")}
              <select className="ea-input" name="deviceId" defaultValue=""><option value="">{t("ทั้ง Plant")}</option>{devices.map((device) => <option key={device.id} value={device.id}>{device.name}</option>)}</select>
            </label>
            <label>{t("หัวข้อ")}<TextInput name="title" required maxLength={200} placeholder={t("เช่น Inverter inspection")} /></label>
            <label>{t("เวลาเริ่ม")}<TextInput name="startsAt" type="datetime-local" required /></label>
            <label>{t("หมวดหมู่")}<TextInput name="category" maxLength={100} placeholder={t("เช่น Preventive Maintenance")} /></label>
            <label className="full-field">{t("รายละเอียด")}<TextInput name="note" maxLength={4000} placeholder={t("บันทึกรายละเอียดเหตุการณ์")} /></label>
            <Button type="submit" compact><Plus size={17} /> {t("เพิ่ม Event")}</Button>
          </form>}
          <DataTable value={logbook} dataKey="id" aria-label="Event Logbook" emptyMessage={<div className="table-state">{t("ยังไม่มี Event Logbook")}</div>}>
            <TableColumn field="startsAt" header={t("เวลา")} sortable body={(entry: EventLogbookEntry) => <div className="grid gap-1"><strong>{formatDate(entry.startsAt)}</strong>{entry.endsAt && <small>{t("ถึง")} {formatDate(entry.endsAt)}</small>}</div>} />
            <TableColumn field="eventType" header={t("ประเภท")} sortable body={(entry: EventLogbookEntry) => <StatusTag tone={entry.eventType === "FAULT" ? "offline" : entry.eventType === "MAINTENANCE" ? "degraded" : "active"}>{entry.eventType}</StatusTag>} />
            <TableColumn header={t("หัวข้อ")} body={(entry: EventLogbookEntry) => <div className="grid gap-1"><strong>{entry.title}</strong><small className="text-ink-soft">{entry.category || "-"}{entry.deviceId ? ` · ${deviceName(entry.deviceId)}` : t(" · ทั้ง Plant")}</small></div>} />
            <TableColumn field="note" header={t("รายละเอียด")} />
          </DataTable>
        </div>
      ) : (
        loading ? (
          <div className="table-state">{t("กำลังโหลดข้อมูล")}</div>
        ) : (
          <DataTable value={rules} dataKey="id" aria-label="Alarm Rules" emptyMessage={<div className="table-state">{error ? "" : t("ยังไม่มีกฎแจ้งเตือนสำหรับโรงไฟฟ้านี้")}</div>}>
            <TableColumn field="label" header={t("กฎ")} sortable body={(rule: AlarmRule) => (
              <div className="grid gap-1"><strong>{rule.label}</strong><small className="block text-[11px] text-ink-soft">{rule.severity}{rule.alarmDelaySeconds > 0 ? t(" · delay {0} นาที", [Math.round(rule.alarmDelaySeconds / 60)]) : ""}{notifyRoleName(rule.notifyRoleId) ? t(" · แจ้ง {0}", [notifyRoleName(rule.notifyRoleId)]) : ""}</small></div>
            )} />
            <TableColumn header="Device / Point" body={(rule: AlarmRule) => (
              <div className="grid gap-1"><span>{deviceName(rule.deviceId)}</span><small className="block text-[11px] text-ink-soft">{conditionExpression((rule.conditions ?? []).map((c) => ({ pointKey: pointLabel(rule.deviceId, c.pointKey), logic: c.logic })))}</small></div>
            )} />
            <TableColumn header="Threshold" body={(rule: AlarmRule) => (
              <div className="grid gap-1">{(rule.conditions ?? []).map((c) => <div key={c.pointKey}><span>{pointLabel(rule.deviceId, c.pointKey)}</span> <small>{conditionThreshold(c)}</small></div>)}</div>
            )} />
            <TableColumn field="isActive" header={t("สถานะ")} sortable body={(rule: AlarmRule) => (
              <StatusTag tone={rule.isActive ? "active" : "revoked"}>{rule.isActive ? t("ใช้งาน") : t("ปิดใช้งาน")}</StatusTag>
            )} />
            <TableColumn header="" body={(rule: AlarmRule) => (
              <div className="row-actions">
                {can(user, "alarm", "update") && <Button variant="icon" onClick={() => setEditor(rule)} title={t("แก้ไขกฎ")} aria-label={t("แก้ไข {0}", [rule.label])}><Pencil size={17} /></Button>}
                {can(user, "alarm", "delete") && <Button variant="icon" danger onClick={() => void deleteRule(rule)} title={t("ลบกฎ")} aria-label={t("ลบ {0}", [rule.label])}><Trash2 size={17} /></Button>}
              </div>
            )} />
          </DataTable>
        )
      )}
      {editor && (
        <AlarmRuleEditor
          plantId={plantId}
          rule={editor === "create" ? undefined : editor}
          devices={devices}
          notifyRoles={notifyRoles}
          onClose={() => setEditor(null)}
          onSaved={() => { setEditor(null); void loadAlarms(); }}
        />
      )}
    </div>
  );
}

const NO_NOTIFY = "__none__";

type ConditionDraft = { pointKey: string; minValue: string; maxValue: string; logic: ConditionLogic };

function draftFromCondition(condition: AlarmRuleCondition): ConditionDraft {
  return {
    pointKey: condition.pointKey,
    minValue: condition.minValue?.toString() ?? "",
    maxValue: condition.maxValue?.toString() ?? "",
    logic: condition.logic ?? "AND",
  };
}

const emptyCondition = (): ConditionDraft => ({ pointKey: "", minValue: "", maxValue: "", logic: "AND" });

/**
 * The rule as an expression, for the rules table. AND binds tighter than OR
 * (the backend folds the same way, see core.EvaluateConditions), so grouped
 * AND terms get brackets to make that visible rather than implied.
 */
function conditionExpression(conditions: Array<{ pointKey: string; logic?: ConditionLogic }>) {
  if (conditions.length === 0) return "-";
  const terms: string[][] = [[]];
  for (const [index, condition] of conditions.entries()) {
    if (index > 0 && condition.logic === "OR") terms.push([]);
    terms[terms.length - 1].push(condition.pointKey || "?");
  }
  return terms
    .map((term) => (terms.length > 1 && term.length > 1 ? `(${term.join(t(" และ "))})` : term.join(t(" และ "))))
    .join(t(" หรือ "));
}

function AlarmRuleEditor({ plantId, rule, devices, notifyRoles, onClose, onSaved }: { plantId: string; rule?: AlarmRule; devices: Device[]; notifyRoles: AlarmNotifyRole[]; onClose: () => void; onSaved: () => void }) {
  const [deviceId, setDeviceId] = useState(rule?.deviceId ?? devices[0]?.id ?? "");
  const [label, setLabel] = useState(rule?.label ?? "");
  const [conditions, setConditions] = useState<ConditionDraft[]>(
    rule && rule.conditions?.length > 0 ? rule.conditions.map(draftFromCondition) : [emptyCondition()],
  );
  const [severity, setSeverity] = useState<AlarmRule["severity"]>(rule?.severity ?? "warning");
  // Edited in minutes; stored in seconds. 0 = no delay, which is how every
  // existing rule behaves.
  const [alarmDelayMinutes, setAlarmDelayMinutes] = useState(String(Math.round((rule?.alarmDelaySeconds ?? 0) / 60)));
  const [isActive, setIsActive] = useState(rule?.isActive ?? true);
  const [notifyRoleId, setNotifyRoleId] = useState(rule?.notifyRoleId ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  // Register catalog for the rule's device, so Point key is a pick-list of
  // display names rather than an address the operator has to know by heart.
  const [catalog, setCatalog] = useState<Record<string, PointMeta>>({});
  const device = devices.find((entry) => entry.id === deviceId);

  useEffect(() => {
    setCatalog({});
    if (!plantId || !device) return;
    const controller = new AbortController();
    void loadRegisterCatalog(plantId, device, controller.signal)
      .then(setCatalog)
      // Falls back to the free-text input below, which is what this was before.
      .catch(() => undefined);
    return () => controller.abort();
  }, [plantId, device]);

  const points = useMemo(() => pointOptions(catalog), [catalog]);

  function optionalNumber(value: string) {
    return value.trim() === "" ? null : Number(value);
  }

  function updateCondition(index: number, patch: Partial<ConditionDraft>) {
    setConditions((current) => current.map((condition, i) => (i === index ? { ...condition, ...patch } : condition)));
  }

  function addCondition() {
    setConditions((current) => [...current, emptyCondition()]);
  }

  function removeCondition(index: number) {
    // Row 0 owns no connector, so if it is the one removed the new first row
    // has to give its own up -- otherwise a leading "OR" would survive and the
    // backend would silently normalize it away, disagreeing with the UI.
    setConditions((current) => current.filter((_, i) => i !== index)
      .map((condition, i) => (i === 0 ? { ...condition, logic: "AND" as ConditionLogic } : condition)));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      const notifyRoleValue = notifyRoleId === "" ? null : notifyRoleId;
      const conditionsPayload = conditions.map((condition, index) => ({
        pointKey: condition.pointKey, minValue: optionalNumber(condition.minValue), maxValue: optionalNumber(condition.maxValue),
        logic: index === 0 ? "AND" : condition.logic,
      }));
      const alarmDelaySeconds = Math.max(0, Math.round(Number(alarmDelayMinutes) || 0)) * 60;
      const body = rule
        ? { label, conditions: conditionsPayload, severity, isActive, alarmDelaySeconds, notifyRoleId: notifyRoleValue }
        : { deviceId, label, conditions: conditionsPayload, severity, alarmDelaySeconds, notifyRoleId: notifyRoleValue };
      await apiJson(rule ? `/api/v1/plants/${plantId}/alarms/rules/${encodeURIComponent(rule.id)}` : `/api/v1/plants/${plantId}/alarms/rules`, {
        method: rule ? "PUT" : "POST",
        body,
        messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์บันทึกกฎแจ้งเตือนนี้"), default: t("ข้อมูลไม่ถูกต้องหรือไม่สามารถบันทึกได้") },
      });
      onSaved();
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
          <div><DialogDescription>Alarm rule</DialogDescription><DialogTitle>{rule ? t("แก้ไขกฎแจ้งเตือน") : t("เพิ่มกฎแจ้งเตือน")}</DialogTitle></div>
        </DialogHeader>
        <DialogBody>
          <form className="plant-editor-form" onSubmit={submit}>
            {!rule && (
              <label className="full-field">Device
                <Select value={deviceId} onValueChange={setDeviceId}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{devices.map((device) => <SelectItem key={device.id} value={device.id}>{device.name}</SelectItem>)}</SelectContent>
                </Select>
              </label>
            )}
            <label className="full-field">{t("ชื่อกฎ")}<TextInput autoFocus value={label} onChange={(event) => setLabel(event.target.value)} maxLength={200} required /></label>

            <div className="full-field alarm-conditions">
              <div className="alarm-conditions-head">
                <span>{t("Criteria (point + threshold) — เลือก AND/OR ของแต่ละเงื่อนไข")}</span>
              </div>
              {conditions.map((condition, index) => (
                <div className="alarm-condition-row" key={index}>
                  {/* Row 0 joins to nothing, so it shows a fixed "เมื่อ" label
                      instead of a connector it could never use. */}
                  {index === 0 ? (
                    <span className="alarm-condition-logic alarm-condition-logic-first">{t("เมื่อ")}</span>
                  ) : (
                    <Select value={condition.logic} onValueChange={(value) => updateCondition(index, { logic: value as ConditionLogic })}>
                      <SelectTrigger className="alarm-condition-logic" aria-label={t("Logic ก่อนเงื่อนไข {0}", [index + 1])}><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="AND">{t("และ (AND)")}</SelectItem>
                        <SelectItem value="OR">{t("หรือ (OR)")}</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                  {/* Falls back to the raw text input when the device has no
                      register metadata yet, so a rule can still be written. */}
                  {points.length > 0 ? (
                    <Select value={condition.pointKey} onValueChange={(value) => updateCondition(index, { pointKey: value })}>
                      <SelectTrigger aria-label={t("Point ของเงื่อนไข {0}", [index + 1])}><SelectValue placeholder={t("เลือก Point")} /></SelectTrigger>
                      <SelectContent>
                        {/* A rule saved against a register that has since been
                            renamed or disabled keeps its own value selectable,
                            instead of silently resetting on the next save. */}
                        {condition.pointKey && !points.some((point) => point.value === condition.pointKey) && (
                          <SelectItem value={condition.pointKey}>{condition.pointKey} {t("(ไม่พบใน Metadata)")}</SelectItem>
                        )}
                        {points.map((point) => (
                          <SelectItem key={point.value} value={point.value}>
                            {point.label}{point.unit ? ` (${point.unit})` : ""} · {point.tag}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <TextInput placeholder="Point key" value={condition.pointKey} onChange={(event) => updateCondition(index, { pointKey: event.target.value })} maxLength={200} required />
                  )}
                  <TextInput type="number" step="any" placeholder="Min" value={condition.minValue} onChange={(event) => updateCondition(index, { minValue: event.target.value })} />
                  <TextInput type="number" step="any" placeholder="Max" value={condition.maxValue} onChange={(event) => updateCondition(index, { maxValue: event.target.value })} />
                  <Button type="button" variant="icon" danger disabled={conditions.length <= 1} onClick={() => removeCondition(index)} title={t("ลบเงื่อนไขนี้")} aria-label={t("ลบเงื่อนไข {0}", [index + 1])}><Trash2 size={16} /></Button>
                </div>
              ))}
              <Button type="button" variant="secondary" compact onClick={addCondition}><Plus size={15} /> {t("เพิ่มเงื่อนไข")}</Button>
              {conditions.length > 1 && (
                <p className="alarm-conditions-preview">
                  {t("แจ้งเตือนเมื่อ:")} <strong>{conditionExpression(conditions)}</strong> {t("— AND มีลำดับก่อน OR")}
                </p>
              )}
            </div>

            <label className="full-field">Severity
              <Select value={severity} onValueChange={(value) => setSeverity(value as AlarmRule["severity"])}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="warning">Warning</SelectItem>
                  <SelectItem value="major">Major</SelectItem>
                  <SelectItem value="critical">Critical</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="full-field">{t("Alarm Delay (นาที)")}
              <TextInput type="number" min={0} max={1440} value={alarmDelayMinutes} onChange={(event) => setAlarmDelayMinutes(event.target.value)} />
              <small className="muted-text">{t("หลังจากเกิด Alarm แล้ว ถ้าเกิดซ้ำภายในช่วงนี้จะไม่แจ้งเตือนและไม่บันทึกลง Log อีก · 0 = ปิด")}</small>
            </label>
            <label className="full-field">{t("แจ้งเตือนไปที่ Role")}
              <Select value={notifyRoleId || NO_NOTIFY} onValueChange={(value) => setNotifyRoleId(value === NO_NOTIFY ? "" : value)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_NOTIFY}>{t("ไม่ต้องแจ้งเตือน")}</SelectItem>
                  {notifyRoles.map((role) => <SelectItem key={role.id} value={role.id}>{role.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </label>
            {rule && <label className="toggle-field full-field"><Checkbox checked={isActive} onChange={setIsActive} /><span>{t("เปิดใช้งานกฎนี้")}</span></label>}
            {error && <FormMessage className="full-field">{error}</FormMessage>}
            <div className="editor-actions full-field"><Button type="button" variant="secondary" onClick={onClose} disabled={pending}>{t("ยกเลิก")}</Button><Button disabled={pending}>{pending ? t("กำลังบันทึก") : t("บันทึก")}</Button></div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
