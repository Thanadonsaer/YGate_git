package core

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
)

type InverterSummary struct {
	DeviceID       string     `json:"deviceId"`
	Name           string     `json:"name"`
	HasPowerRole   bool       `json:"hasPowerRole"` // false = model lacks AC_POWER, counts as 0
	RatedKW        *float64   `json:"ratedKw"`
	PowerNowKW     *float64   `json:"powerNowKw"` // nil when silent for over an hour
	LastReceivedAt *time.Time `json:"lastReceivedAt"`
	EnergyTodayKWh float64    `json:"energyTodayKwh"`
	DailyKWh       []float64  `json:"dailyKwh"` // aligned with PlantSummary.Days
	Yield7d        *float64   `json:"yield7d"`  // kWh/kWp over the 7 days
	Ratio          *float64   `json:"ratio"`    // Yield7d / median of the plant's inverters
	Status         string     `json:"status"`   // OK | LOW | VERY_LOW | NO_RATED | NO_DATA
}

// PlantSummary feeds the Site Dashboard trend panels and inverter ranking.
type PlantSummary struct {
	PlantID           string            `json:"plantId"`
	Timezone          string            `json:"timezone"`
	GeneratedAt       time.Time         `json:"generatedAt"`
	Days              []string          `json:"days"`
	HourlyTodayKW     []float64         `json:"hourlyTodayKw"`
	HourlyYesterdayKW []float64         `json:"hourlyYesterdayKw"`
	DailyKWh          []float64         `json:"dailyKwh"`
	Inverters         []InverterSummary `json:"inverters"`
}

