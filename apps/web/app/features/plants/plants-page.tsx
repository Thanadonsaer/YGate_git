"use client";

import Link from "next/link";
import {
  ArchiveX,
  ArrowLeft,
  Cpu,
  Download,
  Eye,
  MapPin,
  LayoutDashboard,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Wifi,
} from "lucide-react";
import {
  Checkbox,
  FormMessage,
  StatusTag,
  TextInput,
} from "../../components/ui/form";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  api,
  apiJson,
  errorMessage,
  assetURL,
  csrfToken,
  downloadBlob,
  formatDate,
} from "../../lib/api";
import { usePlantTelemetry } from "../../lib/realtime";
import type {
  Device,
  DeviceModelOption,
  LatestTelemetry,
  Organization,
  Plant,
  AlarmNotifyRole,
} from "../../lib/types";
import {
  formatPoint,
  loadRegisterCatalog,
  type PointMeta,
} from "../../lib/telemetry-history";
import { DeviceHistoryChart } from "./device-history-chart";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogBody,
} from "../../components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "../../components/ui/select";
import { toast } from "../../components/ui/sonner";
import { Button } from "../../components/ui/button";
import { DataTable, TableColumn } from "../../components/ui/data-table";
import { usePlatformSession } from "../../components/platform-shell";
import { can, isSystemAdmin } from "../../lib/permissions";
import { t } from "../../lib/i18n";

