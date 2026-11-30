package core

import "testing"

func TestRankInvertersAgainstPlantMedian(t *testing.T) {
	rated := func(kw float64) *float64 { return &kw }
	week := func(kwh float64) []float64 { return []float64{kwh, kwh, kwh, kwh, kwh, kwh, kwh} }
	inverters := []InverterSummary{
		{Name: "A", RatedKW: rated(100), DailyKWh: week(400)},
		{Name: "B", RatedKW: rated(100), DailyKWh: week(420)},
		{Name: "G", RatedKW: rated(100), DailyKWh: week(410)}, // median 28 kWh/kWp
		{Name: "C", RatedKW: rated(100), DailyKWh: week(300)}, // 0.75 of median
		{Name: "D", RatedKW: rated(50), DailyKWh: week(100)},  // 0.5 of median per kWp
		{Name: "E", DailyKWh: week(400)},                      // no Pmax role
		{Name: "F", RatedKW: rated(100), DailyKWh: make([]float64, 7)},
	}
	rankInverters(inverters)
	want := map[string]string{"A": "OK", "B": "OK", "G": "OK", "C": "LOW", "D": "VERY_LOW", "E": "NO_RATED", "F": "NO_DATA"}
	for _, inv := range inverters {
		if inv.Status != want[inv.Name] {
			t.Errorf("%s status %s, want %s", inv.Name, inv.Status, want[inv.Name])
		}
	}
	if inverters[0].EnergyTodayKWh != 400 || inverters[3].Ratio == nil || *inverters[3].Ratio != 0.75 {
		t.Fatalf("today=%v ratio=%v", inverters[0].EnergyTodayKWh, inverters[2].Ratio)
	}
}
