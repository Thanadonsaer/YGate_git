import { api } from "./api.ts";
import { t } from "./i18n.ts";

type Bucket = { observedAt: string; dataItemMap: Record<string, number> };

/** Bucket sizes in seconds; the smallest that keeps a range under the point budget wins. */
const BUCKETS = [60, 300, 900, 1800, 3600, 3 * 3600, 6 * 3600, 86400];

/** ~400 points fills a chart without the browser chewing on thousands of raw rows. */
export function bucketFor(from: Date, to: Date, points = 400): number {
  const seconds = (to.getTime() - from.getTime()) / 1000;
  return BUCKETS.find((bucket) => seconds / bucket <= points) ?? BUCKETS[BUCKETS.length - 1];
}

/**
 * Server-side averages per bucket for each device, in device order. One
 * request per device instead of paging every raw reading, which is what made
 * a 7-day Analytics load hang. Three devices at a time keeps the API from
 * scanning every selected device's range at once.
 */
export async function fetchAggregates(plantId: string, deviceIds: string[], from: Date, to: Date, signal?: AbortSignal): Promise<Bucket[][]> {
  const query = new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), bucket: String(bucketFor(from, to)) });
  const one = async (deviceId: string) => {
    const response = await api(`/api/v1/plants/${encodeURIComponent(plantId)}/devices/${encodeURIComponent(deviceId)}/telemetry/aggregate?${query}`, { signal });
    if (!response.ok) throw new Error(response.status === 404 ? t("ไม่พบ Plant หรือ Device") : t("ไม่สามารถโหลดข้อมูล telemetry ได้"));
    return ((await response.json()) as { data: Bucket[] }).data;
  };
  const results: Bucket[][] = [];
  for (let index = 0; index < deviceIds.length; index += 3) {
    results.push(...(await Promise.all(deviceIds.slice(index, index + 3).map(one))));
  }
  return results;
}
