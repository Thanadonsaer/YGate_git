// Site Dashboard energy flow: turns a plant's stored topology (which telemetry
// point feeds which node) plus the latest readings into what the diagram draws.
// Import-free so `node --experimental-strip-types --test` runs it directly.
//
// Rules from genesis-DESIGN.md: only configured nodes exist; direction comes
// from the measured, sign-normalized value; missing or stale data is "offline"
// (no arrow, no value) rather than a guessed zero; nothing is balanced or derived.

export type FlowBinding = { deviceId: string; pointKey: string };

export type EnergyFlowConfig = {
  pv: FlowBinding[] | null;
  load: FlowBinding[] | null;
  grid: FlowBinding | null;
  gridImportPositive: boolean;
  essPower: FlowBinding | null;
  essDischargePositive: boolean;
  essSoc: FlowBinding | null;
  essStored: FlowBinding | null;
  deadbandKw: number;
  configured?: boolean;
  updatedAt?: string | null;
};

export const EMPTY_ENERGY_FLOW: EnergyFlowConfig = {
  pv: [], load: [], grid: null, gridImportPositive: true, essPower: null, essDischargePositive: true, essSoc: null, essStored: null, deadbandKw: 0.5,
};

export type FlowReading = { observedAt: string; dataItemMap: Record<string, number> };
export type FlowNodeKey = "load" | "pv" | "ess" | "grid";
export type FlowMode = "consuming" | "generating" | "import" | "export" | "charging" | "discharging" | "standby" | "idle" | "offline";
export type FlowNode = {
  key: FlowNodeKey;
  /** Magnitude in kW; null when any bound reading is missing or stale. */
  kw: number | null;
  /** Measured direction: true = node feeds the bus. Meaningless unless state is "active". */
  toBus: boolean;
  state: "active" | "idle" | "offline";
  mode: FlowMode;
  socPercent?: number | null;
  storedKWh?: number | null;
};

const POWER_TO_KW: Record<string, number> = { "": 1, w: 0.001, kw: 1, mw: 1000 };
const ENERGY_TO_KWH: Record<string, number> = { "": 1, wh: 0.001, kwh: 1, mwh: 1000 };

type Lookup = {
  latest: Record<string, FlowReading | undefined>;
  unitOf: (binding: FlowBinding) => string;
  now: number;
  staleAfterMs: number;
};

/** One reading scaled by `table`; null when absent, stale, or in a unit we can't convert. */
function read(binding: FlowBinding, table: Record<string, number>, { latest, unitOf, now, staleAfterMs }: Lookup): number | null {
  const reading = latest[binding.deviceId];
  if (!reading || now - Date.parse(reading.observedAt) > staleAfterMs) return null;
  // Catalog keys carry a "reg" prefix ("reg32080") that the raw reading's keys
  // ("32080") don't -- the same rule telemetry.mapped_data_items applies.
  const value = reading.dataItemMap[binding.pointKey] ?? reading.dataItemMap[binding.pointKey.replace(/^reg/, "")];
  const factor = table[unitOf(binding).trim().toLowerCase()];
  return typeof value === "number" && Number.isFinite(value) && factor !== undefined ? value * factor : null;
}

/** Sum of several meters, or null if any one is unavailable (a partial sum would understate the node). */
function sum(bindings: FlowBinding[], lookup: Lookup): number | null {
  let total = 0;
  for (const binding of bindings) {
    const value = read(binding, POWER_TO_KW, lookup);
    if (value === null) return null;
    total += value;
  }
  return total;
}

function node(key: FlowNodeKey, signed: number | null, deadband: number, modes: [FlowMode, FlowMode]): FlowNode {
  if (signed === null) return { key, kw: null, toBus: false, state: "offline", mode: "offline" };
  const magnitude = Math.abs(signed);
  if (magnitude <= deadband) return { key, kw: magnitude, toBus: false, state: "idle", mode: key === "ess" ? "standby" : "idle" };
  return { key, kw: magnitude, toBus: signed > 0, state: "active", mode: signed > 0 ? modes[0] : modes[1] };
}

/**
 * Nodes in draw order. Positive `signed` always means "into the bus":
 * PV generation, grid import, battery discharge; load is consumption, so it
 * is negated (power leaves the bus toward the facility).
 */
export function resolveFlow(config: EnergyFlowConfig, lookup: Lookup): FlowNode[] {
  const deadband = Math.max(0, config.deadbandKw);
  const nodes: FlowNode[] = [];
  const load = config.load ?? [];
  const pv = config.pv ?? [];
  if (load.length) {
    const kw = sum(load, lookup);
    nodes.push(node("load", kw === null ? null : -kw, deadband, ["generating", "consuming"]));
  }
  if (pv.length) nodes.push(node("pv", sum(pv, lookup), deadband, ["generating", "idle"]));
  if (config.essPower) {
    const raw = read(config.essPower, POWER_TO_KW, lookup);
    const ess = node("ess", raw === null ? null : config.essDischargePositive ? raw : -raw, deadband, ["discharging", "charging"]);
    ess.socPercent = config.essSoc ? read(config.essSoc, { "": 1, "%": 1 }, lookup) : undefined;
    ess.storedKWh = config.essStored ? read(config.essStored, ENERGY_TO_KWH, lookup) : undefined;
    nodes.push(ess);
  }
  if (config.grid) {
    const raw = read(config.grid, POWER_TO_KW, lookup);
    nodes.push(node("grid", raw === null ? null : config.gridImportPositive ? raw : -raw, deadband, ["import", "export"]));
  }
  return nodes;
}

export function hasFlowNodes(config: EnergyFlowConfig): boolean {
  return Boolean(config.pv?.length || config.load?.length || config.grid || config.essPower);
}
