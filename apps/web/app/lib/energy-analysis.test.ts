import test from "node:test";
import assert from "node:assert/strict";
import {
  bucketStarts, bucketize, comparisonRange, forecastModel, modelFor, peerLoss, presetRange, priceEnergy, startOf, toCSV, ymd,
  type AnalysisDevice, type Tariff,
} from "./energy-analysis.ts";

const bkk = (iso: string) => Date.parse(`${iso}+07:00`);

test("buckets follow Bangkok calendar boundaries", () => {
  // 23:30 UTC on 31 Dec is already 06:30 on 1 Jan in Bangkok.
  assert.equal(ymd(Date.parse("2025-12-31T23:30:00Z")), "2026-01-01");
  assert.equal(startOf(bkk("2026-03-15T10:20:00"), "month"), bkk("2026-03-01T00:00:00"));
  const range = { from: bkk("2026-01-01T00:00:00"), to: bkk("2027-01-01T00:00:00") };
  const months = bucketStarts(range, "month");
  assert.equal(months.length, 12);
  // Local 00:00 on 1 Feb is 17:00 UTC on 31 Jan: it belongs to February.
  const values = bucketize([[bkk("2026-02-01T00:00:00") / 1000, 5], [bkk("2026-01-31T23:00:00") / 1000, 2]], months, "month");
  assert.deepEqual(values.slice(0, 2), [2, 5]);
});

test("presets and comparison windows", () => {
  const now = bkk("2026-12-01T09:15:00");
  const month = presetRange("month", now);
  assert.equal(ymd(month.from), "2026-12-01");
  assert.equal(ymd(month.to), "2027-01-01");
  // Whole months step back by months, not by 31 days.
  const previous = comparisonRange(month, "previous")!;
  assert.equal(ymd(previous.from), "2026-11-01");
  assert.equal(ymd(previous.to), "2026-12-01");
  const week = presetRange("7d", now);
  assert.equal(ymd(comparisonRange(week, "previous")!.from), "2026-11-18");
  assert.equal(ymd(comparisonRange(week, "year")!.from), "2025-11-25");
  assert.equal(comparisonRange(week, "target"), null);
});

const device = (id: string, plantId: string, ratedKw: number | null, energyKwh: number, dataHours = 10, okHours = 10): AnalysisDevice =>
  ({ deviceId: id, plantId, name: id, ratedKw, energyKwh, peakKwh: 0, dataHours, okHours });

test("peer loss splits the shortfall into downtime, fault and underperformance", () => {
  const loss = peerLoss([
    device("a", "p", 100, 500), device("b", "p", 100, 500),
    device("c", "p", 100, 100, 5, 4), // 5 of 10 daylight hours silent, 1 with a fault
    device("d", "q", 100, 1), // only one rated inverter at q: no peers
  ], 10);
  assert.equal(loss.has("d"), false);
  const c = loss.get("c")!;
  assert.equal(c.potential, 500);
  assert.equal(c.downtime, 250); // 50 kWh per daylight hour x 5 silent hours
  assert.equal(c.fault, 50);
  assert.equal(c.under, 100);
  assert.equal(loss.get("a")!.under, 0);
});

test("priceEnergy mirrors the server bill before VAT", () => {
  const tariff: Tariff = { currency: "THB", tou: true, ratePeak: 4, rateOffPeak: 2, ftRate: 0.5, discountPct: 10, vatPct: 7, configured: true };
  // 100 peak x 4 + 50 off-peak x 2 + 150 x 0.5 Ft = 575; 10% discount.
  const { net, discount } = priceEnergy(150, 100, tariff);
  assert.equal(discount, 57.5);
  assert.equal(net, 517.5);
  assert.equal(priceEnergy(150, 100, { ...tariff, tou: false, discountPct: 0 }).net, 675);
});

test("forecast model covers past days, and today only up to now", () => {
  const now = bkk("2026-12-01T10:30:00");
  const model = forecastModel({
    plantId: "p", factorKwhPerWhm2: 0.1,
    days: [{ date: "2026-11-30", forecastKwh: 400, actualKwh: 380 }, { date: "2026-12-01", forecastKwh: 500, actualKwh: 90 }],
    hours: [
      { time: new Date(bkk("2026-12-01T09:00:00")).toISOString(), irradianceWm2: 500, forecastKwh: 50 },
      { time: new Date(bkk("2026-12-01T10:00:00")).toISOString(), irradianceWm2: 600, forecastKwh: 60 }, // not over yet
    ],
  }, now);
  assert.deepEqual(model.days.get(bkk("2026-11-30T00:00:00")), { kwh: 400, irradiation: 4 });
  assert.deepEqual(model.days.get(bkk("2026-12-01T00:00:00")), { kwh: 50, irradiation: 0.5 });
  assert.deepEqual(modelFor(bkk("2026-11-30T00:00:00"), bkk("2026-12-02T00:00:00"), "day", model, now), { kwh: 450, irradiation: 4.5 });
  assert.equal(modelFor(bkk("2026-11-29T00:00:00"), bkk("2026-12-01T00:00:00"), "day", model, now), null); // 29th not covered
  assert.equal(modelFor(bkk("2026-12-01T10:00:00"), bkk("2026-12-01T11:00:00"), "hour", model, now), null);
});

test("CSV neutralises formula-like text but keeps numbers", () => {
  assert.equal(toCSV([["=HYPERLINK(\"x\")", "+1", "-cmd", "@SUM(A1)", "Site A", -5, null]]),
    `"'=HYPERLINK(""x"")",'+1,'-cmd,'@SUM(A1),Site A,-5,`);
});