export function PlantsPage({
  defaultOrganizationId,
}: {
  defaultOrganizationId?: string;
}) {
  const { user } = usePlatformSession();
  const [plants, setPlants] = useState<Plant[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<Plant | "create" | null>(null);
  const [selectedPlant, setSelectedPlant] = useState<Plant | null>(null);
  const [query, setQuery] = useState("");
  const [lifecycleFilter, setLifecycleFilter] = useState("ALL");

  const loadPlants = useCallback(async () => {
    setLoading(true);
    setError("");
    setPlants([]);
    try {
      setPlants(
        await apiJson<Plant[]>("/api/v1/plants", {
          messages: {
            403: t("บัญชีนี้ไม่มีสิทธิ์ดูข้อมูลโรงไฟฟ้า"),
            default: t("ไม่สามารถโหลดข้อมูลโรงไฟฟ้าได้"),
          },
        }),
      );
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlants();
  }, [loadPlants]);

  useEffect(() => {
    void apiJson<Organization[]>("/api/v1/admin/organizations")
      .then(setOrganizations)
      .catch(() => undefined);
  }, []);

  // Deep-link from Site Map ("ดูรายละเอียดโรงไฟฟ้า" -> /plants?open=<id>) straight
  // into that plant's device management view once the list has loaded.
  useEffect(() => {
    if (plants.length === 0) return;
    const openId = new URLSearchParams(window.location.search).get("open");
    if (!openId) return;
    const match = plants.find((plant) => plant.id === openId);
    if (match) setSelectedPlant(match);
    window.history.replaceState(null, "", window.location.pathname);
  }, [plants]);

  async function decommissionPlant(plant: Plant) {
    if (
      !window.confirm(
        t("ปิดใช้งานโรงไฟฟ้า “{0}”? ข้อมูลเดิมจะยังอยู่ แต่ Middleware จะส่งข้อมูลเข้า Plant นี้ไม่ได้", [plant.name]),
      )
    )
      return;
    try {
      await apiJson(`/api/v1/plants/${plant.id}`, {
        method: "PUT",
        body: {
          code: plant.code,
          name: plant.name,
          timezone: plant.timezone,
          latitude: plant.latitude,
          longitude: plant.longitude,
          installedDcKw: plant.installedDcKw,
          installedAcKw: plant.installedAcKw,
          lifecycleStatus: "OFFLINE",
          isActive: false,
        },
        messages: { default: t("ไม่สามารถปิดใช้งานโรงไฟฟ้าได้") },
      });
    } catch (cause) {
      setError(errorMessage(cause));
      return;
    }
    toast.success(t("ปิดใช้งานโรงไฟฟ้า \"{0}\" แล้ว", [plant.name]));
    void loadPlants();
  }

  async function hardDeletePlant(plant: Plant) {
    const expected = "DELETE";
    if (
      window.prompt(
        t("คำสั่งนี้จะลบ Plant, Device, Metadata และ normalized telemetry ถาวร\nพิมพ์ {0}", [expected]),
      ) !== expected
    )
      return;
    try {
      await apiJson(`/api/v1/plants/${encodeURIComponent(plant.id)}`, {
        method: "DELETE",
        headers: { "X-Hard-Delete-Confirm": expected },
        messages: {
          403: t("เฉพาะ Platform Admin เท่านั้นที่ลบ Plant ถาวรได้"),
          default: t("ไม่สามารถลบ Plant ถาวรได้"),
        },
      });
    } catch (cause) {
      setError(errorMessage(cause));
      return;
    }
    toast.success(t("ลบโรงไฟฟ้า \"{0}\" ถาวรแล้ว", [plant.name]));
    await loadPlants();
  }

  const importInputRef = useRef<HTMLInputElement>(null);

  async function exportAllCSV() {
    const response = await api("/api/v1/plants/export-all");
    if (!response.ok) {
      toast.error(t("ดาวน์โหลด CSV ไม่สำเร็จ"));
      return;
    }
    downloadBlob(await response.blob(), "plants-devices.csv");
  }

  async function exportOneCSV(plant: Plant) {
    const response = await api(
      `/api/v1/plants/${encodeURIComponent(plant.id)}/export`,
    );
    if (!response.ok) {
      toast.error(t("ดาวน์โหลด CSV ไม่สำเร็จ"));
      return;
    }
    downloadBlob(await response.blob(), `${plant.code}-devices.csv`);
  }

  async function downloadPlantTemplate() {
    const response = await api("/api/v1/plants/import-template");
    if (!response.ok) {
      toast.error(t("ดาวน์โหลด Template ไม่สำเร็จ"));
      return;
    }
    downloadBlob(await response.blob(), "plant-device-template.csv");
  }

  async function importPlantCSVFile(file: File) {
    const formData = new FormData();
    formData.append("file", file);
    try {
      const response = await api("/api/v1/plants/import", {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken() },
        body: formData,
      });
      if (!response.ok)
        throw new Error(t("Import CSV ไม่สำเร็จ — ตรวจรูปแบบไฟล์"));
      const result = (await response.json()) as {
        plantsCreated: number;
        plantsUpdated: number;
        devicesCreated: number;
        devicesUpdated: number;
        rowsSkipped: number;
        errors?: string[];
      };
      toast.success(
        t("Import สำเร็จ: Plant ใหม่ {0}, Plant อัปเดต {1}, Device ใหม่ {2}, Device อัปเดต {3}", [result.plantsCreated, result.plantsUpdated, result.devicesCreated, result.devicesUpdated]) +
          (result.rowsSkipped > 0
            ? t(", ข้าม {0} แถว ({1})", [result.rowsSkipped, (result.errors ?? []).slice(0, 2).join("; ")])
            : ""),
      );
      await loadPlants();
    } catch (cause) {
      toast.error(errorMessage(cause));
    }
  }

  if (selectedPlant) {
    return (
      <DeviceManagement
        plant={selectedPlant}
        onBack={() => setSelectedPlant(null)}
      />
    );
  }

  const normalizedQuery = query.trim().toLowerCase();
  const visiblePlants = normalizedQuery
    ? plants.filter(
        (plant) =>
          plant.name.toLowerCase().includes(normalizedQuery) ||
          plant.code.toLowerCase().includes(normalizedQuery) ||
          plant.organizationName.toLowerCase().includes(normalizedQuery),
      )
    : plants;
  const filteredPlants =
    lifecycleFilter === "ALL"
      ? visiblePlants
      : visiblePlants.filter(
          (plant) => plant.lifecycleStatus === lifecycleFilter,
        );

  return (
    <div className="content plants-content">
      <div className="section-heading">
        <div>
          <p>Plant registry</p>
          <h2>{t("โรงไฟฟ้าทั้งหมด")}</h2>
        </div>
        <div className="heading-actions">
          <Button
            variant="icon"
            onClick={() => void loadPlants()}
            title={t("รีเฟรช")}
            aria-label={t("รีเฟรชรายการโรงไฟฟ้า")}
          >
            <RefreshCw size={18} />
          </Button>
          {can(user, "plant", "update") && <Button
            variant="secondary"
            compact
            onClick={() => void exportAllCSV()}
            title={t("Export CSV (ทุกโรงไฟฟ้า)")}
          >
            <Download size={16} /> Export CSV
          </Button>}
          <Button
            variant="secondary"
            compact
            onClick={() => void downloadPlantTemplate()}
            title={t("ดาวน์โหลด Template เปล่า")}
          >
            Template
          </Button>
          {can(user, "plant", "update") && <>
            <Button
              variant="secondary"
              compact
              onClick={() => importInputRef.current?.click()}
              title={t("Import CSV (อัปเดตทับของเดิม)")}
            >
              <Upload size={16} /> Import CSV
            </Button>
            <input
              ref={importInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importPlantCSVFile(file);
                event.target.value = "";
              }}
            />
          </>}
          {can(user, "plant", "create") && <Button compact onClick={() => setEditor("create")}>
            <Plus size={18} /> {t("เพิ่มโรงไฟฟ้า")}
          </Button>}
        </div>
      </div>
      <div className="plant-search">
        <Search size={16} />
        <TextInput
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("ค้นหาโรงไฟฟ้า ด้วยชื่อ, รหัส หรือ องค์กร")}
          aria-label={t("ค้นหาโรงไฟฟ้า")}
        />
      </div>
      <Select value={lifecycleFilter} onValueChange={setLifecycleFilter}>
        <SelectTrigger className="min-w-44" aria-label={t("กรอง Lifecycle")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="ALL">{t("ทุก Lifecycle")}</SelectItem>
          <SelectItem value="IN_CONSTRUCTION">In Construction</SelectItem>
          <SelectItem value="OPERATIONAL">Operational</SelectItem>
          <SelectItem value="OFFLINE">Offline</SelectItem>
          <SelectItem value="RETIRED">Retired</SelectItem>
        </SelectContent>
      </Select>
      {error && <FormMessage>{error}</FormMessage>}
      {loading ? (
        <div className="table-state">{t("กำลังโหลดข้อมูล")}</div>
      ) : (
        <DataTable
          value={filteredPlants}
          dataKey="id"
          aria-label={t("โรงไฟฟ้า")}
          paginator
          rows={20}
          emptyMessage={
            <div className="table-state">
              {error
                ? ""
                : plants.length === 0
                  ? t("ยังไม่มีโรงไฟฟ้าในขอบเขตที่คุณเข้าถึงได้")
                  : t("ไม่พบโรงไฟฟ้าที่ตรงกับตัวกรอง")}
            </div>
          }
        >
          <TableColumn
            field="name"
            header={t("โรงไฟฟ้า")}
            sortable
            body={(plant: Plant) => (
              <div className="grid gap-1">
                <strong>{plant.name}</strong>
                <small className="flex items-center gap-1 text-[11px] text-ink-soft">
                  <MapPin size={13} /> {plant.code} · {plant.timezone}
                </small>
              </div>
            )}
          />
          <TableColumn
            field="organizationName"
            header={t("องค์กร")}
            sortable
            body={(plant: Plant) => (
              <div className="grid gap-1">
                <span>{plant.organizationName}</span>
                <small className="block text-[11px] text-ink-soft">
                  {plant.organizationId}
                </small>
              </div>
            )}
          />
          <TableColumn
            field="installedDcKw"
            header={t("กำลังติดตั้ง")}
            sortable
            body={(plant: Plant) => (
              <div className="grid gap-1">
                <span>
                  {plant.installedDcKw == null
                    ? "-"
                    : `${plant.installedDcKw.toLocaleString()} kWdc`}
                </span>
                <small className="block text-[11px] text-ink-soft">
                  {plant.installedAcKw == null
                    ? t("ไม่ระบุ AC")
                    : `${plant.installedAcKw.toLocaleString()} kWac`}
                </small>
              </div>
            )}
          />
          <TableColumn
            field="lifecycleStatus"
            header="Lifecycle"
            sortable
            body={(plant: Plant) => (
              <StatusTag
                tone={
                  plant.lifecycleStatus === "OPERATIONAL"
                    ? "active"
                    : plant.lifecycleStatus === "OFFLINE"
                      ? "offline"
                      : "degraded"
                }
              >
                {plant.lifecycleStatus.replace("_", " ")}
              </StatusTag>
            )}
          />
          <TableColumn
            field="isActive"
            header={t("สถานะ")}
            sortable
            body={(plant: Plant) => (
              <StatusTag tone={plant.isActive ? "active" : "revoked"}>
                {plant.isActive ? t("ใช้งาน") : t("ปิดใช้งาน")}
              </StatusTag>
            )}
          />
          <TableColumn
            header=""
            body={(plant: Plant) => (
              <div className="row-actions">
                <Link href={`/sites/${plant.id}`} className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-[var(--radius-sm)] text-ink-soft transition hover:bg-[var(--neutral-tint)] hover:text-ink" title={t("เปิด Site Dashboard")} aria-label={t("เปิด Site Dashboard ของ {0}", [plant.name])}>
                  <LayoutDashboard size={17} />
                </Link>
                <Button
                  variant="icon"
                  onClick={() => setSelectedPlant(plant)}
                  title={t("จัดการ Device")}
                  aria-label={t("จัดการ Device ใน {0}", [plant.name])}
                >
                  <Cpu size={17} />
                </Button>
                <Button
                  variant="icon"
                  onClick={() => void exportOneCSV(plant)}
                  title="Export CSV"
                  aria-label={t("Export CSV ของ {0}", [plant.name])}
                >
                  <Download size={17} />
                </Button>
                {can(user, "plant", "update") && <Button
                  variant="icon"
                  onClick={() => setEditor(plant)}
                  title={t("แก้ไขโรงไฟฟ้า")}
                  aria-label={t("แก้ไข {0}", [plant.name])}
                >
                  <Pencil size={17} />
                </Button>}
                {plant.isActive && can(user, "plant", "update") && (
                  <Button
                    variant="icon"
                    onClick={() => void decommissionPlant(plant)}
                    title={t("ปิดใช้งาน")}
                    aria-label={t("ปิดใช้งาน {0}", [plant.name])}
                  >
                    <ArchiveX size={17} />
                  </Button>
                )}
                {can(user, "plant", "hard_delete") && <Button
                  variant="icon"
                  danger
                  onClick={() => void hardDeletePlant(plant)}
                  title={t("ลบถาวร (Platform Admin)")}
                  aria-label={t("ลบ {0} ถาวร", [plant.name])}
                >
                  <Trash2 size={17} />
                </Button>}
              </div>
            )}
          />
        </DataTable>
      )}
      {editor && (
        <PlantEditor
          plant={editor === "create" ? undefined : editor}
          defaultOrganizationId={defaultOrganizationId}
          organizations={organizations}
          canChooseOrganization={isSystemAdmin(user)}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            void loadPlants();
          }}
        />
      )}
    </div>
  );
}