func (s *Service) PlantSummary(ctx context.Context, principal auth.Principal, plantID, timezone string, now time.Time) (PlantSummary, error) {
	location, err := time.LoadLocation(timezone)
	if err != nil {
		return PlantSummary{}, ErrInvalid
	}
	plantUUID, err := parseUUID(plantID)
	if err != nil {
		return PlantSummary{}, ErrNotFound
	}
	plant, err := s.queries.GetAuthorizedPlantResource(ctx, dbgen.GetAuthorizedPlantResourceParams{PlantID: plantUUID, UserID: principal.UserID, Action: "read", ResourceType: "device"})
	if errors.Is(err, pgx.ErrNoRows) {
		return PlantSummary{}, ErrNotFound
	}
	if err != nil {
		return PlantSummary{}, fmt.Errorf("authorize plant summary: %w", err)
	}

	days, from, to := portfolioDays(now, location)
	summary := PlantSummary{PlantID: plantID, Timezone: timezone, GeneratedAt: now, Days: days,
		HourlyTodayKW: make([]float64, 24), HourlyYesterdayKW: make([]float64, 24), DailyKWh: make([]float64, 7), Inverters: []InverterSummary{}}

	rows, err := s.pool.Query(ctx, `
SELECT d.id::text, d.name,
       bool_or(k.role = 'AC_POWER') IS TRUE,
       max(telemetry.role_value(l.register_address_map, k.address_key, k.scale, k.value_offset, k.unit)) FILTER (WHERE k.role = 'RATED_POWER'),
       max(telemetry.role_value(l.register_address_map, k.address_key, k.scale, k.value_offset, k.unit)) FILTER (WHERE k.role = 'AC_POWER'),
       max(l.received_at)
FROM plant.device d
LEFT JOIN telemetry.raw_register_reading_latest l ON l.organization_id = d.organization_id AND l.device_id = d.id
LEFT JOIN telemetry.device_role_key k ON k.organization_id = d.organization_id AND k.device_id = d.id
WHERE d.organization_id = $1 AND d.plant_id = $2 AND d.is_active
GROUP BY d.id, d.name
ORDER BY d.name, d.id`, plant.OrganizationID, plant.ID)
	if err != nil {
		return PlantSummary{}, fmt.Errorf("plant summary devices: %w", err)
	}
	index := map[string]int{}
	for rows.Next() {
		var inv InverterSummary
		var rated, power *float64
		var last pgtype.Timestamptz
		if err := rows.Scan(&inv.DeviceID, &inv.Name, &inv.HasPowerRole, &rated, &power, &last); err != nil {
			rows.Close()
			return PlantSummary{}, fmt.Errorf("scan plant summary device: %w", err)
		}
		if rated != nil && *rated > 0 {
			inv.RatedKW = rated
		}
		if last.Valid {
			at := last.Time
			inv.LastReceivedAt = &at
			if now.Sub(at) <= time.Hour {
				inv.PowerNowKW = power
			}
		}
		inv.DailyKWh = make([]float64, 7)
		index[inv.DeviceID] = len(summary.Inverters)
		summary.Inverters = append(summary.Inverters, inv)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return PlantSummary{}, fmt.Errorf("read plant summary devices: %w", err)
	}

	// One day before the 7-day window for yesterday's curve when today is day 0 of it.
	rows, err = s.pool.Query(ctx, `
SELECT device_id::text, hour_start, energy_kwh::float8, COALESCE(power_avg_kw, 0)::float8
FROM telemetry.device_hourly
WHERE organization_id = $1 AND plant_id = $2 AND hour_start >= $3 AND hour_start < $4`, plant.OrganizationID, plant.ID, from, to)
	if err != nil {
		return PlantSummary{}, fmt.Errorf("plant summary hours: %w", err)
	}
	dayIndex := map[string]int{}
	for i, day := range days {
		dayIndex[day] = i
	}
	for rows.Next() {
		var deviceID string
		var hour time.Time
		var kwh, kw float64
		if err := rows.Scan(&deviceID, &hour, &kwh, &kw); err != nil {
			rows.Close()
			return PlantSummary{}, fmt.Errorf("scan plant summary hour: %w", err)
		}
		local := hour.In(location)
		day, ok := dayIndex[local.Format("2006-01-02")]
		if !ok {
			continue
		}
		summary.DailyKWh[day] += kwh
		switch day {
		case 6:
			summary.HourlyTodayKW[local.Hour()] += kw
		case 5:
			summary.HourlyYesterdayKW[local.Hour()] += kw
		}
		if i, found := index[deviceID]; found {
			summary.Inverters[i].DailyKWh[day] += kwh
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return PlantSummary{}, fmt.Errorf("read plant summary hours: %w", err)
	}
	rankInverters(summary.Inverters)
	return summary, nil
}

// rankInverters compares each inverter's 7-day kWh/kWp with the plant
// median: same site, same weather, so a low ratio points at the inverter.
func rankInverters(inverters []InverterSummary) {
	var yields []float64
	for i := range inverters {
		inv := &inverters[i]
		inv.EnergyTodayKWh = inv.DailyKWh[6]
		total := 0.0
		for _, kwh := range inv.DailyKWh {
			total += kwh
		}
		switch {
		case total == 0:
			inv.Status = "NO_DATA"
		case inv.RatedKW == nil:
			inv.Status = "NO_RATED"
		default:
			yield := total / *inv.RatedKW
			inv.Yield7d = &yield
			inv.Status = "OK"
			yields = append(yields, yield)
		}
	}
	if len(yields) < 3 {
		return
	}
	sort.Float64s(yields)
	median := yields[len(yields)/2]
	if len(yields)%2 == 0 {
		median = (yields[len(yields)/2-1] + yields[len(yields)/2]) / 2
	}
	if median <= 0 {
		return
	}
	for i := range inverters {
		inv := &inverters[i]
		if inv.Yield7d == nil {
			continue
		}
		ratio := *inv.Yield7d / median
		inv.Ratio = &ratio
		switch {
		case ratio < 0.6:
			inv.Status = "VERY_LOW"
		case ratio < 0.8:
			inv.Status = "LOW"
		}
	}
}
