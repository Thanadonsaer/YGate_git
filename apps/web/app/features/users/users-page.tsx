"use client";

import { CheckCircle2, KeyRound, Pencil, Plus, RefreshCw, RotateCcw, Save, Trash2, UserX } from "lucide-react";
import { Checkbox, FormMessage, PasswordInput, StatusTag, TextInput } from "../../components/ui/form";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { apiJson, errorMessage, formatDate } from "../../lib/api";
import type { ManagedUser, Organization, Role } from "../../lib/types";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogBody } from "../../components/ui/dialog";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "../../components/ui/select";
import { toast } from "../../components/ui/sonner";
import { Button } from "../../components/ui/button";
import { DataTable, TableColumn } from "../../components/ui/data-table";
import { usePlatformSession } from "../../components/platform-shell";
import { can } from "../../lib/permissions";
import { t } from "../../lib/i18n";


export function UsersPage({ currentUserId, defaultOrganizationId }: { currentUserId: string; defaultOrganizationId?: string }) {
  const { user: currentUser } = usePlatformSession();
  const [users, setUsers] = useState<ManagedUser[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<ManagedUser | "create" | null>(null);
  const [resetTarget, setResetTarget] = useState<ManagedUser | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const messages = { 403: t("บัญชีนี้ไม่มีสิทธิ์จัดการผู้ใช้"), default: t("ไม่สามารถโหลดข้อมูลผู้ใช้ได้") };
      const [users, roles, organizations] = await Promise.all([
        apiJson<ManagedUser[]>("/api/v1/admin/users", { messages }),
        apiJson<Role[]>("/api/v1/admin/roles", { messages }),
        apiJson<Organization[]>("/api/v1/admin/organizations").catch(() => []),
      ]);
      setUsers(users);
      setRoles(roles);
      setOrganizations(organizations);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void loadUsers(); }, [loadUsers]);

  async function setUserActive(target: ManagedUser, isActive: boolean) {
    if (!isActive && !window.confirm(t("ปิดใช้งาน “{0}” และ revoke ทุก session?", [target.email]))) return;
    try {
      await apiJson(`/api/v1/admin/users/${encodeURIComponent(target.id)}/status`, {
        method: "POST",
        body: { isActive },
        messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์เปลี่ยนสถานะผู้ใช้"), 400: t("ต้องยืนยันอีเมลและกำหนด Role ก่อนเปิดใช้งาน User"), default: t("ไม่สามารถเปลี่ยนสถานะผู้ใช้ได้") },
      });
    } catch (cause) { setError(errorMessage(cause)); return; }
    toast.success(isActive ? t("เปิดใช้งาน {0} แล้ว", [target.displayName]) : t("ปิดใช้งาน {0} แล้ว", [target.displayName])); await loadUsers();
  }

  async function unlockUser(target: ManagedUser) {
    try {
      await apiJson(`/api/v1/admin/users/${encodeURIComponent(target.id)}/unlock`, { method: "POST", messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์ปลดล็อกผู้ใช้"), default: t("ไม่สามารถปลดล็อกผู้ใช้ได้") } });
    } catch (cause) { setError(errorMessage(cause)); return; }
    toast.success(t("ปลดล็อก {0} แล้ว", [target.displayName])); await loadUsers();
  }

  async function hardDeleteUser(target: ManagedUser) {
    const expected = "DELETE";
    if (window.prompt(t("ลบ User และข้อมูลที่เป็นเจ้าของแบบถาวร\nพิมพ์ {0} เพื่อยืนยัน", [expected])) !== expected) return;
    try {
      await apiJson(`/api/v1/admin/users/${encodeURIComponent(target.id)}`, {
        method: "DELETE",
        headers: { "X-Hard-Delete-Confirm": expected },
        messages: { 403: t("เฉพาะ Platform Admin ที่มีสิทธิ์ Hard Delete"), 400: t("ไม่สามารถลบตัวเองหรือ Platform Admin คนสุดท้ายได้"), default: t("ไม่สามารถ Hard Delete User ได้") },
      });
    } catch (cause) { setError(errorMessage(cause)); return; }
    await loadUsers();
  }

  const canCreate = can(currentUser, "user", "create") && can(currentUser, "role", "assign");
  const canEdit = can(currentUser, "user", "update") && can(currentUser, "role", "assign");
  const canHardDelete = can(currentUser, "user", "hard_delete");

  return <div className="content users-content">
    <div className="section-heading">
      <div><p>Access management</p><h2>{t("ผู้ใช้ในระบบ")}</h2></div>
      <div className="heading-actions">
        <Button variant="icon" onClick={() => void loadUsers()} title={t("รีเฟรช")} aria-label={t("รีเฟรชรายการผู้ใช้")}><RefreshCw size={18} /></Button>
        {canCreate && <Button compact onClick={() => setEditor("create")}><Plus size={18} /> {t("เพิ่มผู้ใช้")}</Button>}
      </div>
    </div>
    {error && <FormMessage>{error}</FormMessage>}
    {loading ? (
      <div className="table-state">{t("กำลังโหลดข้อมูลผู้ใช้")}</div>
    ) : (
      <DataTable value={users} dataKey="id" aria-label={t("ผู้ใช้")} paginator rows={20} emptyMessage={<div className="table-state">{error ? "" : t("ยังไม่มีผู้ใช้ในขอบเขตที่คุณเข้าถึงได้")}</div>}>
        <TableColumn field="displayName" header={t("ผู้ใช้")} sortable body={(item: ManagedUser) => (
          <div className="grid gap-1"><strong>{item.displayName}</strong><small className="block text-[11px] text-ink-soft">{item.email}{item.username ? ` · ${item.username}` : ""}</small></div>
        )} />
        <TableColumn field="organizationName" header={t("องค์กร")} sortable body={(item: ManagedUser) => (
          <div className="grid gap-1"><span>{item.organizationName}</span><small className="block text-[11px] text-ink-soft">{item.organizationId}</small></div>
        )} />
        <TableColumn header="Role" body={(item: ManagedUser) => (
          <div className="grid gap-1"><span>{item.roles.join(", ") || "-"}</span><small className="block text-[11px] text-ink-soft">{t("Role กำหนดโดยผู้ดูแลระบบ")}</small></div>
        )} />
        <TableColumn header="Verified" body={(item: ManagedUser) => <StatusTag tone={item.emailVerifiedAt ? "active" : "revoked"}>{item.emailVerifiedAt ? `Verified ${formatDate(item.emailVerifiedAt)}` : t("ยังไม่ Verify")}</StatusTag>} />
        <TableColumn field="failedLoginCount" header="Login" sortable body={(item: ManagedUser) => (
          <div className="grid gap-1"><span>{item.failedLoginCount.toLocaleString()} failed</span><small className="block text-[11px] text-ink-soft">{item.lockedUntil ? `Locked ${formatDate(item.lockedUntil)}` : `Updated ${formatDate(item.updatedAt)}`}</small></div>
        )} />
        <TableColumn field="isActive" header={t("สถานะ")} sortable body={(item: ManagedUser) => (
          <StatusTag tone={item.isActive ? "active" : "revoked"}>{item.isActive ? t("ใช้งาน") : t("ปิดใช้งาน")}</StatusTag>
        )} />
        <TableColumn header="" body={(item: ManagedUser) => (
          <div className="row-actions">
            {canEdit && item.id !== currentUserId && <Button variant="icon" onClick={() => setEditor(item)} title={t("แก้ไข User/Role")} aria-label={t("แก้ไข {0}", [item.displayName])}><Pencil size={17} /></Button>}
            {can(currentUser, "user", "unlock") && <Button variant="icon" onClick={() => void unlockUser(item)} disabled={!item.lockedUntil && item.failedLoginCount === 0} title={t("ปลดล็อก")} aria-label={t("ปลดล็อก {0}", [item.displayName])}><RotateCcw size={17} /></Button>}
            {can(currentUser, "user", "reset_password") && item.id !== currentUserId && <Button variant="icon" onClick={() => setResetTarget(item)} title={t("ตั้งรหัสผ่านใหม่")} aria-label={t("ตั้งรหัสผ่านใหม่ให้ {0}", [item.displayName])}><KeyRound size={17} /></Button>}
            {can(currentUser, "user", "disable") && item.id !== currentUserId && <Button variant="icon" danger onClick={() => void setUserActive(item, !item.isActive)} title={item.isActive ? t("ปิดใช้งาน") : t("เปิดใช้งาน")} aria-label={item.isActive ? t("ปิดใช้งาน {0}", [item.displayName]) : t("เปิดใช้งาน {0}", [item.displayName])}>{item.isActive ? <UserX size={17} /> : <CheckCircle2 size={17} />}</Button>}
            {canHardDelete && <Button variant="icon" danger onClick={() => void hardDeleteUser(item)} disabled={item.id === currentUserId} title="Hard Delete" aria-label={`Hard Delete ${item.displayName}`}><Trash2 size={17} /></Button>}
          </div>
        )} />
      </DataTable>
    )}
    {editor && <UserEditor user={editor === "create" ? undefined : editor} roles={roles} organizations={organizations} defaultOrganizationId={defaultOrganizationId} sessionOrganizationName={currentUser.organizationName} onClose={() => setEditor(null)} onSaved={() => { setEditor(null); void loadUsers(); }} />}
    {resetTarget && <PasswordResetDialog user={resetTarget} onClose={() => setResetTarget(null)} onSaved={() => { setResetTarget(null); void loadUsers(); }} />}
  </div>;
}

function UserEditor({ user, roles, organizations, defaultOrganizationId, sessionOrganizationName, onClose, onSaved }: { user?: ManagedUser; roles: Role[]; organizations: Organization[]; defaultOrganizationId?: string; sessionOrganizationName?: string; onClose: () => void; onSaved: () => void }) {
  const [email, setEmail] = useState(user?.email ?? "");
  const [username, setUsername] = useState(user?.username ?? "");
  const [displayName, setDisplayName] = useState(user?.displayName ?? "");
  const [password, setPassword] = useState("");
  const [organizationId, setOrganizationId] = useState(user?.organizationId ?? defaultOrganizationId ?? "");
  const [roleId, setRoleId] = useState(roles.find((role) => user?.roles.includes(role.name))?.id ?? (user ? "" : roles[0]?.id ?? ""));
  const [isActive, setIsActive] = useState(user?.isActive ?? true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user && !roleId && roles[0]) setRoleId(roles[0].id);
  }, [roleId, roles, user]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      if (!organizationId || !roleId) throw new Error(t("กรุณาระบุ Organization ID และ Role"));
      await apiJson(user ? `/api/v1/admin/users/${encodeURIComponent(user.id)}` : "/api/v1/admin/users", {
        method: user ? "PUT" : "POST",
        body: user ? { organizationId, email, username, displayName, roleId, isActive } : { organizationId, email, username, displayName, password, roleId },
        messages: { 409: t("อีเมลหรือ username นี้มีอยู่แล้ว"), 403: t("บัญชีนี้ไม่มีสิทธิ์จัดการ User/Role"), default: t("ไม่สามารถบันทึกผู้ใช้ได้") },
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
          <div><DialogDescription>User management</DialogDescription><DialogTitle>{user ? t("แก้ไขผู้ใช้") : t("เพิ่มผู้ใช้")}</DialogTitle></div>
        </DialogHeader>
        <DialogBody>
          <form className="plant-editor-form" onSubmit={submit}>
            <label>{t("อีเมล")}<TextInput type="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={320} required /></label>
            <label>Username<TextInput value={username} onChange={(event) => setUsername(event.target.value)} maxLength={100} /></label>
            <label className="full-field">{t("ชื่อแสดงผล")}<TextInput value={displayName} onChange={(event) => setDisplayName(event.target.value)} maxLength={200} required /></label>
            <label>Organization
              {/* Without organization:read the list comes back empty, so there is
                  nothing to choose between -- show the signed-in organization by
                  name and keep its id in the payload, rather than asking someone
                  to confirm a raw UUID they cannot change anyway. */}
              {organizations.length === 0 ? (
                <TextInput value={sessionOrganizationName || t("Organization ของคุณ")} readOnly />
              ) : (
                <Select value={organizationId} onValueChange={setOrganizationId}>
                  <SelectTrigger><SelectValue placeholder={t("เลือก Organization")} /></SelectTrigger>
                  <SelectContent>{organizations.map((organization) => <SelectItem key={organization.id} value={organization.id}>{organization.name}</SelectItem>)}</SelectContent>
                </Select>
              )}
            </label>
            <label>Role
              <Select value={roleId} onValueChange={setRoleId}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>{roles.map((role) => <SelectItem key={role.id} value={role.id}>{role.name}</SelectItem>)}</SelectContent>
              </Select>
            </label>
            {!user && <label className="full-field">{t("รหัสผ่านเริ่มต้น")}<PasswordInput autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} maxLength={72} required /></label>}
            {user && <label className="toggle-field full-field"><Checkbox checked={isActive} onChange={setIsActive} /> {t("เปิดใช้งาน User")}</label>}
            {error && <FormMessage className="full-field">{error}</FormMessage>}
            <div className="editor-actions full-field"><Button type="button" variant="secondary" onClick={onClose} disabled={pending}>{t("ยกเลิก")}</Button><Button disabled={pending}><Save size={17} /> {pending ? t("กำลังบันทึก") : t("บันทึกผู้ใช้")}</Button></div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function PasswordResetDialog({ user, onClose, onSaved }: { user: ManagedUser; onClose: () => void; onSaved: () => void }) {
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    try {
      await apiJson(`/api/v1/admin/users/${encodeURIComponent(user.id)}/reset-password`, { method: "POST", body: { newPassword: password }, messages: { 403: t("บัญชีนี้ไม่มีสิทธิ์ Reset Password"), default: t("รหัสผ่านไม่ผ่าน policy หรือบันทึกไม่สำเร็จ") } });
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
          <div><DialogDescription>{user.email}</DialogDescription><DialogTitle>{t("ตั้งรหัสผ่านใหม่")}</DialogTitle></div>
        </DialogHeader>
        <DialogBody>
          <form className="plant-editor-form" onSubmit={submit}>
            <label className="full-field">{t("รหัสผ่านใหม่")}<PasswordInput autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={12} maxLength={72} required /></label>
            <p className="full-field text-xs text-ink-soft">{t("ทุก session และ reset token ของ User จะถูก revoke")}</p>
            {error && <FormMessage className="full-field">{error}</FormMessage>}
            <div className="editor-actions full-field"><Button type="button" variant="secondary" onClick={onClose} disabled={pending}>{t("ยกเลิก")}</Button><Button disabled={pending}><KeyRound size={17} /> {pending ? t("กำลังบันทึก") : t("ตั้งรหัสผ่าน")}</Button></div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
