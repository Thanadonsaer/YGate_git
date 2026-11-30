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
