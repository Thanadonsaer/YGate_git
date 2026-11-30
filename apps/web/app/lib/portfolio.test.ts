import test from "node:test";
import assert from "node:assert/strict";
import { describeSignal, stackDaily } from "./portfolio.ts";
import type { PortfolioPlant } from "./types.ts";

const plant = (name: string, dailyKwh: number[], isActive = true) => ({ plantId: name, name, isActive, dailyKwh }) as PortfolioPlant;

test("stacks the top plants by 7-day energy and sums the rest", () => {
  const stacks = stackDaily([
    plant("A", [1, 1]), plant("B", [5, 5]), plant("C", [3, 3]), plant("Off", [9, 9], false), plant("Zero", [0, 0]),
  ], 2);
  assert.deepEqual(stacks.map((stack) => stack.name).slice(0, 2), ["B", "C"]);
  assert.equal(stacks.length, 3);
  assert.deepEqual(stacks[2].values, [1, 1]); // only A: inactive and all-zero plants are dropped
});

test("links each signal to the page that explains it", () => {
  assert.equal(describeSignal({ kind: "COMM_LOST", severity: "danger", plantId: "p1", plantName: "SUT", count: 3 }).href, "/sites/p1/devices");
  assert.equal(describeSignal({ kind: "OPEN_ALARMS", severity: "warning", plantId: "p1", plantName: "SUT", count: 2 }).href, "/sites/p1/alarms");
  assert.match(describeSignal({ kind: "LOW_PERFORMANCE", severity: "danger", plantId: "p1", plantName: "SUT", ratio: 0.52 }).detail, /52%/);
});
