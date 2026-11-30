"use client";

import { FileSpreadsheet, FileText, Settings2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePlatformSession } from "../../components/platform-shell";
import { Button } from "../../components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../../components/ui/dialog";
import { Checkbox, FormMessage, TextInput } from "../../components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { toast } from "../../components/ui/sonner";
import { inputClass } from "../../components/ui";
import { api, apiJson, downloadBlob, errorMessage } from "../../lib/api";
import { t } from "../../lib/i18n";
import { can } from "../../lib/permissions";
import { usePlantScope } from "../../lib/scope";
import type { Plant } from "../../lib/types";
import { formatEnergy } from "../sites/format";

type Tariff = {
  currency: string; tou: boolean; ratePeak: number; rateOffPeak: number; ftRate: number; discountPct: number; vatPct: number;
  sellerName: string; buyerName: string; buyerAddress: string; contractNo: string; configured?: boolean;
};
type ReportDay = { date: string; peakKwh: number; offPeakKwh: number; totalKwh: number; peakKw: number; specificYield: number | null };
type MonthlyReport = {
  plantName: string; month: string; tariff: Tariff; totalKwh: number; peakKwh: number; offPeakKwh: number; maxKw: number; daysWithData: number; days: ReportDay[];
  amountPeak: number; amountOffPeak: number; amountFt: number; subtotal: number; discountAmount: number; netAmount: number; vatAmount: number; grandTotal: number;
};

