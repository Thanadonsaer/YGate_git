"use client";

import { AlertTriangle, Bell, CircleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { apiJson } from "../lib/api";
import { t } from "../lib/i18n";
import { describeSignal } from "../lib/portfolio";
import type { HealthSignal, HealthSignalList } from "../lib/types";

/**
 * Topbar ALARM bell: communication lost, low performance, inverter faults and
 * open alarm events across every plant the user can read. Sits in the topbar
 * so it is visible from every page, not only the Portfolio Summary.
 */
export function HealthBell({ onOpen, onNavigate }: { onOpen: (menu: HTMLDetailsElement) => void; onNavigate: () => void }) {
  const [signals, setSignals] = useState<HealthSignal[] | null>(null);

  useEffect(() => {
    let alive = true;
    // A failed poll keeps the last list rather than flashing an error in the topbar.
    const load = () => apiJson<HealthSignalList>("/api/v1/health-signals").then((list) => { if (alive) setSignals(list.signals); }).catch(() => undefined);
    void load();
    const timer = window.setInterval(load, 60000);
    return () => { alive = false; window.clearInterval(timer); };
  }, []);

  const count = signals?.length ?? 0;
  const danger = signals?.some((signal) => signal.severity === "danger") ?? false;
  return (
    <details className="user-menu health-bell" onToggle={(event) => { if (event.currentTarget.open) onOpen(event.currentTarget); }}>
      <summary aria-label={t("ALARM ({0} รายการ)", [count])} title="ALARM">
        <Bell size={18} />
        {count > 0 && <span className={`bell-badge${danger ? " danger" : ""}`}>{count > 99 ? "99+" : count}</span>}
      </summary>
      <div className="menu-panel bell-panel">
        <div className="menu-head"><strong>ALARM</strong><small>{signals == null ? t("กำลังโหลด…") : t("{0} รายการที่ต้องดู", [count])}</small></div>
        {signals?.length === 0 && <p className="bell-empty">{t("ไม่มีรายการที่ต้องดูตอนนี้")}</p>}
        <div className="bell-list">
          {signals?.map((signal) => {
            const { title, detail, href } = describeSignal(signal);
            return (
              <Link key={`${signal.kind}-${signal.severity}-${signal.plantId}`} href={href} className={`bell-item ${signal.severity}`} onClick={onNavigate}>
                {signal.severity === "danger" ? <CircleAlert size={16} aria-hidden /> : <AlertTriangle size={16} aria-hidden />}
                <span><b>{title}</b><small>{detail}</small></span>
              </Link>
            );
          })}
        </div>
        <Link className="nav-item bell-all" href="/alarms" onClick={onNavigate}>{t("ดูทั้งหมดใน Alarms & Event Logbook")}</Link>
      </div>
    </details>
  );
}
