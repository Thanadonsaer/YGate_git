package core

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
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

	// Forecast: two hours of history is too little to fit, so it falls back to kWp x 0.8.
	weather := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var stamps, values []string
		for at := time.Now().UTC().Truncate(time.Hour).AddDate(0, 0, -15); at.Before(time.Now().AddDate(0, 0, 4)); at = at.Add(time.Hour) {
			stamps = append(stamps, `"`+at.Format("2006-01-02T15:04")+`"`)
			values = append(values, "500")
		}
		_, _ = w.Write([]byte(`{"hourly":{"time":[` + strings.Join(stamps, ",") + `],"shortwave_radiation":[` + strings.Join(values, ",") + `]}}`))
	}))
	defer weather.Close()
	previousURL := openMeteoURL
	openMeteoURL = weather.URL
	defer func() { openMeteoURL = previousURL }()
	forecast, err := service.PlantForecast(ctx, principal, plant, "Asia/Bangkok", time.Now())
	if err != nil || forecast.Calibration != "capacity" || forecast.FactorKWhPerWh != 0.08 || len(forecast.Days) != 10 || len(forecast.Hours) != 72 {
		t.Fatalf("forecast calibration=%q factor=%v days=%d hours=%d err=%v", forecast.Calibration, forecast.FactorKWhPerWh, len(forecast.Days), len(forecast.Hours), err)
	}
	if got := forecast.Days[8].ForecastKWh; got != 24*500*0.08 {
		t.Fatalf("tomorrow forecast %v kWh, want %v", got, 24*500*0.08)
	}

	// Setup checklist: model lacks a yield role, plant has a gateway link but no kWp.
	checklist, err := service.PlantSetupChecklist(ctx, principal)
	if err != nil || len(checklist) != 1 || checklist[0].Roles || !checklist[0].DeviceModels || !checklist[0].Gateway || checklist[0].Capacity || len(checklist[0].MissingRoleModels) != 1 {
		t.Fatalf("checklist=%+v err=%v", checklist, err)
	}
	// Register roles: replacing the set clears roles left out of it.
	roles, err := service.SetDeviceModelRoles(ctx, principal, profile, map[string]string{"AC_POWER": "reg30075"}, nil)
	if err != nil || len(roles) != 1 || roles["AC_POWER"] != "reg30075" {
		t.Fatalf("roles=%v err=%v, want only AC_POWER=reg30075", roles, err)
	}
	if _, err = service.SetDeviceModelRoles(ctx, principal, profile, map[string]string{"AC_POWER": "reg99999"}, nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("unknown address err=%v, want ErrInvalid", err)
	}
	if _, err = service.SetDeviceModelRoles(ctx, principal, profile, map[string]string{"NOPE": "reg30075"}, nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("unknown role err=%v, want ErrInvalid", err)
	}

	// Tariff + monthly report: today's two rollup hours (40 + 60 kWh) priced at a flat 4 THB.
	if tariff, err := service.PlantTariff(ctx, principal, plant); err != nil || tariff.Configured || tariff.VatPct != 7 {
		t.Fatalf("default tariff=%+v err=%v", tariff, err)
	}
	if _, err = service.UpdatePlantTariff(ctx, principal, plant, Tariff{Currency: "thb", RatePeak: 4, VatPct: 7, BuyerName: "Buyer Co."}, nil); err != nil {
		t.Fatal(err)
	}
	if _, err = service.UpdatePlantTariff(ctx, principal, plant, Tariff{Currency: "THB", DiscountPct: 120}, nil); !errors.Is(err, ErrInvalid) {
		t.Fatalf("discount 120%% err=%v, want ErrInvalid", err)
	}
	report, err := service.PlantMonthlyReport(ctx, principal, plant, todayNoon.Format("2006-01"), "Asia/Bangkok", time.Now())
	if err != nil || report.TotalKWh != 100 || report.PeakKWh+report.OffPeakKWh != 100 || report.Tariff.Currency != "THB" || report.GrandTotal != 428 || report.DaysWithData != 1 {
		t.Fatalf("report total=%v peak=%v off=%v grand=%v days=%d err=%v", report.TotalKWh, report.PeakKWh, report.OffPeakKWh, report.GrandTotal, report.DaysWithData, err)
	}
	if _, err = service.PlantMonthlyReport(ctx, principal, plant, "2026-13", "Asia/Bangkok", time.Now()); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bad month err=%v", err)
	}

	// Plant summary: today's 100 kWh lands on the one inverter and in the plant totals.
	plantSummary, err := service.PlantSummary(ctx, principal, plant, "Asia/Bangkok", time.Now())
	if err != nil || len(plantSummary.Inverters) != 1 || plantSummary.DailyKWh[6] != 100 || plantSummary.Inverters[0].EnergyTodayKWh != 100 || plantSummary.HourlyTodayKW[12] != 40 {
		t.Fatalf("plant summary=%+v err=%v", plantSummary, err)
	}
	if _, err = service.PlantSummary(ctx, principal, "60000000-0000-4000-8000-0000000000ff", "Asia/Bangkok", time.Now()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("unknown plant err=%v", err)
	}

	// Data history: pull audits of the plant's gateway, bucketed by Bangkok day.
	// 2026-08-04 23:30 Bangkok and 2026-08-05 01:00 Bangkok land on different
	// days; a pull that accepted nothing and one with a non-numeric count drop out.
	if _, err = pool.Exec(ctx, `
INSERT INTO audit_log(organization_id,action,target_type,target_id,after_data,occurred_at) VALUES
 ($2,'device.created','device',$4,jsonb_build_object('plantId',$3::text),'2026-08-03T10:00:00+07:00'),
 ($2,'middleware.pull.succeeded','middleware_client',$1,'{"accepted":3}','2026-08-04T23:30:00+07:00'),
 ($2,'middleware.pull.succeeded','middleware_client',$1,'{"accepted":2}','2026-08-05T01:00:00+07:00'),
 ($2,'middleware.pull.succeeded','middleware_client',$1,'{"accepted":4}','2026-08-05T09:00:00+07:00'),
 ($2,'middleware.pull.succeeded','middleware_client',$1,'{"accepted":0}','2026-08-06T09:00:00+07:00'),
 ($2,'middleware.pull.succeeded','middleware_client',$1,'{"accepted":"x"}','2026-08-06T10:00:00+07:00')`,
		gateway, org, plant, device); err != nil {
		t.Fatal(err)
	}
	history, err := service.PlantDataHistory(ctx, principal, plant, "Asia/Bangkok", time.Now())
	if err != nil || len(history.Days) != 2 || history.Days[0].Date != "2026-08-04" || history.Days[0].Batches != 3 ||
		history.Days[1].Date != "2026-08-05" || history.Days[1].Batches != 6 || history.Days[1].Pulls != 2 ||
		len(history.Gateways) != 1 || history.Gateways[0] != "Portfolio Gateway" ||
		history.FirstDeviceAddedAt == nil || history.FirstReceivedAt == nil || !history.FirstReceivedAt.Equal(history.Days[0].First) ||
		history.LoggingSince == nil || history.PlantCreatedAt == nil {
		t.Fatalf("data history=%+v err=%v", history, err)
	}
	if _, err = service.PlantDataHistory(ctx, principal, plant, "Not/AZone", time.Now()); !errors.Is(err, ErrInvalid) {
		t.Fatalf("bad timezone err=%v, want ErrInvalid", err)
	}
}
