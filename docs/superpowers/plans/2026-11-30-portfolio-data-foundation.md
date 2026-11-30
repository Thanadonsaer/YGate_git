# Portfolio Data Foundation (Sub-project A) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Server-side register roles, an hourly rollup that survives the 7-day raw retention, and two endpoints (`/api/v1/portfolio/summary`, `/api/v1/health-signals`) that feed the Portfolio Summary page and the topbar bell.

**Architecture:** A migration adds `role` to `plant.register_profile_address`, a `telemetry.device_hourly` table, and a SQL function `telemetry.rollup_hours(from, to)` that upserts idempotently. A Go ticker (`internal/rollup`), wired next to `internal/retention`, calls that function and prunes old hours. `core.Service.PortfolioSummary` reads `device_hourly` plus the latest-reading view through raw SQL on `s.pool`, then derives plant status and health signals in a pure, unit-tested function.

**Tech Stack:** Go 1.x, pgx/v5, PostgreSQL (partitioned `telemetry.raw_register_reading`), stdlib `net/http` mux, OpenAPI YAML contract.

**Spec:** `docs/superpowers/specs/2026-11-30-monitoring-summary-redesign-design.md` (section A and "Health signals")

## Global Constraints

- Migration number is `000058`. Add its name to `TestMigrationsAreEmbeddedInOrder`.
- Roles live only on `plant.register_profile_address` (the single source since 000056). The legacy `plant.device_model_register_metadata` is never touched.
- Allowed role values are exactly `AC_POWER | DAILY_YIELD | TOTAL_YIELD | RATED_POWER | DEVICE_STATUS | FAULT_CODE`.
- Energy is in kWh and power in kW. The units `W`/`Wh` scale by 0.001 and `MW`/`MWh` by 1000. Any other unit scales by 1.
- Rollup retention is 730 days by default (`PLATFORM_ROLLUP_RETENTION`). The tick is 5 minutes by default (`PLATFORM_ROLLUP_INTERVAL`).
- A device counts as "reporting" if data was received within 30 minutes (`portfolioSilentAfter`).
- Low performance is evaluated only at local hour ≥ 10, with at least 3 plants that have a capacity. Ratio < 0.6 is danger (`VERY_LOW`) and < 0.8 is warning (`LOW`).
- The default timezone is `Asia/Bangkok`, overridable with the `?tz=` query parameter (validated with `time.LoadLocation`).
- Every new route must be documented in `packages/api-contracts/platform-api.yaml`, because `TestOpenAPIPathsMatchRegisteredRoutes` enforces it.
- Integration tests need `PLATFORM_TEST_DATABASE_URL`. Point it at the local dev Postgres (`postgresql://postgres:...@localhost:5432/ygate_db`), **never** at 192.168.1.172. `testdb.Disposable` creates and drops its own database.

---

### Task 1: Migration 000058 — register roles, `device_hourly`, `rollup_hours()`

**Files:**
- Create: `services/platform-api/internal/database/migrations/000058_portfolio_rollup.sql`
- Modify: `services/platform-api/internal/database/database_test.go:17` (append the migration name)
- Create: `services/platform-api/internal/rollup/rollup_sql_integration_test.go`

**Interfaces:**
- Produces:
  - SQL `telemetry.kilo_factor(text) → float8`
  - SQL `telemetry.role_value(jsonb, text, float8, float8, text) → float8`
  - view `telemetry.device_role_key(organization_id, plant_id, device_id, role, address_key, scale, value_offset, unit)`
  - table `telemetry.device_hourly`
  - SQL `telemetry.rollup_hours(p_from timestamptz, p_to timestamptz) → integer` (rows upserted)

- [ ] **Step 1: Update the embed-order test (it fails until the file exists)**

In `services/platform-api/internal/database/database_test.go`, after the line `want = append(want, "000057_plant_energy_flow.sql")`, add:

```go
	want = append(want, "000058_portfolio_rollup.sql")
```

- [ ] **Step 2: Write the failing SQL integration test**

Create `services/platform-api/internal/rollup/rollup_sql_integration_test.go`:

```go
package rollup

import (
	"context"
	"math"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"ygate/platform-api/internal/testdb"
)

const (
	orgID     = "50000000-0000-4000-8000-000000000001"
	gatewayID = "50000000-0000-4000-8000-000000000002"
	plantID   = "50000000-0000-4000-8000-000000000003"
	profileID = "50000000-0000-4000-8000-000000000004"
	deviceID  = "50000000-0000-4000-8000-000000000005"
	batchID   = "50000000-0000-4000-8000-000000000006"
)

func openPool(t *testing.T) (context.Context, *pgxpool.Pool) {
	t.Helper()
	databaseURL := os.Getenv("PLATFORM_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("PLATFORM_TEST_DATABASE_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	t.Cleanup(cancel)
	return ctx, testdb.Disposable(t, ctx, databaseURL)
}

// seedDevice creates one inverter whose profile maps reg32080 (W -> kW),
// reg32106 (0.01 kWh counter) and reg32090 (fault code) to roles.
func seedDevice(t *testing.T, ctx context.Context, pool *pgxpool.Pool) {
	t.Helper()
	const setup = `
INSERT INTO organization(id,code,name) VALUES ('` + orgID + `','ROLLUP','Rollup Test');
INSERT INTO auth.middleware_client(id,organization_id,name,key_prefix,key_hash,auto_onboard)
VALUES ('` + gatewayID + `','` + orgID + `','Rollup Gateway','ygm_uuuuuuuu','\x00'::bytea,true);
INSERT INTO plant.plant(id,organization_id,code,name,timezone)
VALUES ('` + plantID + `','` + orgID + `','ROLLUP-PLANT','Rollup Plant','Asia/Bangkok');
INSERT INTO plant.register_profile(id,organization_id,name) VALUES ('` + profileID + `','` + orgID + `','Rollup Profile');
INSERT INTO plant.register_profile_address(id,organization_id,profile_id,address_key,display_name,unit,scale,role) VALUES
 (gen_random_uuid(),'` + orgID + `','` + profileID + `','reg32080','Active power','W',1,'AC_POWER'),
 (gen_random_uuid(),'` + orgID + `','` + profileID + `','reg32106','Total energy yield','kWh',0.01,'TOTAL_YIELD'),
 (gen_random_uuid(),'` + orgID + `','` + profileID + `','reg32090','Fault code','',1,'FAULT_CODE');
INSERT INTO plant.device_model(id,organization_id,manufacturer,model,device_type,register_profile_id)
VALUES ('` + profileID + `','` + orgID + `','Test','ROLLUP-1','Inverter','` + profileID + `');
INSERT INTO plant.device(id,organization_id,plant_id,device_model_id,external_id,name)
VALUES ('` + deviceID + `','` + orgID + `','` + plantID + `','` + profileID + `','ROLLUP-INV-1','Rollup Inverter');
INSERT INTO telemetry.telemetry_ingest_batch(id,organization_id,middleware_client_id,idempotency_key,payload_hash,received_at)
VALUES ('` + batchID + `','` + orgID + `','` + gatewayID + `','rollup-batch','\x00'::bytea,now());
`
	if _, err := pool.Exec(ctx, setup); err != nil {
		t.Fatal(err)
	}
}

func insertReading(t *testing.T, ctx context.Context, pool *pgxpool.Pool, observedAt time.Time, registers string) {
	t.Helper()
	if _, err := pool.Exec(ctx, `
INSERT INTO telemetry.raw_register_reading(
    id,organization_id,plant_id,device_id,middleware_client_id,ingest_batch_id,
    gateway_id,external_key,observed_at,register_address_map,parameter_count)
VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,'GW-ROLLUP',$6,$7,$8::jsonb,3)`,
		orgID, plantID, deviceID, gatewayID, batchID, observedAt.Format(time.RFC3339Nano), observedAt, registers); err != nil {
		t.Fatal(err)
	}
}

type hourRow struct {
	energy, powerMax float64
	samples, faults  int
}

func readHours(t *testing.T, ctx context.Context, pool *pgxpool.Pool) map[time.Time]hourRow {
	t.Helper()
	rows, err := pool.Query(ctx, `SELECT hour_start, energy_kwh, power_max_kw, samples, fault_samples FROM telemetry.device_hourly WHERE device_id=$1`, deviceID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[time.Time]hourRow{}
	for rows.Next() {
		var hour time.Time
		var row hourRow
		if err = rows.Scan(&hour, &row.energy, &row.powerMax, &row.samples, &row.faults); err != nil {
			t.Fatal(err)
		}
		out[hour.UTC()] = row
	}
	return out
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

func TestRollupHoursCounterDeltaResetAndIdempotency(t *testing.T) {
	ctx, pool := openPool(t)
	seedDevice(t, ctx, pool)

	base := time.Now().UTC().Add(-3 * time.Hour).Truncate(time.Hour)
	next := base.Add(time.Hour)
	// hour 1: 1000 kWh -> 1030 kWh                    = 30 kWh (first sample has no predecessor)
	// hour 2: 1030 -> 1060 (+30), reset to 0 (clamped), 0 -> 5 (+5) = 35 kWh
	insertReading(t, ctx, pool, base, `{"32080": 60000, "32106": 100000, "32090": 0}`)
	insertReading(t, ctx, pool, base.Add(30*time.Minute), `{"32080": 80000, "32106": 103000, "32090": 4}`)
	insertReading(t, ctx, pool, next, `{"32080": 50000, "32106": 106000, "32090": 0}`)
	insertReading(t, ctx, pool, next.Add(5*time.Minute), `{"32080": 0, "32106": 0}`)
	insertReading(t, ctx, pool, next.Add(10*time.Minute), `{"32080": 1000, "32106": 500}`)

	for run := 1; run <= 2; run++ {
		var upserted int
		if err := pool.QueryRow(ctx, `SELECT telemetry.rollup_hours($1, $2)`, base, time.Now()).Scan(&upserted); err != nil {
			t.Fatalf("run %d: %v", run, err)
		}
		if upserted != 2 {
			t.Fatalf("run %d upserted %d hours, want 2", run, upserted)
		}
		hours := readHours(t, ctx, pool)
		if len(hours) != 2 {
			t.Fatalf("run %d: %d hour rows, want 2 (idempotent upsert)", run, len(hours))
		}
		first, second := hours[base], hours[next]
		if !near(first.energy, 30) || !near(first.powerMax, 80) || first.samples != 2 || first.faults != 1 {
			t.Fatalf("run %d hour1=%+v, want energy 30, max 80 kW, 2 samples, 1 fault", run, first)
		}
		if !near(second.energy, 35) || second.samples != 3 || second.faults != 0 {
			t.Fatalf("run %d hour2=%+v, want energy 35, 3 samples, 0 faults", run, second)
		}
	}
}

func TestRollupHoursFallsBackToPowerIntegration(t *testing.T) {
	ctx, pool := openPool(t)
	seedDevice(t, ctx, pool)

	base := time.Now().UTC().Add(-3 * time.Hour).Truncate(time.Hour)
	// No TOTAL_YIELD key: 60 kW for 15 min after the first sample = 15 kWh.
	insertReading(t, ctx, pool, base, `{"32080": 60000}`)
	insertReading(t, ctx, pool, base.Add(15*time.Minute), `{"32080": 60000}`)
	if _, err := pool.Exec(ctx, `SELECT telemetry.rollup_hours($1, $2)`, base, time.Now()); err != nil {
		t.Fatal(err)
	}
	if got := readHours(t, ctx, pool)[base]; !near(got.energy, 15) {
		t.Fatalf("energy=%v, want 15 kWh from power integration", got.energy)
	}
}
```

- [ ] **Step 3: Run the tests and confirm they fail**

Run (from `services/platform-api`, with `PLATFORM_TEST_DATABASE_URL` set to the local DB):
`go test ./internal/database/ ./internal/rollup/ -run "TestMigrationsAreEmbeddedInOrder|TestRollupHours" -v`
Expected: `TestMigrationsAreEmbeddedInOrder` FAILS (`migrations=[...]` without 000058). The rollup tests fail with `column "role" ... does not exist`.

- [ ] **Step 4: Write the migration**

Create `services/platform-api/internal/database/migrations/000058_portfolio_rollup.sql`:

```sql
-- Portfolio rollups (spec 2026-11-30-monitoring-summary-redesign-design.md, A).
--
-- Register keys are vendor addresses, so nothing said which reading is "AC
-- power" or "energy yield"; the web client guessed from units. A role on the
-- profile address names it once per profile, and every model sharing the
-- profile inherits it.

-- 1. Register roles.
ALTER TABLE plant.register_profile_address
    ADD COLUMN role text,
    ADD CONSTRAINT register_profile_address_role_check CHECK (
        role IN ('AC_POWER', 'DAILY_YIELD', 'TOTAL_YIELD', 'RATED_POWER', 'DEVICE_STATUS', 'FAULT_CODE')
    );

CREATE UNIQUE INDEX register_profile_address_role_unique
    ON plant.register_profile_address (organization_id, profile_id, role)
    WHERE role IS NOT NULL;

-- Huawei SUN2000 Modbus interface definitions (every Huawei model in the
-- field shares one profile). Other vendors are set from the Device Models UI.
UPDATE plant.register_profile_address address
SET role = seed.role
FROM plant.register_profile profile,
     (VALUES ('reg32080', 'AC_POWER'), ('reg32114', 'DAILY_YIELD'), ('reg32106', 'TOTAL_YIELD'),
             ('reg30075', 'RATED_POWER'), ('reg32089', 'DEVICE_STATUS'), ('reg32090', 'FAULT_CODE')
     ) AS seed(address_key, role)
WHERE profile.organization_id = address.organization_id
  AND profile.id = address.profile_id
  AND (profile.manufacturer ILIKE 'huawei%' OR profile.name ILIKE 'huawei%')
  AND address.address_key = seed.address_key;

-- 2. Value helpers. role_value mirrors mapped_data_items' key rule (raw key
--    or 'reg' + raw key) and returns NULL for non-numeric payloads instead of
--    failing the whole rollup.
CREATE FUNCTION telemetry.kilo_factor(p_unit text) RETURNS double precision
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT (CASE btrim(p_unit)
        WHEN 'W' THEN 0.001 WHEN 'Wh' THEN 0.001
        WHEN 'MW' THEN 1000 WHEN 'MWh' THEN 1000
        ELSE 1 END)::double precision
$$;

CREATE FUNCTION telemetry.role_value(
    p_map jsonb, p_address_key text, p_scale double precision, p_offset double precision, p_unit text
) RETURNS double precision
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT (raw.v::double precision * p_scale + p_offset) * telemetry.kilo_factor(p_unit)
    FROM (SELECT COALESCE(p_map ->> p_address_key, p_map ->> regexp_replace(p_address_key, '^reg', '')) AS v) raw
    WHERE raw.v ~ '^-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$'
$$;

-- ponytail: per-device overrides (plant.device_register_metadata) are ignored
-- here -- 0 rows in production. Join them in if a site starts using them.
CREATE VIEW telemetry.device_role_key AS
SELECT device.organization_id, device.plant_id, device.id AS device_id, address.role,
       address.address_key, address.scale, address.value_offset, address.unit
FROM plant.device device
JOIN plant.device_model model
  ON model.organization_id = device.organization_id AND model.id = device.device_model_id
JOIN plant.register_profile_address address
  ON address.organization_id = model.organization_id AND address.profile_id = model.register_profile_id
WHERE address.role IS NOT NULL AND address.is_enabled;

-- 3. Hourly rollup, kept far longer than raw telemetry (PLATFORM_ROLLUP_RETENTION).
CREATE TABLE telemetry.device_hourly (
    device_id       uuid NOT NULL REFERENCES plant.device (id) ON DELETE CASCADE,
    hour_start      timestamptz NOT NULL,
    organization_id uuid NOT NULL,
    plant_id        uuid NOT NULL,
    energy_kwh      double precision NOT NULL DEFAULT 0,
    power_avg_kw    double precision,
    power_max_kw    double precision,
    samples         integer NOT NULL,
    fault_samples   integer NOT NULL DEFAULT 0,
    PRIMARY KEY (device_id, hour_start)
);

CREATE INDEX device_hourly_plant_hour ON telemetry.device_hourly (organization_id, plant_id, hour_start DESC);

-- Recomputes every whole hour touching [p_from, p_to) and upserts it, so a
-- rerun over the same window is a no-op. Energy per sample, first match wins:
--   TOTAL_YIELD delta (a counter reset clamps to 0)
--   DAILY_YIELD delta (a midnight reset counts the new value)
--   AC_POWER x dt when the gap is <= 15 min
-- One hour before p_from is read only to give the first sample a predecessor.
CREATE FUNCTION telemetry.rollup_hours(p_from timestamptz, p_to timestamptz) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
    v_from timestamptz := date_trunc('hour', p_from);
    v_rows integer;
BEGIN
    WITH samples AS (
        SELECT raw.organization_id, raw.plant_id, raw.device_id, raw.observed_at,
               max(telemetry.role_value(raw.register_address_map, key.address_key, key.scale, key.value_offset, key.unit))
                   FILTER (WHERE key.role = 'AC_POWER') AS power_kw,
               max(telemetry.role_value(raw.register_address_map, key.address_key, key.scale, key.value_offset, key.unit))
                   FILTER (WHERE key.role = 'DAILY_YIELD') AS daily_kwh,
               max(telemetry.role_value(raw.register_address_map, key.address_key, key.scale, key.value_offset, key.unit))
                   FILTER (WHERE key.role = 'TOTAL_YIELD') AS total_kwh,
               max(telemetry.role_value(raw.register_address_map, key.address_key, key.scale, key.value_offset, key.unit))
                   FILTER (WHERE key.role = 'FAULT_CODE') AS fault
        FROM telemetry.raw_register_reading raw
        JOIN telemetry.device_role_key key
          ON key.organization_id = raw.organization_id AND key.device_id = raw.device_id
        WHERE raw.observed_at >= v_from - interval '1 hour'
          AND raw.observed_at < p_to
        GROUP BY raw.organization_id, raw.plant_id, raw.device_id, raw.observed_at
    ), deltas AS (
        SELECT samples.*,
               lag(observed_at) OVER w AS prev_at,
               lag(total_kwh) OVER w AS prev_total,
               lag(daily_kwh) OVER w AS prev_daily
        FROM samples
        WINDOW w AS (PARTITION BY device_id ORDER BY observed_at)
    ), energy AS (
        SELECT deltas.*,
               date_trunc('hour', observed_at) AS hour_start,
               CASE
                   WHEN total_kwh IS NOT NULL AND prev_total IS NOT NULL
                       THEN greatest(total_kwh - prev_total, 0)
                   WHEN daily_kwh IS NOT NULL AND prev_daily IS NOT NULL
                       THEN CASE WHEN daily_kwh >= prev_daily THEN daily_kwh - prev_daily ELSE daily_kwh END
                   WHEN power_kw IS NOT NULL AND prev_at IS NOT NULL AND observed_at - prev_at <= interval '15 minutes'
                       THEN greatest(power_kw, 0) * extract(epoch FROM observed_at - prev_at) / 3600
                   ELSE 0
               END AS energy_kwh
        FROM deltas
    )
    INSERT INTO telemetry.device_hourly AS hourly (
        device_id, hour_start, organization_id, plant_id,
        energy_kwh, power_avg_kw, power_max_kw, samples, fault_samples
    )
    SELECT device_id, hour_start, organization_id, plant_id,
           sum(energy_kwh), avg(power_kw), max(power_kw), count(*)::integer,
           (count(*) FILTER (WHERE fault IS NOT NULL AND fault <> 0))::integer
    FROM energy
    WHERE observed_at >= v_from
    GROUP BY device_id, hour_start, organization_id, plant_id
    ON CONFLICT (device_id, hour_start) DO UPDATE SET
        organization_id = EXCLUDED.organization_id,
        plant_id        = EXCLUDED.plant_id,
        energy_kwh      = EXCLUDED.energy_kwh,
        power_avg_kw    = EXCLUDED.power_avg_kw,
        power_max_kw    = EXCLUDED.power_max_kw,
        samples         = EXCLUDED.samples,
        fault_samples   = EXCLUDED.fault_samples;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows;
END
$$;
```

