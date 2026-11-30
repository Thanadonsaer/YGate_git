"use client";

import { RefreshCw, Trash2 } from "lucide-react";
import { FormMessage, StatusTag } from "../../components/ui/form";
import { useCallback, useEffect, useState } from "react";
import { toast } from "../../components/ui/sonner";
import { Button } from "../../components/ui/button";
import { DataTable, TableColumn } from "../../components/ui/data-table";
import { apiJson, errorMessage, formatDate } from "../../lib/api";
import type { Session } from "../../lib/types";
import { t } from "../../lib/i18n";


export function SessionsPage() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setSessions(await apiJson<Session[]>("/api/v1/auth/sessions", { messages: { default: t("ไม่สามารถโหลดเซสชันได้") } }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadSessions(); }, [loadSessions]);

  async function revokeSession(session: Session) {
    try {
      await apiJson(`/api/v1/auth/sessions/${encodeURIComponent(session.id)}`, { method: "DELETE", messages: { default: t("ไม่สามารถยกเลิกเซสชันได้") } });
    } catch (cause) { setError(errorMessage(cause)); return; }
    toast.success(t("ยกเลิกเซสชันแล้ว")); await loadSessions();
  }

  async function clearSessions() {
    const expected = "DELETE";
    if (window.prompt(t("พิมพ์ {0} เพื่อลบประวัติเซสชันทั้งหมด รวมถึงเซสชันนี้", [expected])) !== expected) return;
    try {
      await apiJson("/api/v1/auth/sessions", { method: "DELETE", headers: { "X-Hard-Delete-Confirm": expected }, messages: { default: t("ไม่สามารถ clear เซสชันได้") } });
    } catch (cause) { setError(errorMessage(cause)); return; }
    window.location.assign("/");
  }

  return (
    <div className="content sessions-content">
      <div className="section-heading">
        <div><p>{t("ความปลอดภัย")}</p><h2>{t("เซสชันที่เข้าสู่ระบบ")}</h2></div>
        <div className="heading-actions">
          <Button variant="icon" onClick={() => void loadSessions()} title={t("รีเฟรช")} aria-label={t("รีเฟรชรายการเซสชัน")}><RefreshCw size={18} /></Button>
          <Button variant="secondary" compact danger onClick={() => void clearSessions()}><Trash2 size={17} /> {t("Clear ทั้งหมด")}</Button>
        </div>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      <DataTable value={sessions} dataKey="id" aria-label={t("เซสชัน")} emptyMessage={<div className="table-state">{!loading && !error ? t("ไม่พบเซสชัน") : ""}</div>}>
        <TableColumn field="userAgent" header={t("อุปกรณ์")} sortable body={(session: Session) => (
          <div className="grid gap-1"><strong>{session.userAgent || "Unknown client"}</strong><small className="block text-[11px] text-ink-soft">{session.clientIp || t("ไม่ระบุ IP")}</small></div>
        )} />
        <TableColumn field="lastSeenAt" header={t("ใช้งานล่าสุด")} sortable body={(session: Session) => (
          <div className="grid gap-1"><span>{formatDate(session.lastSeenAt)}</span><small className="block text-[11px] text-ink-soft">{t("สร้างเมื่อ")} {formatDate(session.createdAt)}</small></div>
        )} />
        <TableColumn header={t("สถานะ")} body={(session: Session) => (
          session.revokedAt ? <StatusTag tone="revoked">{t("ยกเลิกแล้ว")}</StatusTag> : session.current ? <StatusTag tone="current">{t("เซสชันนี้")}</StatusTag> : <StatusTag tone="active">{t("ใช้งานอยู่")}</StatusTag>
        )} />
        <TableColumn header="" body={(session: Session) => (
          <Button variant="icon" danger disabled={Boolean(session.revokedAt)} onClick={() => void revokeSession(session)} title={t("ยกเลิกเซสชัน")} aria-label={t("ยกเลิกเซสชัน")}><Trash2 size={17} /></Button>
        )} />
      </DataTable>
      {loading && <div className="table-state">{t("กำลังโหลดเซสชัน")}</div>}
    </div>
  );
}
