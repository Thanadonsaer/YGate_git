package core

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/netip"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
)

type Tariff struct {
	Currency     string  `json:"currency"`
	TOU          bool    `json:"tou"`
	RatePeak     float64 `json:"ratePeak"`    // per kWh; the flat rate when TOU is off
	RateOffPeak  float64 `json:"rateOffPeak"` // per kWh; ignored when TOU is off
	FtRate       float64 `json:"ftRate"`      // per kWh, may be negative
	DiscountPct  float64 `json:"discountPct"`
	VatPct       float64 `json:"vatPct"`
	SellerName   string  `json:"sellerName"`
	BuyerName    string  `json:"buyerName"`
	BuyerAddress string  `json:"buyerAddress"`
	ContractNo   string  `json:"contractNo"`
	Configured   bool    `json:"configured"`
}

var defaultTariff = Tariff{Currency: "THB", VatPct: 7}

func (s *Service) PlantTariff(ctx context.Context, principal auth.Principal, plantID string) (Tariff, error) {
	plant, err := s.authorizedPlant(ctx, s.queries, principal, plantID, "read")
	if err != nil {
		return Tariff{}, err
	}
	return readTariff(ctx, s.pool, plant.ID)
}

func readTariff(ctx context.Context, q interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}, plantID any) (Tariff, error) {
	t := Tariff{Configured: true}
	err := q.QueryRow(ctx, `
SELECT currency, tou, rate_peak::float8, rate_offpeak::float8, ft_rate::float8, discount_pct::float8, vat_pct::float8,
       seller_name, buyer_name, buyer_address, contract_no
FROM plant.tariff WHERE plant_id = $1`, plantID).Scan(&t.Currency, &t.TOU, &t.RatePeak, &t.RateOffPeak, &t.FtRate, &t.DiscountPct, &t.VatPct,
		&t.SellerName, &t.BuyerName, &t.BuyerAddress, &t.ContractNo)
	if errors.Is(err, pgx.ErrNoRows) {
		return defaultTariff, nil
	}
	if err != nil {
		return Tariff{}, fmt.Errorf("read tariff: %w", err)
	}
	return t, nil
}

