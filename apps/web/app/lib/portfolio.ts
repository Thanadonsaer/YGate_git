// Pure helpers for the Portfolio Summary page and the topbar bell
// (GET /api/v1/portfolio/summary, GET /api/v1/health-signals).
import { t } from "./i18n.ts";
import type { HealthSignal, PortfolioPlant, PortfolioPlantStatus } from "./types.ts";

export type StatusClass = "ok" | "warn" | "bad" | "off";
export const STATUS_CLASS: Record<PortfolioPlantStatus, StatusClass> = { OK: "ok", LOW: "warn", VERY_LOW: "bad", NO_DATA: "off", NO_DEVICES: "off", DISABLED: "off" };

export type DailyStack = { name: string; values: number[] };

/** Top `limit` plants by 7-day energy plus one "others" series, for the stacked daily bars. */
export function stackDaily(plants: PortfolioPlant[], limit = 4): DailyStack[] {
  const ranked = plants
    .filter((plant) => plant.isActive)
    .map((plant) => ({ name: plant.name, values: plant.dailyKwh, total: plant.dailyKwh.reduce((sum, kwh) => sum + kwh, 0) }))
    .filter((plant) => plant.total > 0)
    .sort((a, b) => b.total - a.total);
  const stacks: DailyStack[] = ranked.slice(0, limit).map(({ name, values }) => ({ name, values }));
  const rest = ranked.slice(limit);
  if (rest.length > 0) {
    stacks.push({ name: t("อื่นๆ"), values: rest[0].values.map((_, day) => rest.reduce((sum, plant) => sum + (plant.values[day] ?? 0), 0)) });
  }
  return stacks;
}

/** Bell row text and the page that explains it. */
export function describeSignal(signal: HealthSignal): { title: string; detail: string; href: string } {
  switch (signal.kind) {
    case "COMM_LOST":
      return {
        title: t("Communication lost · {0}", [signal.plantName]),
        detail: signal.severity === "danger" ? t("ทุกอุปกรณ์ ({0}) ไม่ส่งข้อมูลเกิน 30 นาที", [signal.count]) : t("{0} อุปกรณ์ไม่ส่งข้อมูลเกิน 30 นาที", [signal.count]),
        href: `/sites/${signal.plantId}/devices`,
      };
    case "LOW_PERFORMANCE":
      return {
        title: t("Low performance · {0}", [signal.plantName]),
        detail: t("Specific yield {0}% ของค่ากลาง portfolio", [Math.round((signal.ratio ?? 0) * 100)]),
        href: `/sites/${signal.plantId}`,
      };
    case "INVERTER_FAULT":
      return { title: t("Inverter fault · {0}", [signal.plantName]), detail: t("{0} inverter มี fault code", [signal.count]), href: `/sites/${signal.plantId}/devices` };
    case "OPEN_ALARMS":
      return { title: t("Alarm ค้าง · {0}", [signal.plantName]), detail: t("{0} alarm ยังไม่หาย", [signal.count]), href: `/sites/${signal.plantId}/alarms` };
  }
}
