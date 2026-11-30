"use client";

import { Pencil, Plus, RefreshCw } from "lucide-react";
import { Checkbox, FormMessage, StatusTag, TextInput } from "../../components/ui/form";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { apiJson, errorMessage, formatDate } from "../../lib/api";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody } from "../../components/ui/dialog";
import { toast } from "../../components/ui/sonner";
import { Button } from "../../components/ui/button";
import { DataTable, TableColumn } from "../../components/ui/data-table";
import { usePlatformSession } from "../../components/platform-shell";
import { can } from "../../lib/permissions";
import type { Organization } from "../../lib/types";
import { t } from "../../lib/i18n";


export function OrganizationsPage() {
  const { user } = usePlatformSession();
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<Organization | "create" | null>(null);

  const loadOrganizations = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setOrganizations(await apiJson<Organization[]>("/api/v1/admin/organizations", { messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์ดูข้อมูล Organization"), default: t("ไม่สามารถโหลดข้อมูล Organization ได้") } }));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadOrganizations(); }, [loadOrganizations]);

  return (
    <div className="content plants-content">
      <div className="section-heading">
        <div><p>Tenant management</p><h2>{t("Organization ทั้งหมด")}</h2></div>
        <div className="heading-actions">
          <Button variant="icon" onClick={() => void loadOrganizations()} title={t("รีเฟรช")} aria-label={t("รีเฟรชรายการ Organization")}><RefreshCw size={18} /></Button>
          {can(user, "organization", "create") && <Button compact onClick={() => setEditor("create")}><Plus size={18} /> {t("เพิ่ม Organization")}</Button>}
        </div>
      </div>
      {error && <FormMessage>{error}</FormMessage>}
      {loading ? (
        <div className="table-state">{t("กำลังโหลดข้อมูล")}</div>
      ) : (
        <DataTable value={organizations} dataKey="id" aria-label="Organization" emptyMessage={<div className="table-state">{error ? "" : t("ยังไม่มี Organization ในขอบเขตที่คุณเข้าถึงได้")}</div>}>
          <TableColumn field="name" header="Organization" sortable body={(organization: Organization) => (
            <div className="grid gap-1"><strong>{organization.name}</strong><small className="block text-[11px] text-ink-soft">{organization.id}</small></div>
          )} />
          <TableColumn field="code" header={t("รหัส")} sortable body={(organization: Organization) => <span>{organization.code}</span>} />
          <TableColumn field="isActive" header={t("สถานะ")} sortable body={(organization: Organization) => (
            <StatusTag tone={organization.isActive ? "active" : "revoked"}>{organization.isActive ? t("ใช้งาน") : t("ปิดใช้งาน")}</StatusTag>
          )} />
          <TableColumn field="updatedAt" header={t("อัปเดตล่าสุด")} sortable body={(organization: Organization) => <span>{formatDate(organization.updatedAt)}</span>} />
          <TableColumn header="" body={(organization: Organization) => (
            <div className="row-actions">
              {can(user, "organization", "update") && <Button variant="icon" onClick={() => setEditor(organization)} title={t("แก้ไข Organization")} aria-label={t("แก้ไข {0}", [organization.name])}><Pencil size={17} /></Button>}
            </div>
          )} />
        </DataTable>
      )}
      {editor && (
        <OrganizationEditor
          organization={editor === "create" ? undefined : editor}
          onClose={() => setEditor(null)}
          onSaved={() => { setEditor(null); void loadOrganizations(); }}
        />
      )}
    </div>
  );
}

function OrganizationEditor({ organization, onClose, onSaved }: { organization?: Organization; onClose: () => void; onSaved: () => void }) {
  const [code, setCode] = useState(organization?.code ?? "");
  const [name, setName] = useState(organization?.name ?? "");
  const [isActive, setIsActive] = useState(organization?.isActive ?? true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await apiJson(organization ? `/api/v1/admin/organizations/${encodeURIComponent(organization.id)}` : "/api/v1/admin/organizations", {
        method: organization ? "PUT" : "POST",
        body: { code, name, isActive },
        messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์บันทึก Organization นี้"), 409: t("รหัส Organization นี้ถูกใช้งานแล้ว"), default: t("ข้อมูลไม่ถูกต้องหรือไม่สามารถบันทึกได้") },
      });
      toast.success(organization ? t("บันทึก \"{0}\" แล้ว", [name]) : t("เพิ่ม \"{0}\" แล้ว", [name]));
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
          <div>
            <DialogDescription>Tenant management</DialogDescription>
            <DialogTitle>{organization ? t("แก้ไข Organization") : t("เพิ่ม Organization")}</DialogTitle>
          </div>
        </DialogHeader>
        <DialogBody>
          <form className="plant-editor-form" onSubmit={submit}>
            <label>{t("รหัส Organization")}<TextInput autoFocus value={code} onChange={(event) => setCode(event.target.value)} maxLength={50} required /></label>
            <label>{t("ชื่อ Organization")}<TextInput value={name} onChange={(event) => setName(event.target.value)} maxLength={200} required /></label>
            {organization && (
              <label className="toggle-field full-field">
                <Checkbox checked={isActive} onChange={setIsActive} />
                <span>{t("เปิดใช้งาน Organization")}</span>
              </label>
            )}
            {error && <FormMessage className="full-field">{error}</FormMessage>}
            <div className="editor-actions full-field"><Button type="button" variant="secondary" onClick={onClose} disabled={pending}>{t("ยกเลิก")}</Button><Button disabled={pending}>{pending ? t("กำลังบันทึก") : t("บันทึก")}</Button></div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
