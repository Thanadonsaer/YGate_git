"use client";

import { usePlatformSession } from "../../components/platform-shell";
import { PlantsPage } from "../../features/plants/plants-page";
import { SetupChecklist } from "../../features/plants/setup-checklist";

export default function Page() {
  const { user } = usePlatformSession();
  return (
    <>
      <div className="content setup-content"><SetupChecklist /></div>
      <PlantsPage defaultOrganizationId={user.organizationId} />
    </>
  );
}
