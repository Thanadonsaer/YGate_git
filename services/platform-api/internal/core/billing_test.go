package core

import (
	"testing"
	"time"
)

func TestIsPeakFollowsThaiTOU(t *testing.T) {
	bangkok, _ := time.LoadLocation("Asia/Bangkok")
	monday := time.Date(2026, 11, 30, 0, 0, 0, 0, bangkok) // a Monday
	cases := []struct {
		at   time.Time
		peak bool
	}{
		{monday.Add(8*time.Hour + 59*time.Minute), false},
		{monday.Add(9 * time.Hour), true},
		{monday.Add(21*time.Hour + 59*time.Minute), true},
		{monday.Add(22 * time.Hour), false},
		{monday.AddDate(0, 0, -1).Add(12 * time.Hour), false}, // Sunday noon
	}
	for _, c := range cases {
		if got := isPeak(c.at); got != c.peak {
			t.Errorf("isPeak(%s)=%v, want %v", c.at, got, c.peak)
		}
	}
}

func TestPriceRoundsEachLine(t *testing.T) {
	r := MonthlyReport{PeakKWh: 1000, OffPeakKWh: 500, TotalKWh: 1500,
		Tariff: Tariff{TOU: true, RatePeak: 4.1839, RateOffPeak: 2.6037, FtRate: 0.3972, DiscountPct: 10, VatPct: 7}}
	r.price()
	// 4183.90 + 1301.85 + 595.80 = 6081.55; -608.16 = 5473.39; VAT 383.14
	if r.AmountPeak != 4183.9 || r.AmountOffPeak != 1301.85 || r.AmountFt != 595.8 || r.Subtotal != 6081.55 ||
		r.DiscountAmount != 608.16 || r.NetAmount != 5473.39 || r.VatAmount != 383.14 || r.GrandTotal != 5856.53 {
		t.Fatalf("charges %+v", r)
	}
	flat := MonthlyReport{PeakKWh: 1000, OffPeakKWh: 500, TotalKWh: 1500, Tariff: Tariff{RatePeak: 3, RateOffPeak: 99}}
	flat.price()
	if flat.AmountPeak != 4500 || flat.AmountOffPeak != 0 || flat.GrandTotal != 4500 {
		t.Fatalf("flat tariff charges %+v", flat)
	}
}