function DeviceManagement({
  plant,
  onBack,
}: {
  plant: Plant;
  onBack: () => void;
}) {
  const { user } = usePlatformSession();
  const canCreateDevice = can(user, "device", "create");
  const canUpdateDevice = can(user, "device", "update");
  const canHardDeleteDevice = can(user, "device", "hard_delete");
  const {
    devices,
    latestByDevice,
    loading,
    error: loadError,
    reload,
    liveState,
  } = usePlantTelemetry(plant.id);
  const [error, setError] = useState("");
  const [editor, setEditor] = useState<Device | "create" | null>(null);
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [testOutcomes, setTestOutcomes] = useState<
    Record<string, { pending: boolean }>
  >({});
  const [testReadResult, setTestReadResult] = useState<{
    device: Device;
    dataItemMap: Record<string, number>;
    displayItemMap?: Record<string, string>;
    collectTime?: number;
  } | null>(null);

  function loadDevices() {
    setError("");
    reload();
  }

  async function decommissionDevice(device: Device) {
    if (
      !window.confirm(
        t("ปิดใช้งาน Device “{0}”? ข้อมูล telemetry เดิมจะยังคงอยู่", [device.name]),
      )
    )
      return;
    try {
      await apiJson(`/api/v1/plants/${plant.id}/devices/${device.id}`, {
        method: "PUT",
        body: {
          name: device.name,
          deviceModelId: device.deviceModelId,
          modbusHost: device.modbusHost ?? "",
          modbusPort: device.modbusPort ?? null,
          modbusUnitId: device.modbusUnitId,
          isActive: false,
        },
        messages: { default: t("ไม่สามารถปิดใช้งาน Device ได้") },
      });
    } catch (cause) {
      setError(errorMessage(cause));
      return;
    }
    toast.success(t("ปิดใช้งาน Device \"{0}\" แล้ว", [device.name]));
    loadDevices();
  }

  async function hardDeleteDevice(device: Device) {
    const expected = "DELETE";
    if (
      window.prompt(
        t("คำสั่งนี้จะลบ Device, Metadata และ normalized telemetry ถาวร\nพิมพ์ {0}", [expected]),
      ) !== expected
    )
      return;
    try {
      await apiJson(
        `/api/v1/plants/${encodeURIComponent(plant.id)}/devices/${encodeURIComponent(device.id)}`,
        {
          method: "DELETE",
          headers: { "X-Hard-Delete-Confirm": expected },
          messages: {
            403: t("เฉพาะ Platform Admin เท่านั้นที่ลบ Device ถาวรได้"),
            default: t("ไม่สามารถลบ Device ถาวรได้"),
          },
        },
      );
    } catch (cause) {
      setError(errorMessage(cause));
      return;
    }
    toast.success(t("ลบ Device \"{0}\" ถาวรแล้ว", [device.name]));
    loadDevices();
  }

  async function runCommand(
    kind: "test-connection" | "test-read",
    device: Device,
  ) {
    setTestOutcomes((prev) => ({ ...prev, [device.id]: { pending: true } }));
    try {
      const data = await apiJson<{
        ok?: boolean;
        error?: string;
        data?: {
          reading?: {
            registerAddressMap?: Record<string, number>;
            dataItemMap?: Record<string, number>;
            displayItemMap?: Record<string, string>;
            collectTime?: number;
          };
        };
      }>(`/api/v1/plants/${plant.id}/devices/${device.id}/${kind}`, {
        method: "POST",
        messages: {
          503: t("ไม่มี Middleware ดูแล Plant นี้อยู่ หรือออฟไลน์อยู่"),
          504: t("Middleware ไม่ตอบสนองภายในเวลาที่กำหนด"),
          default: t("ทดสอบไม่สำเร็จ"),
        },
      });
      setTestOutcomes((prev) => ({ ...prev, [device.id]: { pending: false } }));
      if (data.ok === false) {
        toast.error(data.error || t("ทดสอบไม่สำเร็จ"));
        return;
      }
      if (kind === "test-connection") {
        toast.success(t("เชื่อมต่อสำเร็จ"));
        return;
      }
      // Show the actual register values read, not just a success toast --
      // "success" alone doesn't tell the user whether the values look right.
      // dataItemMap is the platform-decoded (scaled, enabled) view; an older
      // platform only returns the raw registers.
      const reading = data.data?.reading;
      const dataItemMap = reading?.dataItemMap ?? reading?.registerAddressMap ?? {};
      const count = Object.keys(dataItemMap).length;
      setTestReadResult({
        device,
        dataItemMap,
        displayItemMap: reading?.displayItemMap,
        collectTime: reading?.collectTime,
      });
      toast.success(
        count > 0
          ? t("อ่านค่าสำเร็จ ({0} ค่า)", [count])
          : t("อ่านค่าสำเร็จ แต่ไม่มีค่า Register กลับมา — เช็ก Register Metadata ของ Device Model นี้"),
      );
    } catch (cause) {
      const message = errorMessage(cause);
      setTestOutcomes((prev) => ({ ...prev, [device.id]: { pending: false } }));
      toast.error(message);
    }
  }

  const latestReadings = Object.values(latestByDevice);
  const lastObservedAt = latestReadings.reduce<string | undefined>(
    (latest, reading) =>
      !latest || reading.observedAt > latest ? reading.observedAt : latest,
    undefined,
  );

  if (selectedDevice) {
    return (
      <DeviceDetailView
        plant={plant}
        device={selectedDevice}
        reading={latestByDevice[selectedDevice.id]}
        onBack={() => setSelectedDevice(null)}
      />
    );
  }

  return (
    <div className="content devices-content">
      <div className="section-heading">
        <div className="registry-title">
          <Button
            variant="icon"
            onClick={onBack}
            title={t("กลับไปโรงไฟฟ้า")}
            aria-label={t("กลับไปโรงไฟฟ้า")}
          >
            <ArrowLeft size={18} />
          </Button>
          <div>
            <p>{plant.code}</p>
            <h2>{t("Device ใน")} {plant.name}</h2>
          </div>
        </div>
        <div className="row-actions">
          <span className={`live-chip ${liveState}`}>
            <Wifi size={15} />
            {liveState === "connected"
              ? "Live data"
              : liveState === "connecting"
                ? "Connecting"
                : "Offline"}
          </span>
          <Button
            variant="icon"
            onClick={() => void loadDevices()}
            title={t("รีเฟรช")}
            aria-label={t("รีเฟรชรายการ Device")}
          >
            <RefreshCw size={18} />
          </Button>
          {canCreateDevice && <Button compact onClick={() => setEditor("create")}>
            <Plus size={18} /> {t("เพิ่ม Device")}
          </Button>}
        </div>
      </div>
      {(error || loadError) && <FormMessage>{error || loadError}</FormMessage>}
      <section
        className="grid gap-px overflow-hidden rounded-md border border-line bg-[var(--neutral-tint)] sm:grid-cols-2 xl:grid-cols-4"
        aria-label="Plant summary"
      >
        <div className="bg-surface p-4">
          <small className="font-semibold text-ink-soft">Installed capacity</small>
          <strong className="mt-1 block text-xl text-ink">
            {plant.installedDcKw?.toLocaleString() ?? "-"} kWdc
          </strong>
          <span className="text-xs text-ink-soft">
            {plant.installedAcKw?.toLocaleString() ?? "-"} kWac
          </span>
        </div>
        <div className="bg-surface p-4">
          <small className="font-semibold text-ink-soft">Devices</small>
          <strong className="mt-1 block text-xl text-ink">
            {devices.length.toLocaleString()}
          </strong>
          <span className="text-xs text-ink-soft">
            {t("ใช้งาน")}{" "}
            {devices
              .filter((device) => device.isActive)
              .length.toLocaleString()}
          </span>
        </div>
        <div className="bg-surface p-4">
          <small className="font-semibold text-ink-soft">Reporting</small>
          <strong className="mt-1 block text-xl text-ink">
            {latestReadings.length.toLocaleString()}
          </strong>
          <span className="text-xs text-ink-soft">{t("Device ที่มีค่าล่าสุด")}</span>
        </div>
        <div className="bg-surface p-4">
          <small className="font-semibold text-ink-soft">Latest observed</small>
          <strong className="mt-1 block text-sm text-ink">
            {lastObservedAt ? formatDate(lastObservedAt) : t("ยังไม่มีข้อมูล")}
          </strong>
          <span className="text-xs text-ink-soft">
            Timezone: {plant.timezone}
          </span>
        </div>
      </section>
      {loading ? (
        <div className="table-state">{t("กำลังโหลดข้อมูล")}</div>
      ) : (
        <DataTable
          value={devices}
          dataKey="id"
          aria-label={t("Device ใน {0}", [plant.name])}
          paginator
          rows={20}
          emptyMessage={
            <div className="table-state">
              {error || loadError
                ? ""
                : t("ยังไม่มี Device กดเพิ่ม Device หรือให้ Middleware auto onboard เมื่อส่งข้อมูลเข้ามา")}
            </div>
          }
        >
          <TableColumn
            field="name"
            header="Device"
            sortable
            body={(device: Device) => (
              <div className="grid gap-1">
                <strong>{device.name}</strong>
                <small className="block text-[11px] text-ink-soft">
                  {device.externalId}
                </small>
              </div>
            )}
          />
          <TableColumn
            field="model"
            header={t("รุ่น")}
            sortable
            body={(device: Device) => (
              <div className="grid gap-1">
                <span>{device.model}</span>
                <small className="block text-[11px] text-ink-soft">
                  {device.manufacturer}
                </small>
              </div>
            )}
          />
          <TableColumn
            header={t("ประเภท")}
            body={(device: Device) => (
              <div className="grid gap-1">
                <span>
                  {device.modbusHost
                    ? `${device.modbusHost}:${device.modbusPort}`
                    : t("ไม่ใช่ Modbus device")}
                </span>
                <small className="block text-[11px] text-ink-soft">
                  {device.modbusHost
                    ? `unit ${device.modbusUnitId}`
                    : device.deviceType}
                </small>
              </div>
            )}
          />
          <TableColumn
            header={t("ค่าล่าสุด")}
            body={(device: Device) => (
              <LatestValues reading={latestByDevice[device.id]} />
            )}
          />
          <TableColumn
            field="isActive"
            header={t("สถานะ")}
            sortable
            body={(device: Device) => (
              <StatusTag tone={device.isActive ? "active" : "revoked"}>
                {device.isActive ? t("ใช้งาน") : t("ปิดใช้งาน")}
              </StatusTag>
            )}
          />
          <TableColumn
            header=""
            body={(device: Device) => {
              const outcome = testOutcomes[device.id];
              const canTest = Boolean(device.modbusHost && device.modbusPort);
              return (
                <div className="row-actions">
                  {canUpdateDevice && <Button
                    variant="icon"
                    disabled={!canTest || outcome?.pending}
                    onClick={() => void runCommand("test-connection", device)}
                    title={
                      canTest ? t("ทดสอบการเชื่อมต่อ") : t("ต้องตั้งค่า IP/Port ก่อน")
                    }
                    aria-label={t("ทดสอบการเชื่อมต่อ {0}", [device.name])}
                  >
                    <PlugZap size={17} />
                  </Button>}
                  {canUpdateDevice && <Button
                    variant="icon"
                    disabled={!canTest || outcome?.pending}
                    onClick={() => void runCommand("test-read", device)}
                    title={t("ทดสอบอ่านค่า")}
                    aria-label={t("ทดสอบอ่านค่า {0}", [device.name])}
                  >
                    <RefreshCw size={17} />
                  </Button>}
                  <Button
                    variant="icon"
                    onClick={() => setSelectedDevice(device)}
                    title={t("ดูค่าล่าสุดทั้งหมด")}
                    aria-label={t("ดูค่าล่าสุดของ {0}", [device.name])}
                  >
                    <Eye size={17} />
                  </Button>
                  {canUpdateDevice && <Button
                    variant="icon"
                    onClick={() => setEditor(device)}
                    title={t("แก้ไข Device")}
                    aria-label={t("แก้ไข {0}", [device.name])}
                  >
                    <Pencil size={17} />
                  </Button>}
                  {device.isActive && canUpdateDevice && (
                    <Button
                      variant="icon"
                      onClick={() => void decommissionDevice(device)}
                      title={t("ปิดใช้งาน")}
                      aria-label={t("ปิดใช้งาน {0}", [device.name])}
                    >
                      <ArchiveX size={17} />
                    </Button>
                  )}
                  {canHardDeleteDevice && <Button
                    variant="icon"
                    danger
                    onClick={() => void hardDeleteDevice(device)}
                    title={t("ลบถาวร (Platform Admin)")}
                    aria-label={t("ลบ {0} ถาวร", [device.name])}
                  >
                    <Trash2 size={17} />
                  </Button>}
                </div>
              );
            }}
          />
        </DataTable>
      )}
      {testReadResult && (
        <TestReadDialog
          result={testReadResult}
          onClose={() => setTestReadResult(null)}
        />
      )}
      {editor && (
        <DeviceEditor
          plant={plant}
          device={editor === "create" ? undefined : editor}
          onClose={() => setEditor(null)}
          onSaved={() => {
            setEditor(null);
            void loadDevices();
          }}
        />
      )}
    </div>
  );
}