- [ ] **Step 5: Run the tests and confirm they pass**

Run: `go test ./internal/database/ ./internal/rollup/ -run "TestMigrationsAreEmbeddedInOrder|TestRollupHours" -v`
Expected: PASS for all three tests.

- [ ] **Step 6: Commit**

```bash
git add services/platform-api/internal/database/migrations/000058_portfolio_rollup.sql services/platform-api/internal/database/database_test.go services/platform-api/internal/rollup/rollup_sql_integration_test.go
git commit -m "feat(platform-api): register roles and hourly telemetry rollup"
```

---

### Task 2: Rollup ticker (`internal/rollup`) + config + wiring

**Files:**
- Create: `services/platform-api/internal/rollup/rollup.go`
- Create: `services/platform-api/internal/rollup/rollup_integration_test.go`
- Modify: `services/platform-api/internal/config/config.go` (fields next to `TelemetryRetention`, lines ~29-30 and ~63-68)
- Modify: `services/platform-api/cmd/platform-api/main.go:63`

**Interfaces:**
- Consumes: `telemetry.rollup_hours`, `telemetry.device_hourly` (Task 1); the test helpers `openPool`, `seedDevice`, `insertReading`, `readHours`, `near` and consts `deviceID`, `orgID`, `plantID` (Task 1 test file, same package).
- Produces: `rollup.Run(ctx context.Context, pool *pgxpool.Pool, interval, keep time.Duration)` and `rollup.RunOnce(ctx context.Context, pool *pgxpool.Pool, keep time.Duration, now time.Time) (int, error)`. Config fields `RollupInterval`, `RollupRetention time.Duration`.

- [ ] **Step 1: Write the failing test**

Create `services/platform-api/internal/rollup/rollup_integration_test.go`:

```go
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
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `go test ./internal/rollup/ -run TestRunOnce -v`
Expected: FAIL to compile with `undefined: RunOnce`.

- [ ] **Step 3: Implement `rollup.go`**

Create `services/platform-api/internal/rollup/rollup.go`:

```go
// Package rollup keeps telemetry.device_hourly current on a ticker.
//
// The aggregation lives in SQL (telemetry.rollup_hours, migration 000058) so
// it can be rerun by hand over any window; this package only picks the window
// and prunes hours past the rollup retention.
package rollup

