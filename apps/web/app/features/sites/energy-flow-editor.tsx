"use client";

import { FormEvent, useMemo, useState } from "react";
import { Button } from "../../components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { FormMessage, TextInput } from "../../components/ui/form";
import { MultiSelect, type MultiSelectOption } from "../../components/ui/multi-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { toast } from "../../components/ui/sonner";
import { apiJson, errorMessage } from "../../lib/api";
import type { EnergyFlowConfig, FlowBinding } from "../../lib/energy-flow";
import type { PointMeta } from "../../lib/telemetry-history";
import type { Device } from "../../lib/types";
import { t } from "../../lib/i18n";

const NONE = "none";
const encode = (b: FlowBinding | null) => (b ? `${b.deviceId}|${b.pointKey}` : NONE);
const decode = (value: string): FlowBinding | null => {
  if (!value || value === NONE) return null;
  const at = value.indexOf("|");
  return { deviceId: value.slice(0, at), pointKey: value.slice(at + 1) };
};
const POWER = new Set(["w", "kw", "mw"]);
const ENERGY = new Set(["wh", "kwh", "mwh"]);

type Props = {
  plantId: string;
  config: EnergyFlowConfig;
  devices: Device[];
  catalogs: Record<string, Record<string, PointMeta>>;
  onClose: () => void;
  onSaved: (config: EnergyFlowConfig) => void;
};

