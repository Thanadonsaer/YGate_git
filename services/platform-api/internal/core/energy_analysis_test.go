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

func TestDaylightHours(t *testing.T) {
	bangkok, _ := time.LoadLocation("Asia/Bangkok")
	day := time.Date(2026, 11, 2, 0, 0, 0, 0, bangkok)
	if got := daylightHours(day, day.AddDate(0, 0, 2), bangkok); got != 24 {
		t.Fatalf("two days = %d, want 24", got)
	}
	// 05:30-08:00 local: only the 06:00 and 07:00 hours start inside.
	if got := daylightHours(day.Add(330*time.Minute), day.Add(8*time.Hour), bangkok); got != 2 {
		t.Fatalf("05:30-08:00 = %d, want 2", got)
	}
	if got := daylightHours(day.Add(18*time.Hour), day.Add(24*time.Hour), bangkok); got != 0 {
		t.Fatalf("evening = %d, want 0", got)
	}
}

func TestEnergyAnalysisAgainstPostgreSQL(t *testing.T) {
	databaseURL := os.Getenv("PLATFORM_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("PLATFORM_TEST_DATABASE_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()
	pool := testdb.Disposable(t, ctx, databaseURL)

	const (
		org     = "61000000-0000-4000-8000-000000000001"
		admin   = "61000000-0000-4000-8000-000000000011"
		plant   = "61000000-0000-4000-8000-000000000003"
		profile = "61000000-0000-4000-8000-000000000004"
		device  = "61000000-0000-4000-8000-000000000005"
		meter   = "61000000-0000-4000-8000-000000000006"
	)
	if _, err := pool.Exec(ctx, `
INSERT INTO organization(id,code,name) VALUES ('`+org+`','EA','Energy Analysis Test');
INSERT INTO auth.app_user(id,organization_id,email,display_name,password_hash)
VALUES ('`+admin+`','`+org+`','admin@ea.invalid','Admin','unused');
INSERT INTO auth.user_role(id,organization_id,user_id,role_id)
VALUES ('61000000-0000-4000-8000-000000000021',NULL,'`+admin+`','00000000-0000-4000-8000-000000000201');
INSERT INTO plant.plant(id,organization_id,code,name,timezone) VALUES ('`+plant+`','`+org+`','EA-PLANT','EA Plant','Asia/Bangkok');
INSERT INTO plant.register_profile(id,organization_id,name) VALUES ('`+profile+`','`+org+`','EA Profile');
INSERT INTO plant.register_profile_address(id,organization_id,profile_id,address_key,display_name,unit,scale,role) VALUES
 (gen_random_uuid(),'`+org+`','`+profile+`','reg32080','Active power','W',1,'AC_POWER');
INSERT INTO plant.device_model(id,organization_id,manufacturer,model,device_type,register_profile_id)
VALUES ('`+profile+`','`+org+`','Test','EA-1','Inverter','`+profile+`');
INSERT INTO plant.register_profile(id,organization_id,name) VALUES ('`+meter+`','`+org+`','EA Meter Profile');
INSERT INTO plant.device_model(id,organization_id,manufacturer,model,device_type,register_profile_id)
VALUES ('`+meter+`','`+org+`','Test','EA-METER','Meter','`+meter+`');
INSERT INTO plant.device(id,organization_id,plant_id,device_model_id,external_id,name) VALUES
 ('`+device+`','`+org+`','`+plant+`','`+profile+`','EA-INV-1','EA Inverter'),
 ('`+meter+`','`+org+`','`+plant+`','`+meter+`','EA-MTR-1','EA Meter');`); err != nil {
		t.Fatal(err)
	}

	bangkok, _ := time.LoadLocation("Asia/Bangkok")
	monday := time.Date(2026, 11, 2, 0, 0, 0, 0, bangkok) // a Monday
	// 10:00 (peak, fault), 12:00 (peak), 23:00 (off-peak, night).
	for _, hour := range []struct {
		at     int
		kwh    float64
		faults int
	}{{10, 30, 2}, {12, 50, 0}, {23, 5, 0}} {
		if _, err := pool.Exec(ctx, `
INSERT INTO telemetry.device_hourly(device_id,hour_start,organization_id,plant_id,energy_kwh,samples,fault_samples)
VALUES ($1,$2,$3,$4,$5,12,$6)`, device, monday.Add(time.Duration(hour.at)*time.Hour), org, plant, hour.kwh, hour.faults); err != nil {
			t.Fatal(err)
		}
	}

	service := New(pool, gatewayhub.New())
	principal := auth.Principal{UserID: mustUUID(t, admin), OrganizationID: mustUUID(t, org)}
	result, err := service.EnergyAnalysis(ctx, principal, "Asia/Bangkok", monday, monday.AddDate(0, 0, 1), nil, nil, monday.AddDate(0, 0, 5))
	if err != nil {
		t.Fatal(err)
	}
	if len(result.Devices) != 1 { // the meter has no energy role
		t.Fatalf("devices=%+v", result.Devices)
	}
	d := result.Devices[0]
	if d.EnergyKWh != 85 || d.PeakKWh != 80 || d.DataHours != 2 || d.OKHours != 1 || result.DaylightHours != 12 {
		t.Fatalf("device=%+v daylight=%d", d, result.DaylightHours)
	}
	if len(result.Hours) != 3 || result.Hours[1][0] != float64(monday.Add(12*time.Hour).Unix()) || result.Hours[1][1] != 50 {
		t.Fatalf("hours=%v", result.Hours)
	}

	other, err := service.EnergyAnalysis(ctx, principal, "Asia/Bangkok", monday, monday.AddDate(0, 0, 1), []string{"61000000-0000-4000-8000-0000000000ff"}, nil, monday)
	if err != nil || len(other.Devices) != 0 || len(other.Hours) != 0 {
		t.Fatalf("other plant=%+v err=%v, want empty", other, err)
	}
	if _, err = service.EnergyAnalysis(ctx, principal, "Asia/Bangkok", monday, monday, nil, nil, monday); err != ErrInvalid {
		t.Fatalf("empty range err=%v, want ErrInvalid", err)
	}
	if _, err = service.EnergyAnalysis(ctx, principal, "Asia/Bangkok", monday, monday.AddDate(0, 0, 1), nil, []string{"nope"}, monday); err != ErrInvalid {
		t.Fatalf("bad device id err=%v, want ErrInvalid", err)
	}
}