import (
	"context"
	"log"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const runTimeout = 10 * time.Minute

// Run rolls up immediately, then every interval until ctx is done. Call it as
// `go rollup.Run(...)`. A failed run is logged and retried on the next tick.
func Run(ctx context.Context, pool *pgxpool.Pool, interval, keep time.Duration) {
	if interval <= 0 {
		interval = 5 * time.Minute
	}
	if keep <= 0 {
		keep = 730 * 24 * time.Hour
	}
	log.Printf("telemetry rollup: every %s, keeping %s", interval, keep)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		runCtx, cancel := context.WithTimeout(ctx, runTimeout)
		if _, err := RunOnce(runCtx, pool, keep, time.Now()); err != nil {
			log.Printf("telemetry rollup: %v", err)
		}
		cancel()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// RunOnce recomputes from two hours before the newest rolled-up hour (late
// Middleware deliveries land there), or from 8 days back when the table is
// empty -- which is the first-deploy backfill over the 7-day raw window.
func RunOnce(ctx context.Context, pool *pgxpool.Pool, keep time.Duration, now time.Time) (int, error) {
	var from time.Time
	if err := pool.QueryRow(ctx,
		`SELECT COALESCE(max(hour_start) - interval '2 hours', $1::timestamptz - interval '8 days') FROM telemetry.device_hourly`,
		now,
	).Scan(&from); err != nil {
		return 0, err
	}
	var upserted int
	if err := pool.QueryRow(ctx, `SELECT telemetry.rollup_hours($1, $2)`, from, now).Scan(&upserted); err != nil {
		return 0, err
	}
	if _, err := pool.Exec(ctx, `DELETE FROM telemetry.device_hourly WHERE hour_start < $1`, now.Add(-keep)); err != nil {
		return upserted, err
	}
	return upserted, nil
}
```

- [ ] **Step 4: Add config fields**

In `services/platform-api/internal/config/config.go`, add these to the struct after `TelemetryRetentionScan time.Duration`:

```go
	RollupInterval         time.Duration
	RollupRetention        time.Duration
```

After the `PLATFORM_TELEMETRY_RETENTION_SCAN` block, add:

```go
	// Hourly rollups outlive raw telemetry so Portfolio Summary can show months.
	if cfg.RollupInterval, err = durationEnv("PLATFORM_ROLLUP_INTERVAL", 5*time.Minute); err != nil {
		return Config{}, err
	}
	if cfg.RollupRetention, err = durationEnv("PLATFORM_ROLLUP_RETENTION", 730*24*time.Hour); err != nil {
		return Config{}, err
	}
```

- [ ] **Step 5: Wire it in main**

In `services/platform-api/cmd/platform-api/main.go`, add the import `"ygate/platform-api/internal/rollup"` next to the `retention` import. After line 63 (`go retention.Run(...)`), add:

```go
	go rollup.Run(ctx, pool, cfg.RollupInterval, cfg.RollupRetention)
```

- [ ] **Step 6: Run the tests and build**

Run: `go test ./internal/rollup/ ./internal/config/ -v && go build ./...`
Expected: PASS and a clean build.

- [ ] **Step 7: Commit**

```bash
git add services/platform-api/internal/rollup/rollup.go services/platform-api/internal/rollup/rollup_integration_test.go services/platform-api/internal/config/config.go services/platform-api/cmd/platform-api/main.go
git commit -m "feat(platform-api): run telemetry rollup on a ticker with 2-year retention"
```

---

### Task 3: `core.PortfolioSummary` + health-signal rules

**Files:**
- Create: `services/platform-api/internal/core/portfolio.go`
- Create: `services/platform-api/internal/core/portfolio_test.go`
- Create: `services/platform-api/internal/core/portfolio_integration_test.go`

**Interfaces:**
- Consumes: `telemetry.device_hourly`, `telemetry.device_role_key`, `telemetry.role_value` (Task 1); `telemetry.raw_register_reading_latest` (existing view); `auth.has_permission` (000055); `s.queries.HasUserPermission`, `New(pool, gatewayhub.New())`, `mustUUID` (existing in package core).
- Produces (used by Task 4 and by the web in sub-project B):
  - `func (s *Service) PortfolioSummary(ctx context.Context, principal auth.Principal, timezone string, now time.Time) (PortfolioSummary, error)`
  - `func (s *Service) HealthSignals(ctx context.Context, principal auth.Principal, timezone string, now time.Time) (HealthSignalList, error)`
  - types `PortfolioSummary`, `PortfolioPlant`, `HealthSignal`, `HealthSignalList` (JSON names as tagged below)
  - pure functions `evaluatePortfolio(plants []PortfolioPlant, localNow time.Time, openAlarms map[string]int) []HealthSignal`, `portfolioDays(now time.Time, location *time.Location) ([]string, time.Time, time.Time)`, `portfolioCapacity(installed *float64, rated float64) (*float64, string)`

- [ ] **Step 1: Write the failing unit tests**

Create `services/platform-api/internal/core/portfolio_test.go`:

```go
package core

import (
	"testing"
	"time"
)

func plantWith(name string, capacity, energyToday float64) PortfolioPlant {
	c := capacity
	return PortfolioPlant{PlantID: name, Name: name, IsActive: true, DeviceCount: 2, DevicesReporting: 2, CapacityKW: &c, EnergyTodayKWh: energyToday}
}

func TestEvaluatePortfolioStatusesAndSignals(t *testing.T) {
	bangkok, _ := time.LoadLocation("Asia/Bangkok")
	noon := time.Date(2026, 11, 30, 12, 0, 0, 0, bangkok)
	// Specific yields 3,3,3,2,1 kWh/kWp -> median 3.
	plants := []PortfolioPlant{
		plantWith("A", 100, 300),
		plantWith("B", 100, 300),
		plantWith("C", 100, 300),
		plantWith("D", 100, 200), // 0.67 of median -> LOW warning
		plantWith("H", 100, 100), // 0.33 of median -> VERY_LOW danger
		{PlantID: "E", Name: "E", IsActive: true, DeviceCount: 3, DevicesReporting: 0},                    // NO_DATA danger
		{PlantID: "F", Name: "F", IsActive: false, DeviceCount: 1},                                        // DISABLED, no signal
		{PlantID: "G", Name: "G", IsActive: true, DeviceCount: 4, DevicesReporting: 3, FaultDevices: 1}, // partial comm + fault, no capacity
	}
	signals := evaluatePortfolio(plants, noon, map[string]int{"A": 2})

	wantStatus := map[string]string{"A": "OK", "B": "OK", "C": "OK", "D": "LOW", "H": "VERY_LOW", "E": "NO_DATA", "F": "DISABLED", "G": "OK"}
	for _, p := range plants {
		if p.Status != wantStatus[p.PlantID] {
			t.Fatalf("plant %s status=%s want %s", p.PlantID, p.Status, wantStatus[p.PlantID])
		}
		if p.PlantID == "G" && p.SpecificYieldToday != nil {
			t.Fatal("plant without capacity must not get a specific yield")
		}
	}

	type key struct{ kind, severity, plant string }
	got := map[key]int{}
	for _, s := range signals {
		got[key{s.Kind, s.Severity, s.PlantID}] = s.Count
	}
	want := map[key]int{
		{"COMM_LOST", "danger", "E"}:        3,
		{"COMM_LOST", "warning", "G"}:       1,
		{"INVERTER_FAULT", "danger", "G"}:   1,
		{"LOW_PERFORMANCE", "danger", "H"}:  0,
		{"LOW_PERFORMANCE", "warning", "D"}: 0,
		{"OPEN_ALARMS", "warning", "A"}:     2,
	}
	if len(got) != len(want) {
		t.Fatalf("signals=%+v", signals)
	}
	for k, count := range want {
		if c, ok := got[k]; !ok || c != count {
			t.Fatalf("missing or wrong signal %+v (count %d) in %+v", k, count, signals)
		}
	}
	seenWarning := false
	for _, s := range signals {
		if s.Severity == "warning" {
			seenWarning = true
		} else if seenWarning {
			t.Fatalf("danger signal sorted after a warning: %+v", signals)
		}
	}
}

func TestEvaluatePortfolioSkipsLowPerformanceBeforeTenAndWithFewPlants(t *testing.T) {
	bangkok, _ := time.LoadLocation("Asia/Bangkok")
	morning := time.Date(2026, 11, 30, 9, 59, 0, 0, bangkok)
	plants := []PortfolioPlant{plantWith("A", 100, 300), plantWith("B", 100, 280), plantWith("C", 100, 10)}
	if signals := evaluatePortfolio(plants, morning, nil); len(signals) != 0 {
		t.Fatalf("before 10:00 want no signals, got %+v", signals)
	}
	noon := morning.Add(2 * time.Hour)
	two := []PortfolioPlant{plantWith("A", 100, 300), plantWith("C", 100, 10)}
	if signals := evaluatePortfolio(two, noon, nil); len(signals) != 0 {
		t.Fatalf("with 2 plants want no low-performance signal, got %+v", signals)
	}
}

func TestPortfolioDays(t *testing.T) {
	bangkok, _ := time.LoadLocation("Asia/Bangkok")
	// 2026-11-30 01:30 Bangkok is still 2026-11-29 in UTC.
	now := time.Date(2026, 11, 29, 18, 30, 0, 0, time.UTC)
	days, start, end := portfolioDays(now, bangkok)
	if days[0] != "2026-11-24" || days[6] != "2026-11-30" || len(days) != 7 {
		t.Fatalf("days=%v", days)
	}
	if !start.Equal(time.Date(2026, 11, 24, 0, 0, 0, 0, bangkok)) || !end.Equal(time.Date(2026, 12, 1, 0, 0, 0, 0, bangkok)) {
		t.Fatalf("start=%s end=%s", start, end)
	}
}

func TestPortfolioCapacity(t *testing.T) {
	installed := 500.0
	zero := 0.0
	if c, src := portfolioCapacity(&installed, 300); *c != 500 || src != "installed" {
		t.Fatalf("installed wins: %v %s", *c, src)
	}
	if c, src := portfolioCapacity(&zero, 300); *c != 300 || src != "rated_power" {
		t.Fatalf("rated fallback: %v %s", *c, src)
	}
	if c, src := portfolioCapacity(nil, 0); c != nil || src != "" {
		t.Fatalf("no capacity: %v %s", c, src)
	}
}
```

- [ ] **Step 2: Run them and confirm they fail**

Run: `go test ./internal/core/ -run "TestEvaluatePortfolio|TestPortfolioDays|TestPortfolioCapacity" -v`
Expected: FAIL to compile with `undefined: PortfolioPlant`.

- [ ] **Step 3: Implement `portfolio.go`**

Create `services/platform-api/internal/core/portfolio.go`:

```go
package core

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
)

// A device with no delivery (received_at) for this long is not reporting.
// The Middleware polls every 5 min, so 30 min means several missed polls.
const portfolioSilentAfter = 30 * time.Minute

type PortfolioSummary struct {
	GeneratedAt        time.Time        `json:"generatedAt"`
	Timezone           string           `json:"timezone"`
	Days               []string         `json:"days"` // 7 local dates, oldest first; last = today
	EnergyTodayKWh     float64          `json:"energyTodayKwh"`
	EnergyYesterdayKWh float64          `json:"energyYesterdayKwh"`
	Energy7dKWh        float64          `json:"energy7dKwh"`
	PowerNowKW         float64          `json:"powerNowKw"`
	PeakTodayKW        float64          `json:"peakTodayKw"`
	PeakTodayHour      *int             `json:"peakTodayHour"`
	CapacityKW         float64          `json:"capacityKw"`
	SpecificYieldToday *float64         `json:"specificYieldToday"`
	PlantCount         int              `json:"plantCount"`
	PlantsReporting    int              `json:"plantsReporting"`
	DeviceCount        int              `json:"deviceCount"`
	DevicesReporting   int              `json:"devicesReporting"`
	HourlyTodayKW      []float64        `json:"hourlyTodayKw"`
	HourlyYesterdayKW  []float64        `json:"hourlyYesterdayKw"`
	Plants             []PortfolioPlant `json:"plants"`
	Signals            []HealthSignal   `json:"signals"`
}

type PortfolioPlant struct {
	PlantID            string     `json:"plantId"`
	Code               string     `json:"code"`
	Name               string     `json:"name"`
	Latitude           *float64   `json:"latitude"`
	Longitude          *float64   `json:"longitude"`
	IsActive           bool       `json:"isActive"`
	DeviceCount        int        `json:"deviceCount"`
	DevicesReporting   int        `json:"devicesReporting"`
	FaultDevices       int        `json:"faultDevices"`
	LastReceivedAt     *time.Time `json:"lastReceivedAt"`
	CapacityKW         *float64   `json:"capacityKw"`
	CapacitySource     string     `json:"capacitySource"` // "installed" | "rated_power" | ""
	PowerNowKW         float64    `json:"powerNowKw"`
	EnergyTodayKWh     float64    `json:"energyTodayKwh"`
	EnergyYesterdayKWh float64    `json:"energyYesterdayKwh"`
	DailyKWh           []float64  `json:"dailyKwh"` // aligned with PortfolioSummary.Days
	SpecificYieldToday *float64   `json:"specificYieldToday"`
	YieldRatio         *float64   `json:"yieldRatio"` // specific yield / portfolio median
	Status             string     `json:"status"`     // OK | LOW | VERY_LOW | NO_DATA | NO_DEVICES | DISABLED
}

type HealthSignal struct {
	Kind      string   `json:"kind"`     // COMM_LOST | LOW_PERFORMANCE | INVERTER_FAULT | OPEN_ALARMS
	Severity  string   `json:"severity"` // danger | warning
	PlantID   string   `json:"plantId"`
	PlantName string   `json:"plantName"`
	Count     int      `json:"count,omitempty"`
	Ratio     *float64 `json:"ratio,omitempty"`
}

type HealthSignalList struct {
	GeneratedAt time.Time      `json:"generatedAt"`
	Signals     []HealthSignal `json:"signals"`
}

const portfolioPlantsSQL = `
SELECT p.id::text, p.code, p.name, p.latitude, p.longitude, p.is_active, p.installed_ac_kw::float8,
       (count(d.id) FILTER (WHERE d.is_active))::int,
       (count(d.id) FILTER (WHERE d.is_active AND l.received_at >= $2))::int,
       max(l.received_at) FILTER (WHERE d.is_active),
       COALESCE(sum(r.rated_kw) FILTER (WHERE d.is_active), 0)::float8,
       COALESCE(sum(r.power_kw) FILTER (WHERE d.is_active AND l.received_at >= $2), 0)::float8,
       (count(d.id) FILTER (WHERE d.is_active AND l.received_at >= $2 AND r.fault <> 0))::int
FROM plant.plant p
LEFT JOIN plant.device d ON d.organization_id = p.organization_id AND d.plant_id = p.id
LEFT JOIN telemetry.raw_register_reading_latest l ON l.organization_id = d.organization_id AND l.device_id = d.id
LEFT JOIN LATERAL (
    SELECT max(telemetry.role_value(l.register_address_map, k.address_key, k.scale, k.value_offset, k.unit)) FILTER (WHERE k.role = 'RATED_POWER') AS rated_kw,
           max(telemetry.role_value(l.register_address_map, k.address_key, k.scale, k.value_offset, k.unit)) FILTER (WHERE k.role = 'AC_POWER') AS power_kw,
           max(telemetry.role_value(l.register_address_map, k.address_key, k.scale, k.value_offset, k.unit)) FILTER (WHERE k.role = 'FAULT_CODE') AS fault
    FROM telemetry.device_role_key k
    WHERE k.organization_id = d.organization_id AND k.device_id = d.id
) r ON true
WHERE auth.has_permission($1, 'read', 'device', p.organization_id, p.id)
GROUP BY p.id
ORDER BY p.name, p.id
LIMIT 200`

const portfolioDailySQL = `
SELECT h.plant_id::text, ((h.hour_start AT TIME ZONE $2)::date)::text, sum(h.energy_kwh)
FROM telemetry.device_hourly h
JOIN plant.plant p ON p.organization_id = h.organization_id AND p.id = h.plant_id
WHERE h.hour_start >= $3 AND h.hour_start < $4
  AND auth.has_permission($1, 'read', 'device', p.organization_id, p.id)
GROUP BY 1, 2`

const portfolioHourlySQL = `
SELECT ((h.hour_start AT TIME ZONE $2)::date)::text, extract(hour FROM h.hour_start AT TIME ZONE $2)::int, COALESCE(sum(h.power_avg_kw), 0)
FROM telemetry.device_hourly h
JOIN plant.plant p ON p.organization_id = h.organization_id AND p.id = h.plant_id
WHERE h.hour_start >= $3 AND h.hour_start < $4 AND p.is_active
  AND auth.has_permission($1, 'read', 'device', p.organization_id, p.id)
GROUP BY 1, 2`

const portfolioOpenAlarmsSQL = `
SELECT e.plant_id::text, count(*)::int
FROM alarm.alarm_event e
JOIN plant.plant p ON p.id = e.plant_id
WHERE e.cleared_at IS NULL
  AND auth.has_permission($1, 'read', 'alarm', p.organization_id, p.id)
GROUP BY e.plant_id`

func (s *Service) PortfolioSummary(ctx context.Context, principal auth.Principal, timezone string, now time.Time) (PortfolioSummary, error) {
	if timezone == "" {
		return PortfolioSummary{}, ErrInvalid
	}
	location, err := time.LoadLocation(timezone)
	if err != nil {
		return PortfolioSummary{}, ErrInvalid
	}
	allowed, err := s.queries.HasUserPermission(ctx, dbgen.HasUserPermissionParams{UserID: principal.UserID, Action: "read", ResourceType: "device"})
	if err != nil {
		return PortfolioSummary{}, fmt.Errorf("check portfolio permission: %w", err)
	}
	if !allowed {
		return PortfolioSummary{}, ErrForbidden
	}

	days, start, end := portfolioDays(now, location)
	summary := PortfolioSummary{
		GeneratedAt: now.UTC(), Timezone: timezone, Days: days,
		HourlyTodayKW: make([]float64, 24), HourlyYesterdayKW: make([]float64, 24),
	}
	plants, err := s.portfolioPlants(ctx, principal.UserID, now.Add(-portfolioSilentAfter))
	if err != nil {
		return PortfolioSummary{}, err
	}

	daily := map[string]map[string]float64{}
	rows, err := s.pool.Query(ctx, portfolioDailySQL, principal.UserID, timezone, start, end)
	if err != nil {
		return PortfolioSummary{}, fmt.Errorf("portfolio daily energy: %w", err)
	}
	for rows.Next() {
		var plantID, day string
		var kwh float64
		if err = rows.Scan(&plantID, &day, &kwh); err != nil {
			rows.Close()
			return PortfolioSummary{}, fmt.Errorf("scan portfolio daily energy: %w", err)
		}
		if daily[plantID] == nil {
			daily[plantID] = map[string]float64{}
		}
		daily[plantID][day] = kwh
	}
	rows.Close()

	rows, err = s.pool.Query(ctx, portfolioHourlySQL, principal.UserID, timezone, start.AddDate(0, 0, 5), end)
	if err != nil {
		return PortfolioSummary{}, fmt.Errorf("portfolio hourly power: %w", err)
	}
	for rows.Next() {
		var day string
		var hour int
		var kw float64
		if err = rows.Scan(&day, &hour, &kw); err != nil {
			rows.Close()
			return PortfolioSummary{}, fmt.Errorf("scan portfolio hourly power: %w", err)
		}
		switch day {
		case days[6]:
			summary.HourlyTodayKW[hour] = kw
		case days[5]:
			summary.HourlyYesterdayKW[hour] = kw
		}
	}
	rows.Close()

	openAlarms := map[string]int{}
	rows, err = s.pool.Query(ctx, portfolioOpenAlarmsSQL, principal.UserID)
	if err != nil {
		return PortfolioSummary{}, fmt.Errorf("portfolio open alarms: %w", err)
	}
	for rows.Next() {
		var plantID string
		var count int
		if err = rows.Scan(&plantID, &count); err != nil {
			rows.Close()
			return PortfolioSummary{}, fmt.Errorf("scan portfolio open alarms: %w", err)
		}
		openAlarms[plantID] = count
	}
	rows.Close()

	for i := range plants {
		p := &plants[i]
		p.DailyKWh = make([]float64, len(days))
		for j, day := range days {
			p.DailyKWh[j] = daily[p.PlantID][day]
		}
		p.EnergyTodayKWh, p.EnergyYesterdayKWh = p.DailyKWh[6], p.DailyKWh[5]
	}
	summary.Signals = evaluatePortfolio(plants, now.In(location), openAlarms)
	summary.Plants = plants

	var energyWithCapacity float64
	for _, p := range plants {
		if !p.IsActive {
			continue
		}
		summary.PlantCount++
		if p.DevicesReporting > 0 {
			summary.PlantsReporting++
		}
		summary.DeviceCount += p.DeviceCount
		summary.DevicesReporting += p.DevicesReporting
		summary.PowerNowKW += p.PowerNowKW
		summary.EnergyTodayKWh += p.EnergyTodayKWh
		summary.EnergyYesterdayKWh += p.EnergyYesterdayKWh
		for _, kwh := range p.DailyKWh {
			summary.Energy7dKWh += kwh
		}
		if p.SpecificYieldToday != nil {
			summary.CapacityKW += *p.CapacityKW
			energyWithCapacity += p.EnergyTodayKWh
		}
	}
	if summary.CapacityKW > 0 {
		yield := energyWithCapacity / summary.CapacityKW
		summary.SpecificYieldToday = &yield
	}
	for hour, kw := range summary.HourlyTodayKW {
		if kw > summary.PeakTodayKW {
			h := hour
			summary.PeakTodayKW, summary.PeakTodayHour = kw, &h
		}
	}
	return summary, nil
}

// HealthSignals feeds the topbar bell.
// ponytail: computes the full summary; split out a lighter query if the bell's
// poll shows up in DB load.
func (s *Service) HealthSignals(ctx context.Context, principal auth.Principal, timezone string, now time.Time) (HealthSignalList, error) {
	summary, err := s.PortfolioSummary(ctx, principal, timezone, now)
	if err != nil {
		return HealthSignalList{}, err
	}
	return HealthSignalList{GeneratedAt: summary.GeneratedAt, Signals: summary.Signals}, nil
}

func (s *Service) portfolioPlants(ctx context.Context, userID pgtype.UUID, silentBefore time.Time) ([]PortfolioPlant, error) {
	rows, err := s.pool.Query(ctx, portfolioPlantsSQL, userID, silentBefore)
	if err != nil {
		return nil, fmt.Errorf("portfolio plants: %w", err)
	}
	defer rows.Close()
	plants := []PortfolioPlant{}
	for rows.Next() {
		var p PortfolioPlant
		var installed *float64
		var rated float64
		var lastReceived pgtype.Timestamptz
		if err = rows.Scan(&p.PlantID, &p.Code, &p.Name, &p.Latitude, &p.Longitude, &p.IsActive, &installed,
			&p.DeviceCount, &p.DevicesReporting, &lastReceived, &rated, &p.PowerNowKW, &p.FaultDevices); err != nil {
			return nil, fmt.Errorf("scan portfolio plant: %w", err)
		}
		if lastReceived.Valid {
			t := lastReceived.Time
			p.LastReceivedAt = &t
		}
		p.CapacityKW, p.CapacitySource = portfolioCapacity(installed, rated)
		plants = append(plants, p)
	}
	return plants, rows.Err()
}

// portfolioDays returns the last 7 local dates (oldest first) and the UTC
// instants of local midnight 6 days ago and local midnight tomorrow.
func portfolioDays(now time.Time, location *time.Location) ([]string, time.Time, time.Time) {
	local := now.In(location)
	today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, location)
	days := make([]string, 7)
	for i := range days {
		days[i] = today.AddDate(0, 0, i-6).Format("2006-01-02")
	}
	return days, today.AddDate(0, 0, -6), today.AddDate(0, 0, 1)
}

