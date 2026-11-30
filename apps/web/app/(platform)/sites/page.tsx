"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { apiJson, errorMessage } from "../../lib/api";
import { t } from "../../lib/i18n";
import { pickPlant, readStoredPlant } from "../../lib/scope";
import type { Plant } from "../../lib/types";

/** "Site Dashboard" menu entry: open the last-used plant (shared scope), else the first one. */
export default function Page() {
  const router = useRouter();
  const [message, setMessage] = useState("");
  useEffect(() => {
    void apiJson<Plant[]>("/api/v1/plants")
      .then((plants) => {
        const id = pickPlant(plants.filter((plant) => plant.isActive).map((plant) => plant.id), null, readStoredPlant());
        if (id) router.replace(`/sites/${encodeURIComponent(id)}`);
        else setMessage(t("ยังไม่มี Plant ที่เข้าถึงได้"));
      })
      .catch((cause: unknown) => setMessage(errorMessage(cause)));
  }, [router]);
  return <div className="content"><div className="table-state">{message || t("กำลังเปิด Site Dashboard…")}</div></div>;
}
