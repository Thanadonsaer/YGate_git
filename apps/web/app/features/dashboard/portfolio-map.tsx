"use client";

import { CircleMarker, MapContainer, TileLayer, Tooltip, useMap } from "react-leaflet";
import { useRouter } from "next/navigation";
import { useEffect, useMemo } from "react";
import { t } from "../../lib/i18n";
import type { PortfolioPlant } from "../../lib/types";
import { formatEnergy } from "../sites/format";
import { STATUS_CLASS } from "../../lib/portfolio";

function FitBounds({ positions }: { positions: Array<[number, number]> }) {
  const map = useMap();
  useEffect(() => {
    if (positions.length === 1) map.setView(positions[0], 10);
    if (positions.length > 1) map.fitBounds(positions, { padding: [30, 30], maxZoom: 10 });
  }, [map, positions]);
  return null;
}

/** Bubble per plant: area tracks today's energy, colour tracks status (CSS classes, so dark mode follows the tokens). */
export function PortfolioMap({ plants }: { plants: PortfolioPlant[] }) {
  const router = useRouter();
  const located = useMemo(() => plants.filter((plant) => plant.isActive && plant.latitude != null && plant.longitude != null), [plants]);
  const positions = useMemo(() => located.map((plant) => [plant.latitude, plant.longitude] as [number, number]), [located]);
  const maxKwh = Math.max(...located.map((plant) => plant.energyTodayKwh), 1);

  if (located.length === 0) return <div className="pf-map table-state">{t("ยังไม่มี Plant ที่ระบุพิกัด")}</div>;
  return (
    <MapContainer className="pf-map" center={positions[0]} zoom={7} scrollWheelZoom={false}>
      <TileLayer url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' />
      <FitBounds positions={positions} />
      {/* Smallest first, so big bubbles never hide small ones' click targets. */}
      {[...located].sort((a, b) => b.energyTodayKwh - a.energyTodayKwh).map((plant) => (
        <CircleMarker
          key={plant.plantId}
          center={[plant.latitude as number, plant.longitude as number]}
          radius={6 + 22 * Math.sqrt(plant.energyTodayKwh / maxKwh)}
          pathOptions={{ className: `pf-bubble ${STATUS_CLASS[plant.status]}` }}
          eventHandlers={{ click: () => router.push(`/sites/${plant.plantId}`) }}
        >
          <Tooltip>{plant.name} · {formatEnergy(plant.energyTodayKwh).join(" ")}</Tooltip>
        </CircleMarker>
      ))}
    </MapContainer>
  );
}