// portfolioCapacity prefers the entered AC capacity; every plant in the field
// has it blank today, so the sum of the inverters' rated power stands in.
func portfolioCapacity(installed *float64, rated float64) (*float64, string) {
	if installed != nil && *installed > 0 {
		v := *installed
		return &v, "installed"
	}
	if rated > 0 {
		return &rated, "rated_power"
	}
	return nil, ""
}

// evaluatePortfolio sets each plant's Status, SpecificYieldToday and
// YieldRatio, and returns the bell's signals, danger first.
func evaluatePortfolio(plants []PortfolioPlant, localNow time.Time, openAlarms map[string]int) []HealthSignal {
	signals := []HealthSignal{}
	var yields []float64
	for i := range plants {
		p := &plants[i]
		switch {
		case !p.IsActive:
			p.Status = "DISABLED"
			continue
		case p.DeviceCount == 0:
			p.Status = "NO_DEVICES"
			continue
		case p.DevicesReporting == 0:
			p.Status = "NO_DATA"
			signals = append(signals, HealthSignal{Kind: "COMM_LOST", Severity: "danger", PlantID: p.PlantID, PlantName: p.Name, Count: p.DeviceCount})
		default:
			p.Status = "OK"
			if missing := p.DeviceCount - p.DevicesReporting; missing > 0 {
				signals = append(signals, HealthSignal{Kind: "COMM_LOST", Severity: "warning", PlantID: p.PlantID, PlantName: p.Name, Count: missing})
			}
			if p.CapacityKW != nil {
				yield := p.EnergyTodayKWh / *p.CapacityKW
				p.SpecificYieldToday = &yield
				yields = append(yields, yield)
			}
		}
		if p.FaultDevices > 0 {
			signals = append(signals, HealthSignal{Kind: "INVERTER_FAULT", Severity: "danger", PlantID: p.PlantID, PlantName: p.Name, Count: p.FaultDevices})
		}
		if n := openAlarms[p.PlantID]; n > 0 {
			signals = append(signals, HealthSignal{Kind: "OPEN_ALARMS", Severity: "warning", PlantID: p.PlantID, PlantName: p.Name, Count: n})
		}
	}
	// Comparing against the portfolio median cancels out the weather; it needs
	// a few plants and some daylight before the numbers mean anything.
	if localNow.Hour() >= 10 && len(yields) >= 3 {
		sort.Float64s(yields)
		median := yields[len(yields)/2]
		if len(yields)%2 == 0 {
			median = (yields[len(yields)/2-1] + yields[len(yields)/2]) / 2
		}
		if median > 0 {
			for i := range plants {
				p := &plants[i]
				if p.SpecificYieldToday == nil {
					continue
				}
				ratio := *p.SpecificYieldToday / median
				p.YieldRatio = &ratio
				switch {
				case ratio < 0.6:
					p.Status = "VERY_LOW"
					signals = append(signals, HealthSignal{Kind: "LOW_PERFORMANCE", Severity: "danger", PlantID: p.PlantID, PlantName: p.Name, Ratio: &ratio})
				case ratio < 0.8:
					p.Status = "LOW"
					signals = append(signals, HealthSignal{Kind: "LOW_PERFORMANCE", Severity: "warning", PlantID: p.PlantID, PlantName: p.Name, Ratio: &ratio})
				}
			}
		}
	}
	sort.SliceStable(signals, func(a, b int) bool {
		if signals[a].Severity != signals[b].Severity {
			return signals[a].Severity == "danger"
		}
		return signals[a].PlantName < signals[b].PlantName
	})
	return signals
}
```

- [ ] **Step 4: Run the unit tests and confirm they pass**

Run: `go test ./internal/core/ -run "TestEvaluatePortfolio|TestPortfolioDays|TestPortfolioCapacity" -v`
Expected: PASS.

- [ ] **Step 5: Write the SQL integration test (exercises the plant, daily and hourly queries)**

Create `services/platform-api/internal/core/portfolio_integration_test.go`. The System Admin role id `00000000-0000-4000-8000-000000000201` and the `New(pool, gatewayhub.New())` call both come from `plants_integration_test.go`.

```go
package core

