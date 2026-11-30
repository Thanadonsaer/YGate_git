package rollup

import (
	"testing"
	"time"
)

func TestRunOnceBackfillsEmptyTableAndPrunesOldHours(t *testing.T) {
	ctx, pool := openPool(t)
	seedDevice(t, ctx, pool)
	now := time.Now().UTC()

	// Run 1, empty table: must reach back 8 days (raw retention is 7).
	sixDaysAgo := now.Add(-6 * 24 * time.Hour).Truncate(time.Hour)
	insertReading(t, ctx, pool, sixDaysAgo, `{"32080": 1000, "32106": 100}`)
	insertReading(t, ctx, pool, sixDaysAgo.Add(10*time.Minute), `{"32080": 1000, "32106": 300}`)
	if _, err := RunOnce(ctx, pool, 30*24*time.Hour, now); err != nil {
		t.Fatal(err)
	}
	if got := readHours(t, ctx, pool)[sixDaysAgo]; !near(got.energy, 2) {
		t.Fatalf("backfilled hour energy=%v, want 2 kWh", got.energy)
	}

	// Run 2: picks up a new reading and prunes hours older than keep (30d).
	if _, err := pool.Exec(ctx, `
INSERT INTO telemetry.device_hourly(device_id,hour_start,organization_id,plant_id,samples)
VALUES ($1, $2, $3, $4, 1)`, deviceID, now.Add(-40*24*time.Hour).Truncate(time.Hour), orgID, plantID); err != nil {
		t.Fatal(err)
	}
	recent := now.Add(-30 * time.Minute)
	insertReading(t, ctx, pool, recent, `{"32080": 1000, "32106": 400}`)
	if _, err := RunOnce(ctx, pool, 30*24*time.Hour, now); err != nil {
		t.Fatal(err)
	}
	hours := readHours(t, ctx, pool)
	if len(hours) != 2 {
		t.Fatalf("hours=%d, want 2 (backfilled + recent; 40-day-old row pruned)", len(hours))
	}
	if got := hours[recent.Truncate(time.Hour)]; got.samples != 1 {
		t.Fatalf("recent hour=%+v, want 1 sample", got)
	}
}
