import test from "node:test";
import assert from "node:assert/strict";
import { bucketFor } from "./telemetry-aggregate.ts";

test("bucket keeps a range under ~400 points", () => {
  const at = (hours: number) => new Date(Date.UTC(2026, 0, 1) + hours * 3_600_000);
  assert.equal(bucketFor(at(0), at(1)), 60);
  assert.equal(bucketFor(at(0), at(24)), 300);
  assert.equal(bucketFor(at(0), at(24 * 7)), 1800);
  assert.equal(bucketFor(at(0), at(24 * 31)), 3 * 3600);
});
