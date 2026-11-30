// Shared plant scope across Monitoring pages (spec 2026-11-30, C): pick a
// plant once and Site Dashboard, Analytics, Alarms, Reports and SCADA open on
// it. Order of precedence: ?plant= in the URL, the last plant the user chose
// (localStorage), then the first plant in the list.
import { useCallback, useEffect, useMemo, useState } from "react";

const STORAGE_KEY = "ygate.scope.plant";

/** First candidate that is one of `ids`, else the first id, else "". */
export function pickPlant(ids: readonly string[], ...candidates: Array<string | null | undefined>): string {
  for (const candidate of candidates) if (candidate && ids.includes(candidate)) return candidate;
  return ids[0] ?? "";
}

export function readStoredPlant(): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

export function storePlant(id: string) {
  try {
    if (id) localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Private mode or blocked storage: the scope just does not survive a reload.
  }
}

function urlPlant(): string | null {
  return typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("plant");
}

/**
 * [plantId, selectPlant] for a page that shows one plant at a time. Selecting
 * writes ?plant= (shareable, survives reload) and remembers it for the next
 * page. Returns "" until `plantIds` has loaded.
 */
export function usePlantScope(plantIds: readonly string[]): [string, (id: string) => void] {
  const [fromUrl, setFromUrl] = useState(urlPlant);
  const key = plantIds.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- key stands in for the array's contents
  const plantId = useMemo(() => pickPlant(plantIds, fromUrl, readStoredPlant()), [key, fromUrl]);

  useEffect(() => storePlant(plantId), [plantId]);

  const selectPlant = useCallback((id: string) => {
    storePlant(id);
    setFromUrl(id);
    const params = new URLSearchParams(window.location.search);
    params.set("plant", id);
    // Next.js syncs history.replaceState with its router, so this neither
    // reloads the page nor adds a Back-button entry per click.
    window.history.replaceState(null, "", `${window.location.pathname}?${params}`);
  }, []);

  return [plantId, selectPlant];
}
