"use client";

import { useParams } from "next/navigation";
import { SiteDashboardPage, type SiteTab } from "../../../../features/sites/site-dashboard-page";

// /sites/:siteId, /sites/:siteId/devices, /sites/:siteId/alarms
export default function Page() {
  const { siteId, tab } = useParams<{ siteId: string; tab?: string[] }>();
  const section = tab?.[0];
  return <SiteDashboardPage siteId={siteId} tab={section === "devices" || section === "alarms" ? section : "dashboard"} />;
}
