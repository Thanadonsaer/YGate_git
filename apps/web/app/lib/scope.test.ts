import test from "node:test";
import assert from "node:assert/strict";
import { pickPlant } from "./scope.ts";

test("URL beats stored beats first plant, ignoring plants the user cannot see", () => {
  const ids = ["a", "b", "c"];
  assert.equal(pickPlant(ids, "b", "c"), "b");
  assert.equal(pickPlant(ids, "gone", "c"), "c");
  assert.equal(pickPlant(ids, null, "gone"), "a");
  assert.equal(pickPlant([], "a", "b"), "");
});