func (s *Service) UpdatePlantTariff(ctx context.Context, principal auth.Principal, plantID string, input Tariff, sourceIP *netip.Addr) (Tariff, error) {
	input.Currency = strings.ToUpper(strings.TrimSpace(input.Currency))
	if len(input.Currency) != 3 || input.RatePeak < 0 || input.RateOffPeak < 0 || input.DiscountPct < 0 || input.DiscountPct > 100 || input.VatPct < 0 || input.VatPct > 100 ||
		len(input.SellerName) > 200 || len(input.BuyerName) > 200 || len(input.BuyerAddress) > 500 || len(input.ContractNo) > 100 {
		return Tariff{}, ErrInvalid
	}
	correlationID, err := newUUID()
	if err != nil {
		return Tariff{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return Tariff{}, fmt.Errorf("begin update tariff: %w", err)
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	plant, err := s.authorizedPlant(ctx, q, principal, plantID, "update")
	if err != nil {
		return Tariff{}, err
	}
	before, err := readTariff(ctx, tx, plant.ID)
	if err != nil {
		return Tariff{}, err
	}
	if _, err = tx.Exec(ctx, `
INSERT INTO plant.tariff (plant_id, organization_id, currency, tou, rate_peak, rate_offpeak, ft_rate, discount_pct, vat_pct,
                          seller_name, buyer_name, buyer_address, contract_no, updated_by, updated_at)
VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,now())
ON CONFLICT (plant_id) DO UPDATE SET currency=EXCLUDED.currency, tou=EXCLUDED.tou, rate_peak=EXCLUDED.rate_peak,
    rate_offpeak=EXCLUDED.rate_offpeak, ft_rate=EXCLUDED.ft_rate, discount_pct=EXCLUDED.discount_pct, vat_pct=EXCLUDED.vat_pct,
    seller_name=EXCLUDED.seller_name, buyer_name=EXCLUDED.buyer_name, buyer_address=EXCLUDED.buyer_address,
    contract_no=EXCLUDED.contract_no, updated_by=EXCLUDED.updated_by, updated_at=now()`,
		plant.ID, plant.OrganizationID, input.Currency, input.TOU, input.RatePeak, input.RateOffPeak, input.FtRate, input.DiscountPct, input.VatPct,
		strings.TrimSpace(input.SellerName), strings.TrimSpace(input.BuyerName), strings.TrimSpace(input.BuyerAddress), strings.TrimSpace(input.ContractNo), principal.UserID); err != nil {
		return Tariff{}, fmt.Errorf("save tariff: %w", err)
	}
	saved, err := readTariff(ctx, tx, plant.ID)
	if err != nil {
		return Tariff{}, err
	}
	beforeData, _ := json.Marshal(before)
	afterData, _ := json.Marshal(saved)
	if err = q.CreateAuditEventFull(ctx, dbgen.CreateAuditEventFullParams{
		OrganizationID: plant.OrganizationID, ActorUserID: principal.UserID, Action: "plant.tariff_updated",
		TargetType: "plant", TargetID: plant.ID, BeforeData: beforeData, AfterData: afterData, SourceIp: sourceIP, CorrelationID: correlationID,
	}); err != nil {
		return Tariff{}, fmt.Errorf("audit tariff update: %w", err)
	}
	if err = tx.Commit(ctx); err != nil {
		return Tariff{}, fmt.Errorf("commit tariff: %w", err)
	}
	return saved, nil
}

type BillingDay struct {
	Date          string   `json:"date"`
	PeakKWh       float64  `json:"peakKwh"`
	OffPeakKWh    float64  `json:"offPeakKwh"`
	TotalKWh      float64  `json:"totalKwh"`
	PeakKW        float64  `json:"peakKw"`
	SpecificYield *float64 `json:"specificYield"`
}

// MonthlyReport is everything both Jasper templates (billing, production)
// print. All money is computed here so the PDF, XLSX and on-screen preview
// can never disagree.
type MonthlyReport struct {
	PlantID      string       `json:"plantId"`
	PlantCode    string       `json:"plantCode"`
	PlantName    string       `json:"plantName"`
	Month        string       `json:"month"` // YYYY-MM
	Timezone     string       `json:"timezone"`
	CapacityKW   *float64     `json:"capacityKw"`
	Tariff       Tariff       `json:"tariff"`
	Days         []BillingDay `json:"days"`
	PeakKWh      float64      `json:"peakKwh"`
	OffPeakKWh   float64      `json:"offPeakKwh"`
	TotalKWh     float64      `json:"totalKwh"`
	MaxKW        float64      `json:"maxKw"`
	DaysWithData int          `json:"daysWithData"`
	// Charges, rounded to 2 decimals line by line like a printed bill.
	AmountPeak     float64 `json:"amountPeak"`
	AmountOffPeak  float64 `json:"amountOffPeak"`
	AmountFt       float64 `json:"amountFt"`
	Subtotal       float64 `json:"subtotal"`
	DiscountAmount float64 `json:"discountAmount"`
	NetAmount      float64 `json:"netAmount"`
	VatAmount      float64 `json:"vatAmount"`
	GrandTotal     float64 `json:"grandTotal"`
	GeneratedAt    time.Time `json:"generatedAt"`
}

// isPeak: Thai TOU peak is Mon-Fri 09:00-22:00 local.
// ponytail: public holidays count as weekdays; add a holiday table if billing needs them off-peak.
func isPeak(local time.Time) bool {
	weekday := local.Weekday()
	return weekday != time.Saturday && weekday != time.Sunday && local.Hour() >= 9 && local.Hour() < 22
}

func money(v float64) float64 { return math.Round(v*100) / 100 }

// price fills the charge lines from the energy totals and tariff.
func (r *MonthlyReport) price() {
	t := r.Tariff
	if t.TOU {
		r.AmountPeak = money(r.PeakKWh * t.RatePeak)
		r.AmountOffPeak = money(r.OffPeakKWh * t.RateOffPeak)
	} else {
		r.AmountPeak = money(r.TotalKWh * t.RatePeak)
		r.AmountOffPeak = 0
	}
	r.AmountFt = money(r.TotalKWh * t.FtRate)
	r.Subtotal = money(r.AmountPeak + r.AmountOffPeak + r.AmountFt)
	r.DiscountAmount = money(r.Subtotal * t.DiscountPct / 100)
	r.NetAmount = money(r.Subtotal - r.DiscountAmount)
	r.VatAmount = money(r.NetAmount * t.VatPct / 100)
	r.GrandTotal = money(r.NetAmount + r.VatAmount)
}

func (s *Service) PlantMonthlyReport(ctx context.Context, principal auth.Principal, plantID, month, timezone string, now time.Time) (MonthlyReport, error) {
	location, err := time.LoadLocation(timezone)
	if err != nil {
		return MonthlyReport{}, ErrInvalid
	}
	first, err := time.ParseInLocation("2006-01", month, location)
	if err != nil {
		return MonthlyReport{}, ErrInvalid
	}
	summary, err := s.PortfolioSummary(ctx, principal, timezone, []string{plantID}, now)
	if err != nil {
		return MonthlyReport{}, err
	}
	if len(summary.Plants) == 0 {
		return MonthlyReport{}, ErrNotFound
	}
	plant := summary.Plants[0]
	tariff, err := s.PlantTariff(ctx, principal, plantID)
	if err != nil {
		return MonthlyReport{}, err
	}
	report := MonthlyReport{PlantID: plant.PlantID, PlantCode: plant.Code, PlantName: plant.Name, Month: month, Timezone: timezone,
		CapacityKW: plant.CapacityKW, Tariff: tariff, Days: []BillingDay{}, GeneratedAt: now}

	rows, err := s.pool.Query(ctx, `
SELECT hour_start, sum(energy_kwh)::float8, sum(power_avg_kw)::float8
FROM telemetry.device_hourly
WHERE plant_id = $1::uuid AND hour_start >= $2 AND hour_start < $3
GROUP BY hour_start ORDER BY hour_start`, plant.PlantID, first, first.AddDate(0, 1, 0))
	if err != nil {
		return MonthlyReport{}, fmt.Errorf("monthly report hours: %w", err)
	}
	byDay := map[string]*BillingDay{}
	for rows.Next() {
		var hour time.Time
		var kwh, kw float64
		if err := rows.Scan(&hour, &kwh, &kw); err != nil {
			rows.Close()
			return MonthlyReport{}, fmt.Errorf("scan monthly report hour: %w", err)
		}
		local := hour.In(location)
		key := local.Format("2006-01-02")
		day := byDay[key]
		if day == nil {
			day = &BillingDay{Date: key}
			byDay[key] = day
		}
		if isPeak(local) {
			day.PeakKWh += kwh
		} else {
			day.OffPeakKWh += kwh
		}
		day.TotalKWh += kwh
		day.PeakKW = math.Max(day.PeakKW, kw)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return MonthlyReport{}, fmt.Errorf("read monthly report hours: %w", err)
	}
	for day := first; day.Month() == first.Month(); day = day.AddDate(0, 0, 1) {
		key := day.Format("2006-01-02")
		entry := BillingDay{Date: key}
		if found := byDay[key]; found != nil {
			entry = *found
			report.DaysWithData++
		}
		if plant.CapacityKW != nil && *plant.CapacityKW > 0 && entry.TotalKWh > 0 {
			sy := entry.TotalKWh / *plant.CapacityKW
			entry.SpecificYield = &sy
		}
		report.PeakKWh += entry.PeakKWh
		report.OffPeakKWh += entry.OffPeakKWh
		report.TotalKWh += entry.TotalKWh
		report.MaxKW = math.Max(report.MaxKW, entry.PeakKW)
		report.Days = append(report.Days, entry)
	}
	report.price()
	return report, nil
}