import (
	"context"
	"os"
	"testing"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/gatewayhub"
	"ygate/platform-api/internal/testdb"
)

func TestPortfolioSummaryAgainstPostgreSQL(t *testing.T) {
	databaseURL := os.Getenv("PLATFORM_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("PLATFORM_TEST_DATABASE_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	pool := testdb.Disposable(t, ctx, databaseURL)

	const (
		org     = "60000000-0000-4000-8000-000000000001"
		admin   = "60000000-0000-4000-8000-000000000011"
		gateway = "60000000-0000-4000-8000-000000000002"
		plant   = "60000000-0000-4000-8000-000000000003"
		profile = "60000000-0000-4000-8000-000000000004"
		device  = "60000000-0000-4000-8000-000000000005"
		batch   = "60000000-0000-4000-8000-000000000006"
	)
	const setup = `
INSERT INTO organization(id,code,name) VALUES ('` + org + `','PORTFOLIO','Portfolio Test');
INSERT INTO auth.app_user(id,organization_id,email,display_name,password_hash)
VALUES ('` + admin + `','` + org + `','admin@portfolio.invalid','Admin','unused');
INSERT INTO auth.user_role(id,organization_id,user_id,role_id)
VALUES ('60000000-0000-4000-8000-000000000021',NULL,'` + admin + `','00000000-0000-4000-8000-000000000201');
INSERT INTO auth.middleware_client(id,organization_id,name,key_prefix,key_hash,auto_onboard)
VALUES ('` + gateway + `','` + org + `','Portfolio Gateway','ygm_pppppppp','\x00'::bytea,true);
INSERT INTO plant.plant(id,organization_id,code,name,timezone,latitude,longitude)
VALUES ('` + plant + `','` + org + `','PF-PLANT','Portfolio Plant','Asia/Bangkok',13.7,100.5);
INSERT INTO plant.register_profile(id,organization_id,name) VALUES ('` + profile + `','` + org + `','Portfolio Profile');
INSERT INTO plant.register_profile_address(id,organization_id,profile_id,address_key,display_name,unit,scale,role) VALUES
 (gen_random_uuid(),'` + org + `','` + profile + `','reg32080','Active power','W',1,'AC_POWER'),
 (gen_random_uuid(),'` + org + `','` + profile + `','reg30075','Pmax','kW',1,'RATED_POWER');
INSERT INTO plant.device_model(id,organization_id,manufacturer,model,device_type,register_profile_id)
VALUES ('` + profile + `','` + org + `','Test','PF-1','Inverter','` + profile + `');
INSERT INTO plant.device(id,organization_id,plant_id,device_model_id,external_id,name)
VALUES ('` + device + `','` + org + `','` + plant + `','` + profile + `','PF-INV-1','Portfolio Inverter');
INSERT INTO telemetry.telemetry_ingest_batch(id,organization_id,middleware_client_id,idempotency_key,payload_hash,received_at)
VALUES ('` + batch + `','` + org + `','` + gateway + `','pf-batch','\x00'::bytea,now());
`
	if _, err := pool.Exec(ctx, setup); err != nil {
		t.Fatal(err)
	}

	bangkok, _ := time.LoadLocation("Asia/Bangkok")
	local := time.Now().In(bangkok)
	todayNoon := time.Date(local.Year(), local.Month(), local.Day(), 12, 0, 0, 0, bangkok)
	// Latest reading: 50 kW of a 100 kW inverter, received just now.
	if _, err := pool.Exec(ctx, `
INSERT INTO telemetry.raw_register_reading(
    id,organization_id,plant_id,device_id,middleware_client_id,ingest_batch_id,
    gateway_id,external_key,observed_at,register_address_map,parameter_count)
VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,'GW-PF','pf-1',now() - interval '1 minute','{"32080": 50000, "30075": 100}'::jsonb,2)`,
		org, plant, device, gateway, batch); err != nil {
		t.Fatal(err)
	}
	// Two rollup hours "today" (local 12:00 and 13:00). They are inserted
	// directly, so the test does not depend on the wall-clock hour.
	for _, hour := range []struct {
		at         time.Time
		kwh, avgKW float64
	}{{todayNoon, 40, 40}, {todayNoon.Add(time.Hour), 60, 60}} {
		if _, err := pool.Exec(ctx, `
INSERT INTO telemetry.device_hourly(device_id,hour_start,organization_id,plant_id,energy_kwh,power_avg_kw,power_max_kw,samples)
VALUES ($1,$2,$3,$4,$5,$6,$6,12)`, device, hour.at, org, plant, hour.kwh, hour.avgKW); err != nil {
			t.Fatal(err)
		}
	}

	service := New(pool, gatewayhub.New())
	principal := auth.Principal{UserID: mustUUID(t, admin), OrganizationID: mustUUID(t, org)}
	summary, err := service.PortfolioSummary(ctx, principal, "Asia/Bangkok", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if len(summary.Plants) != 1 {
		t.Fatalf("plants=%+v", summary.Plants)
	}
	p := summary.Plants[0]
	if p.EnergyTodayKWh != 100 || p.CapacitySource != "rated_power" || p.CapacityKW == nil || *p.CapacityKW != 100 ||
		p.PowerNowKW != 50 || p.DevicesReporting != 1 || p.Latitude == nil || *p.Latitude != 13.7 {
		t.Fatalf("plant=%+v", p)
	}
	if summary.HourlyTodayKW[13] != 60 || summary.PeakTodayKW != 60 || summary.PeakTodayHour == nil || *summary.PeakTodayHour != 13 {
		t.Fatalf("hourly=%v peak=%v@%v", summary.HourlyTodayKW, summary.PeakTodayKW, summary.PeakTodayHour)
	}
	if summary.SpecificYieldToday == nil || *summary.SpecificYieldToday != 1 {
		t.Fatalf("specific yield=%v, want 1 kWh/kWp", summary.SpecificYieldToday)
	}
	if _, err = service.PortfolioSummary(ctx, principal, "Not/AZone", time.Now()); err != ErrInvalid {
		t.Fatalf("bad timezone err=%v, want ErrInvalid", err)
	}
}
```

- [ ] **Step 6: Run the core tests**

Run: `go test ./internal/core/ -run "Portfolio" -v`
Expected: PASS (the integration test is skipped when `PLATFORM_TEST_DATABASE_URL` is unset).

- [ ] **Step 7: Commit**

```bash
git add services/platform-api/internal/core/portfolio.go services/platform-api/internal/core/portfolio_test.go services/platform-api/internal/core/portfolio_integration_test.go
git commit -m "feat(platform-api): portfolio summary and health signal rules"
```

---

### Task 4: HTTP routes + OpenAPI contract

**Files:**
- Create: `services/platform-api/internal/httpapi/portfolio.go`
- Modify: `services/platform-api/internal/httpapi/server.go:137` (register two routes after `GET /api/v1/dashboard/overview`)
- Modify: `packages/api-contracts/platform-api.yaml` (paths after the `/api/v1/dashboard/overview:` block at ~3289; schemas after `DashboardOverview:` at ~5735)

**Interfaces:**
- Consumes: `core.Service.PortfolioSummary` and `core.Service.HealthSignals` (Task 3); existing `authenticated`, `writeJSON`, `writeCoreError`.
- Produces: `GET /api/v1/portfolio/summary?tz=` → `core.PortfolioSummary`; `GET /api/v1/health-signals?tz=` → `core.HealthSignalList`.

- [ ] **Step 1: Register the routes first (the contract test fails)**

In `server.go`, directly after the `GET /api/v1/dashboard/overview` line, add:

```go
		mux.HandleFunc("GET /api/v1/portfolio/summary", authenticated(pool, sessionIdleTimeout, false, portfolioSummaryHandler(registryService)))
		mux.HandleFunc("GET /api/v1/health-signals", authenticated(pool, sessionIdleTimeout, false, healthSignalsHandler(registryService)))
```

- [ ] **Step 2: Write the handlers**

Create `services/platform-api/internal/httpapi/portfolio.go`:

```go
package httpapi

import (
	"context"
	"net/http"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type portfolioReader interface {
	PortfolioSummary(context.Context, auth.Principal, string, time.Time) (core.PortfolioSummary, error)
	HealthSignals(context.Context, auth.Principal, string, time.Time) (core.HealthSignalList, error)
}

// Every plant in the field runs on Bangkok time; ?tz= overrides it for the
// day boundaries of "today" and the 7-day series.
func portfolioTimezone(r *http.Request) string {
	if tz := r.URL.Query().Get("tz"); tz != "" {
		return tz
	}
	return "Asia/Bangkok"
}

func portfolioSummaryHandler(service portfolioReader) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		summary, err := service.PortfolioSummary(r.Context(), principal, portfolioTimezone(r), time.Now())
		if writeCoreError(w, err, "timezone") {
			return
		}
		writeJSON(w, http.StatusOK, summary)
	}
}

func healthSignalsHandler(service portfolioReader) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		signals, err := service.HealthSignals(r.Context(), principal, portfolioTimezone(r), time.Now())
		if writeCoreError(w, err, "timezone") {
			return
		}
		writeJSON(w, http.StatusOK, signals)
	}
}
```

- [ ] **Step 3: Run the contract test and confirm it fails**

Run: `go test ./internal/httpapi/ -run TestOpenAPIPathsMatchRegisteredRoutes -v`
Expected: FAIL with `registered routes missing from OpenAPI: GET /api/v1/health-signals, GET /api/v1/portfolio/summary`.

- [ ] **Step 4: Document the routes in the contract**

In `packages/api-contracts/platform-api.yaml`, after the whole `/api/v1/dashboard/overview:` path block (before the next `  /api/...:` line), add:

```yaml
  /api/v1/portfolio/summary:
    get:
      operationId: getPortfolioSummary
      summary: Return permission-scoped portfolio KPIs, 24h power curves, 7-day energy per plant and health signals from telemetry.device_hourly
      security:
        - cookieAuth: []
      parameters:
        - name: tz
          in: query
          required: false
          schema:
            type: string
            default: Asia/Bangkok
          description: IANA timezone for "today" and the 7-day day boundaries
      responses:
        "200":
          description: Portfolio summary
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/PortfolioSummary"
        "400":
          description: Unknown timezone
        "401":
          description: Authentication required
        "403":
          description: Caller lacks device:read
  /api/v1/health-signals:
    get:
      operationId: getHealthSignals
      summary: Return the topbar bell's signals (communication lost, low performance, inverter fault, open alarms), danger first
      security:
        - cookieAuth: []
      parameters:
        - name: tz
          in: query
          required: false
          schema:
            type: string
            default: Asia/Bangkok
      responses:
        "200":
          description: Active signals
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/HealthSignalList"
        "400":
          description: Unknown timezone
        "401":
          description: Authentication required
        "403":
          description: Caller lacks device:read
