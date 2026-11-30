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
	summary, err := service.PortfolioSummary(ctx, principal, "Asia/Bangkok", nil, time.Now())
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
	if _, err = service.PortfolioSummary(ctx, principal, "Not/AZone", nil, time.Now()); err != ErrInvalid {
		t.Fatalf("bad timezone err=%v, want ErrInvalid", err)
	}

	// Site filter: another plant's id matches nothing; a malformed id is rejected.
	filtered, err := service.PortfolioSummary(ctx, principal, "Asia/Bangkok", []string{"60000000-0000-4000-8000-0000000000ff"}, time.Now())
	if err != nil || len(filtered.Plants) != 0 || filtered.EnergyTodayKWh != 0 {
		t.Fatalf("filtered=%+v err=%v, want no plants", filtered.Plants, err)
	}
	if _, err = service.PortfolioSummary(ctx, principal, "Asia/Bangkok", []string{"nope"}, time.Now()); err != ErrInvalid {
		t.Fatalf("bad plant id err=%v, want ErrInvalid", err)
	}

	// Overnight the gateway only sends a heartbeat. With a 1h heartbeat a
	// 50-minute-old delivery is still "reporting"; without a gateway link the
	// 30-minute floor applies and it is not.
	if _, err = pool.Exec(ctx, `UPDATE telemetry.raw_register_reading SET received_at = now() - interval '50 minutes' WHERE device_id = $1`, device); err != nil {
		t.Fatal(err)
	}
	if summary, err = service.PortfolioSummary(ctx, principal, "Asia/Bangkok", nil, time.Now()); err != nil || summary.Plants[0].DevicesReporting != 0 {
		t.Fatalf("no gateway link: reporting=%d err=%v, want 0", summary.Plants[0].DevicesReporting, err)
	}
	if _, err = pool.Exec(ctx, `UPDATE auth.middleware_client SET idle_heartbeat_seconds = 3600 WHERE id = $1`, gateway); err != nil {
		t.Fatal(err)
	}
	if _, err = pool.Exec(ctx, `INSERT INTO middleware_gateway.middleware_plant(middleware_client_id, organization_id, plant_id) VALUES ($1, $2, $3)`, gateway, org, plant); err != nil {
		t.Fatal(err)
	}
	if summary, err = service.PortfolioSummary(ctx, principal, "Asia/Bangkok", nil, time.Now()); err != nil || summary.Plants[0].DevicesReporting != 1 {
		t.Fatalf("1h heartbeat: reporting=%d err=%v, want 1", summary.Plants[0].DevicesReporting, err)
	}

	// No saved energy flow: PV is suggested from the AC_POWER register role.
	flow, err := service.EnergyFlow(ctx, principal, plant)
	if err != nil || flow.Configured || len(flow.PV) != 1 || flow.PV[0].DeviceID != device || flow.PV[0].PointKey != "reg32080" {
		t.Fatalf("flow=%+v err=%v, want one suggested reg32080 PV binding", flow, err)
	}

	// Aggregate: two readings in one hour bucket come back as their average.
	start := time.Date(2026, 1, 5, 3, 0, 0, 0, time.UTC)
	for i, watts := range []int{1000, 3000} {
		if _, err := pool.Exec(ctx, `
INSERT INTO telemetry.raw_register_reading(
    id,organization_id,plant_id,device_id,middleware_client_id,ingest_batch_id,
    gateway_id,external_key,observed_at,register_address_map,parameter_count)
VALUES (gen_random_uuid(),$1,$2,$3,$4,$5,'GW-PF',$6,$7,jsonb_build_object('32080',$8::int),1)`,
			org, plant, device, gateway, batch, "agg-"+string(rune('a'+i)), start.Add(time.Duration(i*10)*time.Minute), watts); err != nil {
			t.Fatal(err)
		}
	}
	agg, err := service.TelemetryAggregate(ctx, principal, plant, device, start, start.Add(2*time.Hour), time.Hour)
	if err != nil || len(agg.Data) != 1 || !agg.Data[0].ObservedAt.Equal(start) {
		t.Fatalf("aggregate=%+v err=%v, want one bucket at %s", agg, err, start)
	}
	found := false
	for _, value := range agg.Data[0].DataItemMap {
		found = found || value == 2000
	}
	if !found {
		t.Fatalf("aggregate bucket %+v has no 2000 W average", agg.Data[0].DataItemMap)
	}
	if _, err := service.TelemetryAggregate(ctx, principal, plant, device, start, start.Add(24*time.Hour), time.Second); err != ErrInvalid {
		t.Fatalf("sub-minute bucket err=%v, want ErrInvalid", err)
	}
}