function DeviceDetailView({
  plant,
  device,
  reading,
  onBack,
}: {
  plant: Plant;
  device: Device;
  reading?: LatestTelemetry;
  onBack: () => void;
}) {
  const [metadataByKey, setMetadataByKey] = useState<Record<string, PointMeta>>(
    {},
  );
  const [metadataError, setMetadataError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    void loadRegisterCatalog(plant.id, device, controller.signal)
      .then(setMetadataByKey)
      .catch(() => {
        if (!controller.signal.aborted)
          setMetadataError(t("ไม่สามารถโหลด Unit ของ Parameter ได้"));
      });
    return () => controller.abort();
  }, [plant.id, device]);

  const values = Object.entries(reading?.dataItemMap ?? {})
    .filter(([key]) => metadataByKey[key]?.isEnabled !== false)
    .sort(([a], [b]) => a.localeCompare(b));
  const availableKeys = values.map(([key]) => key);

  return (
    <div className="content device-detail-content">
      <div className="section-heading">
        <div className="registry-title">
          <Button
            variant="icon"
            onClick={onBack}
            title={t("กลับไป Device")}
            aria-label={t("กลับไป Device")}
          >
            <ArrowLeft size={18} />
          </Button>
          <div>
            <p>
              {plant.code} · {device.externalId}
              {reading ? ` · ${formatDate(reading.observedAt)}` : ""}
            </p>
            <h2>{device.name}</h2>
          </div>
        </div>
      </div>
      {metadataError && <FormMessage>{metadataError}</FormMessage>}
      <section
        className="grid gap-px overflow-hidden rounded-md border border-line bg-[var(--neutral-tint)] sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6"
        aria-label={t("ค่าปัจจุบัน (เฉพาะ parameter ที่เปิดใช้งาน)")}
      >
        {values.length === 0 && (
          <div className="table-state col-span-full">
            {t("ยังไม่มี telemetry (เฉพาะ parameter ที่เปิดใช้งาน) สำหรับ Device นี้")}
          </div>
        )}
        {values.map(([key, value]) => {
          const meta = metadataByKey[key];
          return (
            <div className="bg-surface p-2.5" key={key}>
              <small
                className="block truncate text-[11px] font-semibold text-ink-soft"
                title={meta?.displayName || key}
              >
                {meta?.displayName || key}
              </small>
              <strong
                className="mt-0.5 block truncate text-base text-ink"
                title={String(value)}
              >
                {formatPoint(value, meta?.decimals, reading?.displayItemMap?.[key])}
                {meta?.unit ? (
                  <span className="ml-1 text-xs font-normal text-ink-soft">
                    {meta.unit}
                  </span>
                ) : null}
              </strong>
            </div>
          );
        })}
      </section>
      <DeviceHistoryChart
        plant={plant}
        device={device}
        catalog={metadataByKey}
        availableKeys={availableKeys}
      />
    </div>
  );
}