```

Under `components: schemas:`, directly before `    DashboardOverview:`, add:

```yaml
    HealthSignal:
      type: object
      required: [kind, severity, plantId, plantName]
      properties:
        kind: { type: string, enum: [COMM_LOST, LOW_PERFORMANCE, INVERTER_FAULT, OPEN_ALARMS] }
        severity: { type: string, enum: [danger, warning] }
        plantId: { type: string, format: uuid }
        plantName: { type: string }
        count: { type: integer, description: Devices or alarms involved }
        ratio: { type: number, description: Specific yield divided by the portfolio median (LOW_PERFORMANCE only) }
    HealthSignalList:
      type: object
      required: [generatedAt, signals]
      properties:
        generatedAt: { type: string, format: date-time }
        signals: { type: array, items: { $ref: "#/components/schemas/HealthSignal" } }
    PortfolioPlant:
      type: object
      required: [plantId, code, name, isActive, deviceCount, devicesReporting, faultDevices, capacitySource, powerNowKw, energyTodayKwh, energyYesterdayKwh, dailyKwh, status]
      properties:
        plantId: { type: string, format: uuid }
        code: { type: string }
        name: { type: string }
        latitude: { type: number, nullable: true }
        longitude: { type: number, nullable: true }
        isActive: { type: boolean }
        deviceCount: { type: integer }
        devicesReporting: { type: integer }
        faultDevices: { type: integer }
        lastReceivedAt: { type: string, format: date-time, nullable: true }
        capacityKw: { type: number, nullable: true }
        capacitySource: { type: string, enum: [installed, rated_power, ""] }
        powerNowKw: { type: number }
        energyTodayKwh: { type: number }
        energyYesterdayKwh: { type: number }
        dailyKwh: { type: array, items: { type: number }, description: Aligned with PortfolioSummary.days }
        specificYieldToday: { type: number, nullable: true }
        yieldRatio: { type: number, nullable: true }
        status: { type: string, enum: [OK, LOW, VERY_LOW, NO_DATA, NO_DEVICES, DISABLED] }
    PortfolioSummary:
      type: object
      required: [generatedAt, timezone, days, energyTodayKwh, energyYesterdayKwh, energy7dKwh, powerNowKw, peakTodayKw, capacityKw, plantCount, plantsReporting, deviceCount, devicesReporting, hourlyTodayKw, hourlyYesterdayKw, plants, signals]
      properties:
        generatedAt: { type: string, format: date-time }
        timezone: { type: string }
        days: { type: array, items: { type: string, format: date }, description: 7 local dates, oldest first; the last is today }
        energyTodayKwh: { type: number }
        energyYesterdayKwh: { type: number }
        energy7dKwh: { type: number }
        powerNowKw: { type: number }
        peakTodayKw: { type: number }
        peakTodayHour: { type: integer, nullable: true }
        capacityKw: { type: number }
        specificYieldToday: { type: number, nullable: true }
        plantCount: { type: integer }
        plantsReporting: { type: integer }
        deviceCount: { type: integer }
        devicesReporting: { type: integer }
        hourlyTodayKw: { type: array, items: { type: number }, minItems: 24, maxItems: 24 }
        hourlyYesterdayKw: { type: array, items: { type: number }, minItems: 24, maxItems: 24 }
        plants: { type: array, items: { $ref: "#/components/schemas/PortfolioPlant" } }
        signals: { type: array, items: { $ref: "#/components/schemas/HealthSignal" } }
