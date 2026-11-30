import test from "node:test";
import assert from "node:assert/strict";
import { EMPTY_ENERGY_FLOW, resolveFlow, type EnergyFlowConfig } from "./energy-flow.ts";

const now = Date.parse("2026-11-30T10:00:00Z");
const fresh = "2026-11-30T09:59:30Z";
const units: Record<string, string> = { pv: "W", grid: "kW", ess: "kW", soc: "%", load: "kW" };
const lookup = (latest: Record<string, { observedAt: string; dataItemMap: Record<string, number> }>) => ({
  latest, now, staleAfterMs: 600_000, unitOf: (b: { pointKey: string }) => units[b.pointKey] ?? "",
});
const at = (deviceId: string, pointKey: string) => ({ deviceId, pointKey });

test("normalizes units and sign conventions into bus directions", () => {
  const config: EnergyFlowConfig = {
    ...EMPTY_ENERGY_FLOW,
    pv: [at("inv1", "pv"), at("inv2", "pv")],
    load: [at("m1", "load")],
    grid: at("m1", "grid"), gridImportPositive: false,
    essPower: at("bess", "ess"), essDischargePositive: false, essSoc: at("bess", "soc"),
  };
  const nodes = resolveFlow(config, lookup({
    inv1: { observedAt: fresh, dataItemMap: { pv: 200_000 } },
    inv2: { observedAt: fresh, dataItemMap: { pv: 100_000 } },
    m1: { observedAt: fresh, dataItemMap: { load: 500, grid: -150 } }, // meter reports export positive
    bess: { observedAt: fresh, dataItemMap: { ess: -50, soc: 64 } }, // charge positive -> -50 means discharging
  }));
  const byKey = Object.fromEntries(nodes.map((n) => [n.key, n]));
  assert.deepEqual(nodes.map((n) => n.key), ["load", "pv", "ess", "grid"]);
  assert.equal(byKey.pv.kw, 300);
  assert.equal(byKey.pv.toBus, true);
  assert.equal(byKey.load.mode, "consuming");
  assert.equal(byKey.load.toBus, false);
  assert.equal(byKey.grid.mode, "import");
  assert.equal(byKey.grid.kw, 150);
  assert.equal(byKey.ess.mode, "discharging");
  assert.equal(byKey.ess.socPercent, 64);
});

test("stale, missing or unconvertible readings are offline, never zero", () => {
  const config: EnergyFlowConfig = { ...EMPTY_ENERGY_FLOW, pv: [at("inv1", "pv"), at("inv2", "pv")], grid: at("m1", "odd") };
  units.odd = "A";
  const nodes = resolveFlow(config, lookup({
    inv1: { observedAt: fresh, dataItemMap: { pv: 1000 } },
    inv2: { observedAt: "2026-11-30T09:00:00Z", dataItemMap: { pv: 1000 } },
    m1: { observedAt: fresh, dataItemMap: { odd: 5 } },
  }));
  assert.deepEqual(nodes.map((n) => [n.key, n.state, n.kw]), [["pv", "offline", null], ["grid", "offline", null]]);
});

test("values inside the deadband are idle with no direction", () => {
  const config: EnergyFlowConfig = { ...EMPTY_ENERGY_FLOW, grid: at("m1", "grid"), essPower: at("m1", "ess") };
  const [ess, grid] = resolveFlow(config, lookup({ m1: { observedAt: fresh, dataItemMap: { grid: 0.2, ess: -0.1 } } }));
  assert.equal(grid.state, "idle");
  assert.equal(grid.mode, "idle");
  assert.equal(ess.mode, "standby");
  assert.equal(resolveFlow(EMPTY_ENERGY_FLOW, lookup({})).length, 0);
});

test("a catalog key with the reg prefix reads the raw register key", () => {
  units.reg32080 = "kW";
  const nodes = resolveFlow({ ...EMPTY_ENERGY_FLOW, pv: [at("inv1", "reg32080")] }, lookup({ inv1: { observedAt: fresh, dataItemMap: { "32080": 42 } } }));
  assert.equal(nodes.find((n) => n.key === "pv")?.kw, 42);
});