function TestReadDialog({
  result,
  onClose,
}: {
  result: {
    device: Device;
    dataItemMap: Record<string, number>;
    displayItemMap?: Record<string, string>;
    collectTime?: number;
  };
  onClose: () => void;
}) {
  const entries = Object.entries(result.dataItemMap).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div>
            <DialogDescription>{result.device.externalId}</DialogDescription>
            <DialogTitle>{t("ผลทดสอบอ่านค่า")} {result.device.name}</DialogTitle>
          </div>
        </DialogHeader>
        <DialogBody>
          {result.collectTime && (
            <div className="px-5 pt-4 text-sm">
              <small className="block text-ink-soft">{t("อ่านเมื่อ")}</small>
              <strong>
                {formatDate(new Date(result.collectTime).toISOString())}
              </strong>
            </div>
          )}
          <div className="max-h-[55vh] overflow-auto border-t border-line px-5 py-3">
            {entries.length === 0 ? (
              <div className="table-state">{t("ไม่มีค่า Register กลับมา")}</div>
            ) : (
              entries.map(([key, value]) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-4 border-b border-line py-2 text-sm last:border-0"
                >
                  <code className="text-ink-soft">{key}</code>
                  <strong className="text-ink">
                    {formatPoint(value, undefined, result.displayItemMap?.[key])}
                  </strong>
                </div>
              ))
            )}
          </div>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function LatestValues({ reading }: { reading?: LatestTelemetry }) {
  if (!reading)
    return (
      <div>
        <span>-</span>
        <small>{t("ยังไม่มี telemetry")}</small>
      </div>
    );
  const values = Object.entries(reading.dataItemMap).slice(0, 3);
  return (
    <div
      className="grid gap-0.5"
      title={t("รับเมื่อ {0}", [formatDate(reading.receivedAt)])}
    >
      {values.map(([key, value]) => (
        <small key={key}>
          {key}: {formatPoint(value, undefined, reading.displayItemMap?.[key])}
        </small>
      ))}
      {reading.parameterCount > values.length && (
        <small>+{reading.parameterCount - values.length} parameters</small>
      )}
    </div>
  );
}