```

- [ ] **Step 5: Run the full platform-api test suite**

Run: `go test ./... ` (from `services/platform-api`)
Expected: PASS. Integration tests skip without `PLATFORM_TEST_DATABASE_URL`; run once with it set to the local DB as well.

- [ ] **Step 6: Manual check against a dev copy**

Start platform-api against the local dev DB. The first tick backfills, and the log shows `telemetry rollup: every 5m0s, keeping 17520h0m0s`. Then:

```bash
curl -s -b cookies.txt "http://127.0.0.1:44440/api/v1/portfolio/summary" | python -m json.tool | head -40
curl -s -b cookies.txt "http://127.0.0.1:44440/api/v1/health-signals"
curl -s -o /dev/null -w "%{http_code}\n" -b cookies.txt "http://127.0.0.1:44440/api/v1/portfolio/summary?tz=Not/AZone"   # expect 400
```

If the local DB is a copy of 192.168.1.172 data, check the results against the spec's figures for 2026-11-30: `energyTodayKwh` ≈ 39,472 for that date's Huawei plants, SURETEX `status` = `VERY_LOW`, and 6 `COMM_LOST` danger signals.

- [ ] **Step 7: Commit**

```bash
git add services/platform-api/internal/httpapi/portfolio.go services/platform-api/internal/httpapi/server.go packages/api-contracts/platform-api.yaml
git commit -m "feat(platform-api): expose portfolio summary and health signals endpoints"
```

---

## Not in this plan (later sub-projects)

- B: Portfolio Summary page (`apps/web`) that consumes `/portfolio/summary`, plus the topbar bell that polls `/health-signals`.
- C: `useScope()` shared scope with URL and localStorage.
- D: menu regrouping, setup checklist, and the Device Models "Register roles" tab (writes `register_profile_address.role` for ABB, SMA and SolarEdge).
- E: `GET /api/v1/plants/{id}/summary`, plus the Site Dashboard, Analytics and Reports refinements.