const money = (value: number, currency: string) => `${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

function lastMonth() {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Monthly billing invoice and production report, rendered by the JasperReports
 * engine (services/report-service). The preview shows the same numbers the
 * PDF/XLSX print, because platform-api computes both.
 */
export function MonthlyReportCard({ plants }: { plants: Plant[] }) {
  const { user } = usePlatformSession();
  const plantIds = useMemo(() => plants.map((plant) => plant.id), [plants]);
  const [plantId, setPlantId] = usePlantScope(plantIds);
  const [month, setMonth] = useState(lastMonth);
  const [report, setReport] = useState<MonthlyReport | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    if (!plantId || !/^\d{4}-\d{2}$/.test(month)) return;
    try {
      setReport(await apiJson<MonthlyReport>(`/api/v1/plants/${encodeURIComponent(plantId)}/monthly-report?month=${month}`, { messages: { default: t("ไม่สามารถโหลดข้อมูลรายงานประจำเดือนได้") } }));
      setError("");
    } catch (cause) {
      setReport(null);
      setError(errorMessage(cause));
    }
  }, [plantId, month]);
  useEffect(() => { void load(); }, [load]);

  async function download(kind: "billing" | "production", format: "pdf" | "xlsx") {
    setBusy(`${kind}.${format}`);
    try {
      const response = await api(`/api/v1/plants/${encodeURIComponent(plantId)}/monthly-report/${kind}?month=${month}&format=${format}`);
      if (!response.ok) throw new Error(response.status === 503 ? t("ระบบสร้างรายงาน (JasperReports) ยังไม่ได้เปิดใช้งานบน server") : t("สร้างรายงานไม่สำเร็จ"));
      const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? `ygate-${kind}-${month}.${format}`;
      downloadBlob(await response.blob(), name);
    } catch (cause) {
      toast.error(errorMessage(cause));
    } finally {
      setBusy("");
    }
  }

  const currency = report?.tariff.currency ?? "THB";
  return (
    <section className="card mr-card" aria-labelledby="mr-title">
      <div className="card-head">
        <div>
          <h2 id="mr-title">{t("รายงานประจำเดือน (JasperReports)")}</h2>
          <span className="header-meta">{t("ใบแจ้งค่าไฟฟ้าและรายงานการผลิต จากพลังงานรายชั่วโมงของ Plant")}</span>
        </div>
        <div className="heading-actions">
          {plants.length > 0 && (
            <Select value={plantId} onValueChange={setPlantId}>
              <SelectTrigger className="w-48" aria-label={t("เลือก Plant")}><SelectValue /></SelectTrigger>
              <SelectContent>{plants.map((plant) => <SelectItem key={plant.id} value={plant.id}>{plant.name}</SelectItem>)}</SelectContent>
            </Select>
          )}
          <TextInput type="month" value={month} onChange={(event) => setMonth(event.target.value)} aria-label={t("เดือน")} className={`${inputClass} mr-month`} />
          {can(user, "plant", "update") && <Button variant="secondary" onClick={() => setEditing(true)} disabled={!plantId}><Settings2 size={16} /> {t("อัตราค่าไฟ")}</Button>}
        </div>
      </div>
      <div className="card-body">
        {error && <FormMessage>{error}</FormMessage>}
        {report && (
          <div className="mr-grid">
            <dl className="mr-energy">
              <div><dt>{t("พลังงานทั้งเดือน")}</dt><dd>{formatEnergy(report.totalKwh).join(" ")}</dd></div>
              {report.tariff.tou && <div><dt>Peak / Off-peak</dt><dd>{formatEnergy(report.peakKwh).join(" ")} / {formatEnergy(report.offPeakKwh).join(" ")}</dd></div>}
              <div><dt>{t("วันที่มีข้อมูล")}</dt><dd>{report.daysWithData}/{report.days.length}</dd></div>
              <div className="total"><dt>{t("ยอดชำระ (รวม VAT)")}</dt><dd>{money(report.grandTotal, currency)}</dd></div>
            </dl>
            <table className="simple-table mr-charges">
              <tbody>
                <tr><td>{report.tariff.tou ? t("ค่าพลังงาน Peak") : t("ค่าพลังงาน")}</td><td className="num">{money(report.amountPeak, currency)}</td></tr>
                {report.tariff.tou && <tr><td>{t("ค่าพลังงาน Off-peak")}</td><td className="num">{money(report.amountOffPeak, currency)}</td></tr>}
                <tr><td>{t("ค่า Ft")}</td><td className="num">{money(report.amountFt, currency)}</td></tr>
                <tr><td>{t("ส่วนลด {0}%", [report.tariff.discountPct])}</td><td className="num">-{money(report.discountAmount, currency)}</td></tr>
                <tr><td>VAT {report.tariff.vatPct}%</td><td className="num">{money(report.vatAmount, currency)}</td></tr>
              </tbody>
            </table>
            {!report.tariff.configured && <FormMessage severity="warn">{t("Plant นี้ยังไม่ได้ตั้งอัตราค่าไฟ ยอดเงินจึงเป็น 0 กด “อัตราค่าไฟ” เพื่อตั้งค่า")}</FormMessage>}
          </div>
        )}
        {report && (
          <details className="mr-days">
            <summary>{t("ดูพลังงานรายวัน ({0} วัน)", [report.days.length])}</summary>
            <div className="table-wrap">
              <table className="simple-table pf-ranking">
                <thead><tr><th>{t("วันที่")}</th>{report.tariff.tou && <><th className="num">Peak kWh</th><th className="num">Off-peak kWh</th></>}<th className="num">{t("รวม kWh")}</th><th className="num">Max kW</th><th className="num">kWh/kWp</th></tr></thead>
                <tbody>
                  {report.days.map((day) => (
                    <tr key={day.date} className={day.totalKwh === 0 ? "stale" : undefined}>
                      <td>{day.date}</td>
                      {report.tariff.tou && <><td className="num">{day.peakKwh.toLocaleString("en-US", { maximumFractionDigits: 1 })}</td><td className="num">{day.offPeakKwh.toLocaleString("en-US", { maximumFractionDigits: 1 })}</td></>}
                      <td className="num">{day.totalKwh.toLocaleString("en-US", { maximumFractionDigits: 1 })}</td>
                      <td className="num">{day.peakKw.toLocaleString("en-US", { maximumFractionDigits: 1 })}</td>
                      <td className="num">{day.specificYield == null ? "—" : day.specificYield.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
        <div className="mr-actions">
          <span>{t("ใบแจ้งค่าไฟฟ้า")}</span>
          <Button onClick={() => void download("billing", "pdf")} disabled={!report || busy !== ""}><FileText size={16} /> PDF</Button>
          <Button variant="secondary" onClick={() => void download("billing", "xlsx")} disabled={!report || busy !== ""}><FileSpreadsheet size={16} /> XLSX</Button>
          <span>{t("รายงานการผลิต")}</span>
          <Button variant="secondary" onClick={() => void download("production", "pdf")} disabled={!report || busy !== ""}><FileText size={16} /> PDF</Button>
          <Button variant="secondary" onClick={() => void download("production", "xlsx")} disabled={!report || busy !== ""}><FileSpreadsheet size={16} /> XLSX</Button>
        </div>
      </div>
      {editing && report && <TariffDialog plantId={plantId} plantName={report.plantName} initial={report.tariff} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void load(); }} />}
    </section>
  );
}

function TariffDialog({ plantId, plantName, initial, onClose, onSaved }: { plantId: string; plantName: string; initial: Tariff; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<Tariff>(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const set = <K extends keyof Tariff>(key: K, value: Tariff[K]) => setForm((current) => ({ ...current, [key]: value }));
  const num = (key: "ratePeak" | "rateOffPeak" | "ftRate" | "discountPct" | "vatPct", label: string, step = "0.0001") => (
    <label className="mr-field">{label}<TextInput className={inputClass} type="number" step={step} value={String(form[key])} onChange={(event) => set(key, Number(event.target.value))} /></label>
  );

  async function save() {
    setPending(true);
    try {
      const { configured: _ignored, ...body } = form;
      await apiJson(`/api/v1/plants/${encodeURIComponent(plantId)}/tariff`, { method: "PUT", body, messages: { 400: t("ค่าไม่ถูกต้อง: สกุลเงิน 3 ตัวอักษร อัตราต้องไม่ติดลบ และเปอร์เซ็นต์อยู่ระหว่าง 0–100"), default: t("บันทึกอัตราค่าไฟไม่สำเร็จ") } });
      toast.success(t("บันทึกอัตราค่าไฟแล้ว"));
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
        <DialogHeader><div><DialogDescription>{plantName}</DialogDescription><DialogTitle>{t("อัตราค่าไฟสำหรับออกบิล")}</DialogTitle></div></DialogHeader>
        <DialogBody>
          {error && <FormMessage>{error}</FormMessage>}
          <div className="mr-form">
            <label className="mr-field">{t("สกุลเงิน")}<TextInput className={inputClass} value={form.currency} maxLength={3} onChange={(event) => set("currency", event.target.value.toUpperCase())} /></label>
            <label className="mr-check"><Checkbox checked={form.tou} onChange={(value) => set("tou", value)} /> {t("ใช้อัตรา TOU (Peak จ.–ศ. 09:00–22:00)")}</label>
            {num("ratePeak", form.tou ? t("อัตรา Peak (ต่อ kWh)") : t("อัตราค่าไฟ (ต่อ kWh)"))}
            {form.tou && num("rateOffPeak", t("อัตรา Off-peak (ต่อ kWh)"))}
            {num("ftRate", t("ค่า Ft (ต่อ kWh)"))}
            {num("discountPct", t("ส่วนลด (%)"), "0.01")}
            {num("vatPct", "VAT (%)", "0.01")}
            <label className="mr-field">{t("ผู้ขายไฟ (หัวบิล)")}<TextInput className={inputClass} value={form.sellerName} maxLength={200} onChange={(event) => set("sellerName", event.target.value)} /></label>
            <label className="mr-field">{t("ผู้ซื้อไฟ")}<TextInput className={inputClass} value={form.buyerName} maxLength={200} onChange={(event) => set("buyerName", event.target.value)} /></label>
            <label className="mr-field">{t("เลขที่สัญญา")}<TextInput className={inputClass} value={form.contractNo} maxLength={100} onChange={(event) => set("contractNo", event.target.value)} /></label>
            <label className="mr-field wide">{t("ที่อยู่ผู้ซื้อ")}<TextInput className={inputClass} value={form.buyerAddress} maxLength={500} onChange={(event) => set("buyerAddress", event.target.value)} /></label>
          </div>
          <div className="mr-dialog-actions">
            <Button variant="secondary" onClick={onClose} disabled={pending}>{t("ยกเลิก")}</Button>
            <Button onClick={() => void save()} disabled={pending}>{t("บันทึก")}</Button>
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