function DeviceEditor({
  plant,
  device,
  onClose,
  onSaved,
}: {
  plant: Plant;
  device?: Device;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [models, setModels] = useState<DeviceModelOption[]>([]);
  const [externalId, setExternalId] = useState(device?.externalId ?? "");
  const [name, setName] = useState(device?.name ?? "");
  const [deviceModelId, setDeviceModelId] = useState(
    device?.deviceModelId ?? "",
  );
  const [modbusHost, setModbusHost] = useState(device?.modbusHost ?? "");
  const [modbusPort, setModbusPort] = useState(
    device?.modbusPort?.toString() ?? "502",
  );
  const [modbusUnitId, setModbusUnitId] = useState(
    device?.modbusUnitId?.toString() ?? "1",
  );
  const [isActive, setIsActive] = useState(device?.isActive ?? true);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void (async () => {
      const list = await apiJson<DeviceModelOption[]>(
        "/api/v1/device-models",
      ).catch(() => undefined);
      if (list) {
        setModels(list);
        if (!deviceModelId && list.length > 0) setDeviceModelId(list[0].id);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setPending(true);
    setError("");
    const host = modbusHost.trim();
    const body = {
      ...(device ? {} : { externalId }),
      name,
      deviceModelId,
      modbusHost: host,
      modbusPort: host === "" ? null : Number(modbusPort),
      modbusUnitId: Number(modbusUnitId),
      isActive,
    };
    try {
      const response = await api(
        device
          ? `/api/v1/plants/${plant.id}/devices/${device.id}`
          : `/api/v1/plants/${plant.id}/devices`,
        {
          method: device ? "PUT" : "POST",
          headers: { "X-CSRF-Token": csrfToken() },
          body: JSON.stringify(body),
        },
      );
      if (response.status === 404)
        throw new Error(t("ไม่พบ Plant/Device หรือบัญชีนี้ไม่มีสิทธิ์"));
      if (response.status === 409)
        throw new Error(t("External ID นี้มีอยู่แล้วใน Plant"));
      if (!response.ok) {
        const detail = await response.text().catch(() => "");
        throw new Error(
          t("บันทึกไม่ได้ ({0}){1}", [response.status, detail ? `: ${detail}` : ""]),
        );
      }
      onSaved();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div>
            <DialogDescription>{plant.code}</DialogDescription>
            <DialogTitle>
              {device ? t("แก้ไข Device") : t("เพิ่ม Device")}
            </DialogTitle>
          </div>
        </DialogHeader>
        <DialogBody>
          <form className="plant-editor-form" onSubmit={submit}>
            <label>
              Device ID
              <TextInput
                autoFocus={!device}
                value={externalId}
                onChange={(event) => setExternalId(event.target.value)}
                maxLength={200}
                required
                disabled={Boolean(device)}
              />
            </label>
            <label>
              {t("ชื่อ Device")}
              <TextInput
                autoFocus={Boolean(device)}
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={200}
                required
              />
            </label>
            <label className="full-field">
              Model
              <Select
                value={deviceModelId}
                onValueChange={setDeviceModelId}
                disabled={models.length === 0}
              >
                <SelectTrigger>
                  <SelectValue placeholder={t("ยังไม่มี Device Model — สร้างที่หน้า Register Metadata ก่อน")} />
                </SelectTrigger>
                <SelectContent>
                  {models.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.manufacturer} / {m.deviceType} / {m.model}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label>
              IP
              <TextInput
                value={modbusHost}
                onChange={(event) => setModbusHost(event.target.value)}
                placeholder={t("192.168.1.100 (เว้นว่างถ้าไม่ใช่ Modbus device)")}
              />
            </label>
            <label>
              Port
              <TextInput
                type="number"
                min="1"
                max="65535"
                value={modbusPort}
                onChange={(event) => setModbusPort(event.target.value)}
              />
            </label>
            <label>
              Unit ID
              <TextInput
                type="number"
                min="0"
                max="255"
                value={modbusUnitId}
                onChange={(event) => setModbusUnitId(event.target.value)}
              />
            </label>
            <label className="toggle-field full-field">
              <Checkbox checked={isActive} onChange={setIsActive} />
              <span>{t("เปิดใช้งาน Device")}</span>
            </label>
            {error && <FormMessage className="full-field">{error}</FormMessage>}
            <div className="editor-actions full-field">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                disabled={pending}
              >
                {t("ยกเลิก")}
              </Button>
              <Button disabled={pending}>
                {pending ? t("กำลังบันทึก") : device ? t("บันทึก") : t("สร้าง Device")}
              </Button>
            </div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}

function PlantEditor({
  plant,
  defaultOrganizationId,
  organizations,
  canChooseOrganization,
  onClose,
  onSaved,
}: {
  plant?: Plant;
  defaultOrganizationId?: string;
  organizations: Organization[];
  canChooseOrganization: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [organizationId, setOrganizationId] = useState(
    plant?.organizationId ?? defaultOrganizationId ?? "",
  );
  const [code, setCode] = useState(plant?.code ?? "");
  const [name, setName] = useState(plant?.name ?? "");
  const [timezone, setTimezone] = useState(plant?.timezone ?? "Asia/Bangkok");
  const [latitude, setLatitude] = useState(plant?.latitude?.toString() ?? "");
  const [longitude, setLongitude] = useState(
    plant?.longitude?.toString() ?? "",
  );
  const [installedDcKw, setInstalledDcKw] = useState(
    plant?.installedDcKw?.toString() ?? "",
  );
  const [installedAcKw, setInstalledAcKw] = useState(
    plant?.installedAcKw?.toString() ?? "",
  );
  const [lifecycleStatus, setLifecycleStatus] = useState<
    Plant["lifecycleStatus"]
  >(plant?.lifecycleStatus ?? "OPERATIONAL");
  const [isActive, setIsActive] = useState(plant?.isActive ?? true);
  const [alarmEmailEnabled, setAlarmEmailEnabled] = useState(plant?.alarmEmailEnabled ?? false);
  const [alarmNotifyRoleId, setAlarmNotifyRoleId] = useState(plant?.alarmNotifyRoleId ?? "");
  const [notifyRoles, setNotifyRoles] = useState<AlarmNotifyRole[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [imagePreview, setImagePreview] = useState(
    plant?.imageUrl ? assetURL(plant.imageUrl) : null,
  );
  const [imagePending, setImagePending] = useState(false);

  useEffect(() => {
    if (!plant) return;
    void apiJson<AlarmNotifyRole[]>(`/api/v1/plants/${plant.id}/alarms/notify-roles`)
      .then(setNotifyRoles)
      .catch(() => undefined);
  }, [plant]);

  function optionalNumber(value: string) {
    return value.trim() === "" ? null : Number(value);
  }

  // Real-world plant sheets mix decimal-comma ("12,7895"), degree-symbol
  // ("101.8537°"), and compass-suffix ("12.7895 N" / "101.8537 E") formats.
  // Normalize all of them to a plain signed decimal string before Number().
  function optionalCoordinate(value: string) {
    let text = value.trim();
    if (text === "") return null;
    const compass = text.match(/([NSEW])\s*$/i)?.[1]?.toUpperCase();
    text = text.replace(/[°'"NSEWnsew]/g, "").trim();
    if (/^-?\d+,\d+$/.test(text)) text = text.replace(",", ".");
    const magnitude = Number(text);
    if (Number.isNaN(magnitude)) return NaN;
    return compass === "S" || compass === "W"
      ? -Math.abs(magnitude)
      : magnitude;
  }

  async function uploadImage(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!plant || !file) return;
    const extension = file.name.toLowerCase().split(".").pop() ?? "";
    const supportedType = [
      "image/png",
      "image/jpeg",
      "image/jpg",
      "image/webp",
    ].includes(file.type);
    const supportedExtension = ["png", "jpg", "jpeg", "webp"].includes(
      extension,
    );
    if (
      (!supportedType && !supportedExtension) ||
      file.size > 2 * 1024 * 1024
    ) {
      setError(t("รูปต้องเป็น PNG, JPEG หรือ WebP และมีขนาดไม่เกิน 2 MiB"));
      return;
    }
    setImagePending(true);
    setError("");
    try {
      const form = new FormData();
      form.append("image", file);
      const response = await api("/api/v1/plants/" + plant.id + "/image", {
        method: "POST",
        headers: { "X-CSRF-Token": csrfToken() },
        body: form,
      });
      if (!response.ok) {
        const detail = (await response.text()).trim();
        throw new Error(
          detail === "invalid image"
            ? t("ไฟล์รูปไม่ใช่ PNG, JPEG หรือ WebP หรือมีขนาดเกิน 2 MiB")
            : t("ไม่สามารถอัปโหลดรูปโรงไฟฟ้าได้"),
        );
      }
      const updated = (await response.json()) as Plant;
      setImagePreview(updated.imageUrl ? assetURL(updated.imageUrl) : null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setImagePending(false);
    }
  }

  async function removeImage() {
    if (!plant || !window.confirm(t("ลบรูปของโรงไฟฟ้านี้หรือไม่"))) return;
    setImagePending(true);
    setError("");
    try {
      await apiJson("/api/v1/plants/" + plant.id + "/image", {
        method: "DELETE",
        messages: { default: t("ไม่สามารถลบรูปโรงไฟฟ้าได้") },
      });
      setImagePreview(null);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setImagePending(false);
    }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const parsedLatitude = optionalCoordinate(latitude);
    const parsedLongitude = optionalCoordinate(longitude);
    if (Number.isNaN(parsedLatitude) || Number.isNaN(parsedLongitude)) {
      setError(t("รูปแบบ Latitude/Longitude ไม่ถูกต้อง"));
      return;
    }
    setPending(true);
    setError("");
    const body = {
      ...(!plant ? { organizationId } : {}),
      code,
      name,
      timezone,
      latitude: parsedLatitude,
      longitude: parsedLongitude,
      installedDcKw: optionalNumber(installedDcKw),
      installedAcKw: optionalNumber(installedAcKw),
      lifecycleStatus,
      alarmEmailEnabled,
      alarmNotifyRoleId: alarmNotifyRoleId || null,
      ...(plant ? { isActive } : {}),
    };
    try {
      await apiJson(plant ? `/api/v1/plants/${plant.id}` : "/api/v1/plants", {
        method: plant ? "PUT" : "POST",
        body,
        messages: {
          403: t("บัญชีนี้ไม่มีสิทธิ์เปลี่ยนข้อมูลโรงไฟฟ้า"),
          409: t("รหัสโรงไฟฟ้านี้ถูกใช้งานแล้วในองค์กร"),
          default: t("ข้อมูลไม่ถูกต้องหรือไม่สามารถบันทึกได้"),
        },
      });
      onSaved();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending && !imagePending) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <div>
            <DialogDescription>Plant registry</DialogDescription>
            <DialogTitle>
              {plant ? t("แก้ไขโรงไฟฟ้า") : t("เพิ่มโรงไฟฟ้า")}
            </DialogTitle>
          </div>
        </DialogHeader>
        <DialogBody>
          <form className="plant-editor-form" onSubmit={submit}>
            {!plant && (
              <label className="full-field">
                Organization
                <Select value={organizationId} onValueChange={setOrganizationId} disabled={!canChooseOrganization}>
                  <SelectTrigger><SelectValue placeholder={t("เลือก Organization")} /></SelectTrigger>
                  <SelectContent>{organizations.filter((organization) => canChooseOrganization || organization.id === defaultOrganizationId).map((organization) => <SelectItem key={organization.id} value={organization.id}>{organization.name}</SelectItem>)}</SelectContent>
                </Select>
              </label>
            )}
            <label>
              {t("รหัสโรงไฟฟ้า")}
              <TextInput
                autoFocus={Boolean(plant)}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                maxLength={100}
                required
              />
            </label>
            <label>
              {t("ชื่อโรงไฟฟ้า")}
              <TextInput
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={200}
                required
              />
            </label>
            <label className="full-field">
              Timezone
              <TextInput
                value={timezone}
                onChange={(event) => setTimezone(event.target.value)}
                maxLength={100}
                placeholder={t("ไม่กรอก = Asia/Bangkok")}
              />
            </label>
            <label>
              Latitude
              <TextInput
                type="text"
                inputMode="decimal"
                placeholder={t("12.789507 หรือ 12.789507 N")}
                value={latitude}
                onChange={(event) => setLatitude(event.target.value)}
              />
            </label>
            <label>
              Longitude
              <TextInput
                type="text"
                inputMode="decimal"
                placeholder={t("101.853718 หรือ 101.853718 E")}
                value={longitude}
                onChange={(event) => setLongitude(event.target.value)}
              />
            </label>
            <label>
              Installed DC (kW)
              <TextInput
                type="number"
                min="0"
                step="any"
                value={installedDcKw}
                onChange={(event) => setInstalledDcKw(event.target.value)}
              />
            </label>
            <label>
              Installed AC (kW)
              <TextInput
                type="number"
                min="0"
                step="any"
                value={installedAcKw}
                onChange={(event) => setInstalledAcKw(event.target.value)}
              />
            </label>
            <label>
              Plant Lifecycle
              <Select
                value={lifecycleStatus}
                onValueChange={(value) =>
                  setLifecycleStatus(value as Plant["lifecycleStatus"])
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="IN_CONSTRUCTION">
                    In Construction
                  </SelectItem>
                  <SelectItem value="OPERATIONAL">Operational</SelectItem>
                  <SelectItem value="OFFLINE">Offline</SelectItem>
                  <SelectItem value="RETIRED">Retired</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="toggle-field full-field">
              <Checkbox checked={alarmEmailEnabled} onChange={setAlarmEmailEnabled} />
              <span>{t("ส่ง Email เมื่อเกิด Alarm")}</span>
            </label>
            <label className="full-field">
              {t("ผู้รับ Email Alarm")}
              <Select value={alarmNotifyRoleId || "__none__"} onValueChange={(value) => setAlarmNotifyRoleId(value === "__none__" ? "" : value)} disabled={!alarmEmailEnabled || notifyRoles.length === 0}>
                <SelectTrigger><SelectValue placeholder={notifyRoles.length === 0 ? t("ไม่มี Role ที่เลือกได้") : t("เลือก Role ผู้รับ")} /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">{t("ไม่ระบุ Role")}</SelectItem>
                  {notifyRoles.map((role) => <SelectItem key={role.id} value={role.id}>{role.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <small className="block text-[11px] text-ink-soft">{t("ใช้ email ของสมาชิกใน Role นี้ และใช้ร่วมกับ Alarm Rule")}</small>
            </label>
            {plant && (
              <div className="plant-image-field full-field">
                <span className="field-label">{t("รูปโรงไฟฟ้า")}</span>
                {imagePreview ? (
                  <img
                    className="plant-image-preview"
                    src={imagePreview}
                    alt={t("รูป ") + plant.name}
                  />
                ) : (
                  <div className="plant-image-fallback">{t("ยังไม่มีรูป")}</div>
                )}
                <div className="plant-image-actions">
                  <label className="button secondary-button">
                    {t("เลือก/เปลี่ยนรูป")}
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      hidden
                      onChange={uploadImage}
                      disabled={imagePending}
                    />
                  </label>
                  {imagePreview && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void removeImage()}
                      disabled={imagePending}
                    >
                      {t("ลบรูป")}
                    </Button>
                  )}
                </div>
                <small>{t("PNG, JPEG หรือ WebP ไม่เกิน 2 MiB")}</small>
              </div>
            )}
            {plant && (
              <label className="toggle-field full-field">
                <Checkbox checked={isActive} onChange={setIsActive} />
                <span>{t("เปิดใช้งานโรงไฟฟ้า")}</span>
              </label>
            )}
            {error && <FormMessage className="full-field">{error}</FormMessage>}
            <div className="editor-actions full-field">
              <Button
                type="button"
                variant="secondary"
                onClick={onClose}
                disabled={pending}
              >
                {t("ยกเลิก")}
              </Button>
              <Button disabled={pending}>
                {pending ? t("กำลังบันทึก") : t("บันทึก")}
              </Button>
            </div>
          </form>
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
