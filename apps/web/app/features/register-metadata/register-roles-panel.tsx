"use client";

import { Save } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../components/ui/button";
import { FormMessage } from "../../components/ui/form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../../components/ui/select";
import { toast } from "../../components/ui/sonner";
import { apiJson, csrfToken, errorMessage } from "../../lib/api";
import { t } from "../../lib/i18n";
import type { DeviceModelRegisterMetadata } from "../../lib/types";

const NONE = "__none";
const ROLE_HELP: Record<string, string> = {
  AC_POWER: t("กำลังไฟ AC ขณะนั้น (kW/W) ใช้คำนวณกำลังผลิตและพลังงานเมื่อไม่มี yield"),
  DAILY_YIELD: t("พลังงานสะสมของวันนี้ (kWh) รีเซ็ตทุกวัน"),
  TOTAL_YIELD: t("พลังงานสะสมตลอดอายุ (kWh) แม่นที่สุดสำหรับพลังงานรายชั่วโมง"),
  RATED_POWER: t("กำลังพิกัด Pmax ใช้แทน kWp เมื่อ Plant ยังไม่กรอก"),
  DEVICE_STATUS: t("สถานะการทำงานของ inverter"),
  FAULT_CODE: t("รหัส fault (≠ 0 = มีปัญหา) ใช้แจ้งเตือนในกระดิ่ง"),
};
type RolesResponse = { roles: Record<string, string>; available: string[] };

/**
 * Register roles tell the portfolio rollup which address means AC power,
 * daily/total yield, Pmax... Without AC_POWER and a yield role a model's
 * devices count as 0 kWh. Roles live on the register profile, so every model
 * sharing that profile gets them.
 */
export function RegisterRolesPanel({ modelId, items, canEdit }: { modelId: string; items: DeviceModelRegisterMetadata[]; canEdit: boolean }) {
  const [available, setAvailable] = useState<string[]>([]);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setError("");
    void apiJson<RolesResponse>(`/api/v1/device-models/${encodeURIComponent(modelId)}/register-roles`)
      .then((body) => { setAvailable(body.available); setRoles(body.roles); setSaved(body.roles); })
      .catch((cause: unknown) => setError(errorMessage(cause)));
  }, [modelId]);

  const dirty = JSON.stringify(roles) !== JSON.stringify(saved);
  const missing = !roles.AC_POWER || !(roles.DAILY_YIELD || roles.TOTAL_YIELD);

  async function save() {
    setPending(true);
    try {
      const body = await apiJson<RolesResponse>(`/api/v1/device-models/${encodeURIComponent(modelId)}/register-roles`, {
        method: "PUT", headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken() }, body: JSON.stringify({ roles }),
        messages: { default: t("บันทึก Register roles ไม่สำเร็จ") },
      });
      setRoles(body.roles);
      setSaved(body.roles);
      setError("");
      toast.success(t("บันทึก Register roles แล้ว ระบบกำลังคำนวณพลังงานย้อนหลัง 8 วันใหม่"));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="card roles-card" aria-labelledby="roles-title">
      <div className="card-head">
        <div>
          <h2 id="roles-title">Register roles</h2>
          <span className="header-meta">{t("บอกระบบว่า address ไหนคือกำลังไฟ/พลังงาน เพื่อใช้ใน Portfolio, Forecast และ Report (ใช้ร่วมกันทุก Model ใน Profile เดียวกัน)")}</span>
        </div>
        {canEdit && <Button type="button" onClick={() => void save()} disabled={!dirty || pending}><Save size={16} /> {t("บันทึก")}</Button>}
      </div>
      <div className="card-body">
        {error && <FormMessage>{error}</FormMessage>}
        {missing && <FormMessage severity="warn">{t("ยังขาด AC_POWER หรือ DAILY_YIELD/TOTAL_YIELD: device ของ Model นี้จะนับพลังงานเป็น 0 kWh")}</FormMessage>}
        <div className="roles-grid">
          {available.map((role) => (
            <label key={role} className="roles-row">
              <span><strong>{role}</strong><small>{ROLE_HELP[role]}</small></span>
              <Select value={roles[role] || NONE} onValueChange={(key) => setRoles((current) => { const next = { ...current }; if (key === NONE) delete next[role]; else next[role] = key; return next; })} disabled={!canEdit}>
                <SelectTrigger aria-label={role}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("— ไม่ใช้ —")}</SelectItem>
                  {items.map((item) => <SelectItem key={item.addressKey} value={item.addressKey}>{item.addressKey} · {item.displayName}{item.unit ? ` (${item.unit})` : ""}</SelectItem>)}
                </SelectContent>
              </Select>
            </label>
          ))}
        </div>
      </div>
    </section>
  );
}
