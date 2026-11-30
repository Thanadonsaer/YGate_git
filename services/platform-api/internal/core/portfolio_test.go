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
		{PlantID: "E", Name: "E", IsActive: true, DeviceCount: 3, DevicesReporting: 0},                  // NO_DATA danger
		{PlantID: "F", Name: "F", IsActive: false, DeviceCount: 1},                                      // DISABLED, no signal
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
