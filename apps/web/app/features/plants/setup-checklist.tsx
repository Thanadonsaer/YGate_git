"use client";

import { Check, ChevronDown, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { apiJson } from "../../lib/api";
import { t } from "../../lib/i18n";
import type { Plant } from "../../lib/types";

type PlantSetup = {
  plantId: string; gateway: boolean; deviceModels: boolean; roles: boolean; capacity: boolean; energyFlow: boolean; alarmRule: boolean;
  devices: number; missingRoleModels: { id: string; name: string }[];
};
type Step = { key: keyof Pick<PlantSetup, "gateway" | "deviceModels" | "roles" | "capacity" | "energyFlow" | "alarmRule">; label: string; href: (item: PlantSetup) => string };

// Setup order; each missing step links to the page that fixes it.
const STEPS: Step[] = [
  { key: "gateway", label: t("ผูก Gateway"), href: () => "/middlewares" },
  { key: "deviceModels", label: t("Device มี Model ครบ"), href: () => "/plants" },
  { key: "roles", label: t("Model มี Register roles"), href: (item) => (item.missingRoleModels[0] ? `/register-metadata?model=${encodeURIComponent(item.missingRoleModels[0].id)}` : "/register-metadata") },
  { key: "capacity", label: t("กรอก kWp"), href: () => "/plants" },
  { key: "energyFlow", label: t("ตั้งค่า Energy flow"), href: (item) => `/sites/${encodeURIComponent(item.plantId)}` },
  { key: "alarmRule", label: t("มี Alarm rule"), href: () => "/alarms" },
];

/** Per-plant setup progress for Plant & Asset Manager (spec D). */
export function SetupChecklist() {
  const [items, setItems] = useState<PlantSetup[] | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [showAll, setShowAll] = useState(false);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    void apiJson<PlantSetup[]>("/api/v1/plants/setup-checklist").then(setItems).catch(() => setItems([]));
    void apiJson<Plant[]>("/api/v1/plants").then((plants) => setNames(Object.fromEntries(plants.map((plant) => [plant.id, plant.name])))).catch(() => undefined);
  }, []);

  const rows = useMemo(() => (items ?? []).map((item) => ({ item, done: STEPS.filter((step) => item[step.key]).length })).sort((a, b) => a.done - b.done), [items]);
  if (!items || items.length === 0) return null;
  const incomplete = rows.filter((row) => row.done < STEPS.length);
  const shown = showAll ? rows : incomplete;

  return (
    <section className="card setup-card" aria-labelledby="setup-title">
      <div className="card-head">
        <button type="button" className="setup-toggle" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          <ChevronDown size={16} aria-hidden className={open ? undefined : "collapsed"} />
          <h2 id="setup-title">{t("ความพร้อมของ Plant")}</h2>
          <span className="header-meta">{incomplete.length === 0 ? t("ตั้งค่าครบทุก Plant แล้ว") : t("{0} จาก {1} Plant ยังตั้งค่าไม่ครบ", [incomplete.length, rows.length])}</span>
        </button>
        {open && <button type="button" className="text-link" onClick={() => setShowAll((v) => !v)}>{showAll ? t("เฉพาะที่ยังไม่ครบ") : t("แสดงทั้งหมด")}</button>}
      </div>
      {open && (
        <div className="table-wrap">
          <table className="simple-table setup-table">
            <thead><tr><th>Plant</th><th>{t("ความคืบหน้า")}</th><th>{t("ที่ยังขาด")}</th></tr></thead>
            <tbody>
              {shown.map(({ item, done }) => (
                <tr key={item.plantId}>
                  <td><strong>{names[item.plantId] ?? item.plantId.slice(0, 8)}</strong><span className="sub">{t("{0} device", [item.devices])}</span></td>
                  <td><div className="pf-yield"><div className="pf-bar"><i className={done === STEPS.length ? "ok" : done >= 4 ? "warn" : "bad"} style={{ width: `${(done / STEPS.length) * 100}%` }} /></div><span>{Math.round((done / STEPS.length) * 100)}%</span></div></td>
                  <td>
                    <span className="setup-steps">
                      {STEPS.map((step) => item[step.key]
                        ? <span key={step.key} className="setup-step done" title={step.label}><Check size={12} aria-hidden />{step.label}</span>
                        : <Link key={step.key} className="setup-step" href={step.href(item)} title={step.key === "roles" ? item.missingRoleModels.map((model) => model.name).join(", ") : undefined}><X size={12} aria-hidden />{step.label}</Link>)}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
