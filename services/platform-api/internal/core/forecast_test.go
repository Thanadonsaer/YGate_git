package core

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestCalibrateFitsThroughOriginOnSunnyHours(t *testing.T) {
	sun, actual := map[time.Time]float64{}, map[time.Time]float64{}
	base := time.Date(2026, 11, 20, 5, 0, 0, 0, time.UTC)
	for day := 0; day < 3; day++ {
		hour := base.AddDate(0, 0, day)
		sun[hour], actual[hour] = 800, 400 // 0.5 kWh per W/m2
		sun[hour.Add(time.Hour)] = 20      // too dark: ignored
		actual[hour.Add(time.Hour)] = 999  // ... even with production recorded
		sun[hour.Add(2*time.Hour)] = 600   // no production row: ignored
	}
	factor, days, ok := calibrate(sun, actual)
	if !ok || days != 3 || factor != 0.5 {
		t.Fatalf("factor=%v days=%d ok=%v, want 0.5 over 3 days", factor, days, ok)
	}
	if _, _, ok := calibrate(sun, map[time.Time]float64{base: 400}); ok {
		t.Fatal("one day of history must not calibrate")
	}
}

func TestFetchIrradianceShiftsToHourStart(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("hourly") != "shortwave_radiation" {
			t.Errorf("query %s", r.URL.RawQuery)
		}
		_, _ = w.Write([]byte(`{"hourly":{"time":["2026-12-01T06:00","2026-12-01T07:00"],"shortwave_radiation":[null,320.5]}}`))
	}))
	defer server.Close()
	previous := openMeteoURL
	openMeteoURL = server.URL
	defer func() { openMeteoURL = previous }()

	hours, err := fetchIrradiance(context.Background(), 1.2345, 2.3456)
	if err != nil {
		t.Fatal(err)
	}
	if len(hours) != 1 || hours[time.Date(2026, 12, 1, 6, 0, 0, 0, time.UTC)] != 320.5 {
		t.Fatalf("hours=%v, want 06:00 -> 320.5 (value stamped 07:00 covers 06-07)", hours)
	}
}