// Admins pick which telemetry point feeds each node and how bidirectional
// meters sign their readings. Nothing is guessed from device types.
export function EnergyFlowEditor({ plantId, config, devices, catalogs, onClose, onSaved }: Props) {
  const [pv, setPv] = useState((config.pv ?? []).map(encode));
  const [load, setLoad] = useState((config.load ?? []).map(encode));
  const [grid, setGrid] = useState(encode(config.grid));
  const [gridImportPositive, setGridImportPositive] = useState(config.gridImportPositive);
  const [essPower, setEssPower] = useState(encode(config.essPower));
  const [essDischargePositive, setEssDischargePositive] = useState(config.essDischargePositive);
  const [essSoc, setEssSoc] = useState(encode(config.essSoc));
  const [essStored, setEssStored] = useState(encode(config.essStored));
  const [deadband, setDeadband] = useState(String(config.deadbandKw));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  const points = useMemo(() => devices.flatMap((device) =>
    Object.values(catalogs[device.id] ?? {}).filter((point) => point.isEnabled).map((point) => ({
      value: `${device.id}|${point.key}`, label: `${device.name} · ${point.displayName || point.key}`, unit: point.unit, tag: point.tag,
      kind: POWER.has(point.unit.trim().toLowerCase()) ? "power" : ENERGY.has(point.unit.trim().toLowerCase()) ? "energy" : "other",
    }))), [devices, catalogs]);
  const powerOptions: MultiSelectOption[] = points.filter((p) => p.kind === "power");
  const options = (kind?: string) => (kind ? points.filter((p) => p.kind === kind) : points);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const deadbandKw = Number(deadband);
    if (!Number.isFinite(deadbandKw) || deadbandKw < 0 || deadbandKw > 1000) return setError(t("Deadband ต้องอยู่ระหว่าง 0–1000 kW"));
    if (essPower === NONE && (essSoc !== NONE || essStored !== NONE)) return setError(t("ต้องเลือกจุดวัดกำลังของแบตเตอรี่ก่อน จึงจะตั้ง SOC หรือพลังงานที่เก็บได้"));
    setPending(true);
    setError("");
    try {
      const saved = await apiJson<EnergyFlowConfig>(`/api/v1/plants/${encodeURIComponent(plantId)}/energy-flow`, {
        method: "PUT",
        body: {
          pv: pv.map(decode).filter(Boolean), load: load.map(decode).filter(Boolean),
          grid: decode(grid), gridImportPositive, essPower: decode(essPower), essDischargePositive,
          essSoc: decode(essSoc), essStored: decode(essStored), deadbandKw,
        },
        messages: { 400: t("การตั้งค่าไม่ถูกต้อง: จุดวัดต้องเป็นของอุปกรณ์ในไซต์นี้"), 403: t("บัญชีนี้ไม่มีสิทธิ์แก้ไขโรงไฟฟ้านี้"), default: t("ไม่สามารถบันทึก Energy flow ได้") },
      });
      toast.success(t("บันทึก Energy flow แล้ว"));
      onSaved(saved);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  const single = (label: string, value: string, onChange: (value: string) => void, list: typeof points, hint?: string) => (
    <label>
      {label}
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger aria-label={label}><SelectValue placeholder={t("ไม่มี")} /></SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t("ไม่มี (ไม่แสดง node นี้)")}</SelectItem>
          {list.map((p) => <SelectItem key={p.value} value={p.value}>{`${p.label}${p.unit ? ` (${p.unit})` : ""}`}</SelectItem>)}
        </SelectContent>
      </Select>
      {hint && <small className="field-hint">{hint}</small>}
    </label>
  );
  const sign = (label: string, value: boolean, onChange: (value: boolean) => void, positive: string, negative: string) => (
    <label>
      {label}
      <Select value={value ? "pos" : "neg"} onValueChange={(next) => onChange(next === "pos")}>
        <SelectTrigger aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="pos">{positive}</SelectItem>
          <SelectItem value="neg">{negative}</SelectItem>
        </SelectContent>
      </Select>
    </label>
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !pending) onClose(); }}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <div>
            <DialogDescription>Site dashboard</DialogDescription>
            <DialogTitle>{t("ตั้งค่า Energy flow")}</DialogTitle>
          </div>
        </DialogHeader>
        <DialogBody>
          <form className="plant-editor-form" onSubmit={submit}>
            <p className="full-field muted-text" style={{ fontSize: 13 }}>
              {t("เลือกจุดวัดที่ป้อนข้อมูลให้แต่ละ node — node ที่ไม่เลือกจะไม่แสดงในแผนภาพ. แสดงเฉพาะ register ที่มีหน่วยกำลัง (W/kW/MW) สำหรับค่ากำลัง.")}
            </p>
            {points.length === 0 && <FormMessage severity="warn" className="full-field">{t("ยังไม่มี register ที่เปิดใช้งานในไซต์นี้ หรือกำลังโหลดรายการ")}</FormMessage>}
            <label className="full-field">
              {t("Solar PV (รวมหลายจุดได้)")}
              <MultiSelect value={pv} onValueChange={setPv} options={powerOptions} placeholder={t("ไม่มี PV")} ariaLabel="Solar PV" />
            </label>
            <label className="full-field">
              {t("อาคาร / โหลด (รวมหลายจุดได้)")}
              <MultiSelect value={load} onValueChange={setLoad} options={powerOptions} placeholder={t("ไม่ได้วัดโหลด")} ariaLabel={t("โหลด")} />
            </label>
            {single(t("การไฟฟ้า (Grid meter)"), grid, setGrid, options("power"))}
            {sign(t("ทิศของค่า Grid"), gridImportPositive, setGridImportPositive, t("ค่าบวก = ซื้อไฟ (Import)"), t("ค่าบวก = ขายไฟ (Export)"))}
            {single(t("แบตเตอรี่: กำลัง"), essPower, setEssPower, options("power"))}
            {sign(t("ทิศของค่าแบตเตอรี่"), essDischargePositive, setEssDischargePositive, t("ค่าบวก = จ่ายไฟ (Discharge)"), t("ค่าบวก = ชาร์จ (Charge)"))}
            {single(t("แบตเตอรี่: SOC (%)"), essSoc, setEssSoc, options())}
            {single(t("แบตเตอรี่: พลังงานที่เก็บอยู่"), essStored, setEssStored, options("energy"), t("ใช้ค่าที่อุปกรณ์รายงาน ไม่คำนวณจาก SOC"))}
            <label>
              Deadband (kW)
              <TextInput type="number" min={0} max={1000} step="0.1" value={deadband} onChange={(event) => setDeadband(event.target.value)} />
              <small className="field-hint">{t("ค่าที่ต่ำกว่านี้ถือว่าไม่มีการไหล")}</small>
            </label>
            {error && <FormMessage className="full-field">{error}</FormMessage>}
            <div className="editor-actions full-field">
              <Button type="button" variant="secondary" onClick={onClose} disabled={pending}>{t("ยกเลิก")}</Button>
              <Button disabled={pending}>{pending ? t("กำลังบันทึก") : t("บันทึก")}</Button>
            </div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
