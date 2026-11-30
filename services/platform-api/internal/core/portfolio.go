package core

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
)

// A device is "reporting" while its last delivery (received_at) is younger
// than its gateway's idle heartbeat + poll interval + 10 min of slack, and
// never less than 30 min. Overnight the Middleware skips unchanged readings
// and only sends a heartbeat (default 30 min), so a flat 30 min cut-off
// flagged every healthy plant as COMM_LOST at night.

type PortfolioSummary struct {
	GeneratedAt        time.Time        `json:"generatedAt"`
	Timezone           string           `json:"timezone"`
	Days               []string         `json:"days"` // 7 local dates, oldest first; last = today
	EnergyTodayKWh     float64          `json:"energyTodayKwh"`
	EnergyYesterdayKWh float64          `json:"energyYesterdayKwh"`
	Energy7dKWh        float64          `json:"energy7dKwh"`
	PowerNowKW         float64          `json:"powerNowKw"`
	PeakTodayKW        float64          `json:"peakTodayKw"`
	PeakTodayHour      *int             `json:"peakTodayHour"`
	CapacityKW         float64          `json:"capacityKw"`
	SpecificYieldToday *float64         `json:"specificYieldToday"`
	PlantCount         int              `json:"plantCount"`
	PlantsReporting    int              `json:"plantsReporting"`
	DeviceCount        int              `json:"deviceCount"`
	DevicesReporting   int              `json:"devicesReporting"`
	HourlyTodayKW      []float64        `json:"hourlyTodayKw"`
	HourlyYesterdayKW  []float64        `json:"hourlyYesterdayKw"`
	Plants             []PortfolioPlant `json:"plants"`
	Signals            []HealthSignal   `json:"signals"`
}

type PortfolioPlant struct {
	PlantID            string     `json:"plantId"`
	Code               string     `json:"code"`
	Name               string     `json:"name"`
	Latitude           *float64   `json:"latitude"`
	Longitude          *float64   `json:"longitude"`
	IsActive           bool       `json:"isActive"`
	DeviceCount        int        `json:"deviceCount"`
	DevicesReporting   int        `json:"devicesReporting"`
	FaultDevices       int        `json:"faultDevices"`
	LastReceivedAt     *time.Time `json:"lastReceivedAt"`
	CapacityKW         *float64   `json:"capacityKw"`
	CapacitySource     string     `json:"capacitySource"` // "installed" | "rated_power" | ""
	PowerNowKW         float64    `json:"powerNowKw"`
	EnergyTodayKWh     float64    `json:"energyTodayKwh"`
	EnergyYesterdayKWh float64    `json:"energyYesterdayKwh"`
	DailyKWh           []float64  `json:"dailyKwh"` // aligned with PortfolioSummary.Days
	SpecificYieldToday *float64   `json:"specificYieldToday"`
	YieldRatio         *float64   `json:"yieldRatio"` // specific yield / portfolio median
	Status             string     `json:"status"`     // OK | LOW | VERY_LOW | NO_DATA | NO_DEVICES | DISABLED
}

type HealthSignal struct {
	Kind      string   `json:"kind"`     // COMM_LOST | LOW_PERFORMANCE | INVERTER_FAULT | OPEN_ALARMS
	Severity  string   `json:"severity"` // danger | warning
	PlantID   string   `json:"plantId"`
	PlantName string   `json:"plantName"`
	Count     int      `json:"count,omitempty"`
	Ratio     *float64 `json:"ratio,omitempty"`
}

type HealthSignalList struct {
	GeneratedAt time.Time      `json:"generatedAt"`
	Signals     []HealthSignal `json:"signals"`
}

const portfolioPlantsSQL = `
SELECT p.id::text, p.code, p.name, p.latitude, p.longitude, p.is_active, p.installed_ac_kw::float8,
       (count(d.id) FILTER (WHERE d.is_active))::int,
       (count(d.id) FILTER (WHERE d.is_active AND l.received_at >= $2::timestamptz - gw.silent_after))::int,
       max(l.received_at) FILTER (WHERE d.is_active),
       COALESCE(sum(r.rated_kw) FILTER (WHERE d.is_active), 0)::float8,
       COALESCE(sum(r.power_kw) FILTER (WHERE d.is_active AND l.received_at >= $2::timestamptz - gw.silent_after), 0)::float8,
       (count(d.id) FILTER (WHERE d.is_active AND l.received_at >= $2::timestamptz - gw.silent_after AND r.fault <> 0))::int
FROM plant.plant p
LEFT JOIN LATERAL (
    SELECT make_interval(secs => greatest(1800, COALESCE(max(mc.idle_heartbeat_seconds + mc.poll_interval_seconds), 0) + 600)) AS silent_after
    FROM middleware_gateway.middleware_plant mp
    JOIN auth.middleware_client mc ON mc.id = mp.middleware_client_id
    WHERE mp.plant_id = p.id
) gw ON true
LEFT JOIN plant.device d ON d.organization_id = p.organization_id AND d.plant_id = p.id
LEFT JOIN telemetry.raw_register_reading_latest l ON l.organization_id = d.organization_id AND l.device_id = d.id
LEFT JOIN LATERAL (
    SELECT max(telemetry.role_value(l.register_address_map, k.address_key, k.scale, k.value_offset, k.unit)) FILTER (WHERE k.role = 'RATED_POWER') AS rated_kw,
           max(telemetry.role_value(l.register_address_map, k.address_key, k.scale, k.value_offset, k.unit)) FILTER (WHERE k.role = 'AC_POWER') AS power_kw,
           max(telemetry.role_value(l.register_address_map, k.address_key, k.scale, k.value_offset, k.unit)) FILTER (WHERE k.role = 'FAULT_CODE') AS fault
    FROM telemetry.device_role_key k
    WHERE k.organization_id = d.organization_id AND k.device_id = d.id
) r ON true
WHERE auth.has_permission($1, 'read', 'device', p.organization_id, p.id)
  AND ($3::uuid[] IS NULL OR p.id = ANY($3))
GROUP BY p.id
ORDER BY p.name, p.id
LIMIT 200`

const portfolioDailySQL = `
SELECT h.plant_id::text, ((h.hour_start AT TIME ZONE $2)::date)::text, sum(h.energy_kwh)
FROM telemetry.device_hourly h
JOIN plant.plant p ON p.organization_id = h.organization_id AND p.id = h.plant_id
WHERE h.hour_start >= $3 AND h.hour_start < $4
  AND auth.has_permission($1, 'read', 'device', p.organization_id, p.id)
  AND ($5::uuid[] IS NULL OR p.id = ANY($5))
GROUP BY 1, 2`

const portfolioHourlySQL = `
SELECT ((h.hour_start AT TIME ZONE $2)::date)::text, extract(hour FROM h.hour_start AT TIME ZONE $2)::int, COALESCE(sum(h.power_avg_kw), 0)
FROM telemetry.device_hourly h
JOIN plant.plant p ON p.organization_id = h.organization_id AND p.id = h.plant_id
WHERE h.hour_start >= $3 AND h.hour_start < $4 AND p.is_active
  AND auth.has_permission($1, 'read', 'device', p.organization_id, p.id)
  AND ($5::uuid[] IS NULL OR p.id = ANY($5))
GROUP BY 1, 2`

const portfolioOpenAlarmsSQL = `
SELECT e.plant_id::text, count(*)::int
FROM alarm.alarm_event e
JOIN plant.plant p ON p.id = e.plant_id
WHERE e.cleared_at IS NULL
  AND auth.has_permission($1, 'read', 'alarm', p.organization_id, p.id)
  AND ($2::uuid[] IS NULL OR p.id = ANY($2))
GROUP BY e.plant_id`

// PortfolioSummary covers every plant the caller can read, or only plantIDs
// when given (the page's site filter). Unknown or unauthorized ids simply
// match nothing.
func (s *Service) PortfolioSummary(ctx context.Context, principal auth.Principal, timezone string, plantIDs []string, now time.Time) (PortfolioSummary, error) {
	if timezone == "" {
		return PortfolioSummary{}, ErrInvalid
	}
	var only []pgtype.UUID // nil = no filter (SQL NULL)
	for _, raw := range plantIDs {
		id, err := parseUUID(raw)
		if err != nil {
			return PortfolioSummary{}, ErrInvalid
		}
		only = append(only, id)
	}
	location, err := time.LoadLocation(timezone)
	if err != nil {
		return PortfolioSummary{}, ErrInvalid
	}
	allowed, err := s.queries.HasUserPermission(ctx, dbgen.HasUserPermissionParams{UserID: principal.UserID, Action: "read", ResourceType: "device"})
	if err != nil {
		return PortfolioSummary{}, fmt.Errorf("check portfolio permission: %w", err)
	}
	if !allowed {
		return PortfolioSummary{}, ErrForbidden
	}

	days, start, end := portfolioDays(now, location)
	summary := PortfolioSummary{
		GeneratedAt: now.UTC(), Timezone: timezone, Days: days,
		HourlyTodayKW: make([]float64, 24), HourlyYesterdayKW: make([]float64, 24),
	}
	plants, err := s.portfolioPlants(ctx, principal.UserID, now, only)
	if err != nil {
		return PortfolioSummary{}, err
	}

	daily := map[string]map[string]float64{}
	rows, err := s.pool.Query(ctx, portfolioDailySQL, principal.UserID, timezone, start, end, only)
	if err != nil {
		return PortfolioSummary{}, fmt.Errorf("portfolio daily energy: %w", err)
	}
	for rows.Next() {
		var plantID, day string
		var kwh float64
		if err = rows.Scan(&plantID, &day, &kwh); err != nil {
			rows.Close()
			return PortfolioSummary{}, fmt.Errorf("scan portfolio daily energy: %w", err)
		}
		if daily[plantID] == nil {
			daily[plantID] = map[string]float64{}
		}
		daily[plantID][day] = kwh
	}
	rows.Close()

	rows, err = s.pool.Query(ctx, portfolioHourlySQL, principal.UserID, timezone, start.AddDate(0, 0, 5), end, only)
	if err != nil {
		return PortfolioSummary{}, fmt.Errorf("portfolio hourly power: %w", err)
	}
	for rows.Next() {
		var day string
		var hour int
		var kw float64
		if err = rows.Scan(&day, &hour, &kw); err != nil {
			rows.Close()
			return PortfolioSummary{}, fmt.Errorf("scan portfolio hourly power: %w", err)
		}
		switch day {
		case days[6]:
			summary.HourlyTodayKW[hour] = kw
		case days[5]:
			summary.HourlyYesterdayKW[hour] = kw
		}
	}
	rows.Close()

	openAlarms := map[string]int{}
	rows, err = s.pool.Query(ctx, portfolioOpenAlarmsSQL, principal.UserID, only)
	if err != nil {
		return PortfolioSummary{}, fmt.Errorf("portfolio open alarms: %w", err)
	}
	for rows.Next() {
		var plantID string
		var count int
		if err = rows.Scan(&plantID, &count); err != nil {
			rows.Close()
			return PortfolioSummary{}, fmt.Errorf("scan portfolio open alarms: %w", err)
		}
		openAlarms[plantID] = count
	}
	rows.Close()

	for i := range plants {
		p := &plants[i]
		p.DailyKWh = make([]float64, len(days))
		for j, day := range days {
			p.DailyKWh[j] = daily[p.PlantID][day]
		}
		p.EnergyTodayKWh, p.EnergyYesterdayKWh = p.DailyKWh[6], p.DailyKWh[5]
	}
	summary.Signals = evaluatePortfolio(plants, now.In(location), openAlarms)
	summary.Plants = plants

	var energyWithCapacity float64
	for _, p := range plants {
		if !p.IsActive {
			continue
		}
		summary.PlantCount++
		if p.DevicesReporting > 0 {
			summary.PlantsReporting++
		}
		summary.DeviceCount += p.DeviceCount
		summary.DevicesReporting += p.DevicesReporting
		summary.PowerNowKW += p.PowerNowKW
		summary.EnergyTodayKWh += p.EnergyTodayKWh
		summary.EnergyYesterdayKWh += p.EnergyYesterdayKWh
		for _, kwh := range p.DailyKWh {
			summary.Energy7dKWh += kwh
		}
		if p.SpecificYieldToday != nil {
			summary.CapacityKW += *p.CapacityKW
			energyWithCapacity += p.EnergyTodayKWh
		}
	}
	if summary.CapacityKW > 0 {
		yield := energyWithCapacity / summary.CapacityKW
		summary.SpecificYieldToday = &yield
	}
	for hour, kw := range summary.HourlyTodayKW {
		if kw > summary.PeakTodayKW {
			h := hour
			summary.PeakTodayKW, summary.PeakTodayHour = kw, &h
		}
	}
	return summary, nil
}

// HealthSignals feeds the topbar bell.
// ponytail: computes the full summary; split out a lighter query if the bell's
// poll shows up in DB load.
func (s *Service) HealthSignals(ctx context.Context, principal auth.Principal, timezone string, now time.Time) (HealthSignalList, error) {
	summary, err := s.PortfolioSummary(ctx, principal, timezone, nil, now)
	if err != nil {
		return HealthSignalList{}, err
	}
	return HealthSignalList{GeneratedAt: summary.GeneratedAt, Signals: summary.Signals}, nil
}

func (s *Service) portfolioPlants(ctx context.Context, userID pgtype.UUID, now time.Time, only []pgtype.UUID) ([]PortfolioPlant, error) {
	rows, err := s.pool.Query(ctx, portfolioPlantsSQL, userID, now, only)
	if err != nil {
		return nil, fmt.Errorf("portfolio plants: %w", err)
	}
	defer rows.Close()
	plants := []PortfolioPlant{}
	for rows.Next() {
		var p PortfolioPlant
		var installed *float64
		var rated float64
		var lastReceived pgtype.Timestamptz
		if err = rows.Scan(&p.PlantID, &p.Code, &p.Name, &p.Latitude, &p.Longitude, &p.IsActive, &installed,
			&p.DeviceCount, &p.DevicesReporting, &lastReceived, &rated, &p.PowerNowKW, &p.FaultDevices); err != nil {
			return nil, fmt.Errorf("scan portfolio plant: %w", err)
		}
		if lastReceived.Valid {
			t := lastReceived.Time
			p.LastReceivedAt = &t
		}
		p.CapacityKW, p.CapacitySource = portfolioCapacity(installed, rated)
		plants = append(plants, p)
	}
	return plants, rows.Err()
}

// portfolioDays returns the last 7 local dates (oldest first) and the UTC
// instants of local midnight 6 days ago and local midnight tomorrow.
func portfolioDays(now time.Time, location *time.Location) ([]string, time.Time, time.Time) {
	local := now.In(location)
	today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, location)
	days := make([]string, 7)
	for i := range days {
		days[i] = today.AddDate(0, 0, i-6).Format("2006-01-02")
	}
	return days, today.AddDate(0, 0, -6), today.AddDate(0, 0, 1)
}

// portfolioCapacity prefers the entered AC capacity; every plant in the field
// has it blank today, so the sum of the inverters' rated power stands in.
func portfolioCapacity(installed *float64, rated float64) (*float64, string) {
	if installed != nil && *installed > 0 {
		v := *installed
		return &v, "installed"
	}
	if rated > 0 {
		return &rated, "rated_power"
	}
	return nil, ""
}

// evaluatePortfolio sets each plant's Status, SpecificYieldToday and
// YieldRatio, and returns the bell's signals, danger first.
func evaluatePortfolio(plants []PortfolioPlant, localNow time.Time, openAlarms map[string]int) []HealthSignal {
	signals := []HealthSignal{}
	var yields []float64
	for i := range plants {
		p := &plants[i]
		switch {
		case !p.IsActive:
			p.Status = "DISABLED"
			continue
		case p.DeviceCount == 0:
			p.Status = "NO_DEVICES"
			continue
		case p.DevicesReporting == 0:
			p.Status = "NO_DATA"
			signals = append(signals, HealthSignal{Kind: "COMM_LOST", Severity: "danger", PlantID: p.PlantID, PlantName: p.Name, Count: p.DeviceCount})
		default:
			p.Status = "OK"
			if missing := p.DeviceCount - p.DevicesReporting; missing > 0 {
				signals = append(signals, HealthSignal{Kind: "COMM_LOST", Severity: "warning", PlantID: p.PlantID, PlantName: p.Name, Count: missing})
			}
			if p.CapacityKW != nil {
				yield := p.EnergyTodayKWh / *p.CapacityKW
				p.SpecificYieldToday = &yield
				yields = append(yields, yield)
			}
		}
		if p.FaultDevices > 0 {
			signals = append(signals, HealthSignal{Kind: "INVERTER_FAULT", Severity: "danger", PlantID: p.PlantID, PlantName: p.Name, Count: p.FaultDevices})
		}
		if n := openAlarms[p.PlantID]; n > 0 {
			signals = append(signals, HealthSignal{Kind: "OPEN_ALARMS", Severity: "warning", PlantID: p.PlantID, PlantName: p.Name, Count: n})
		}
	}
	// Comparing against the portfolio median cancels out the weather; it needs
	// a few plants and some daylight before the numbers mean anything.
	if localNow.Hour() >= 10 && len(yields) >= 3 {
		sort.Float64s(yields)
		median := yields[len(yields)/2]
		if len(yields)%2 == 0 {
			median = (yields[len(yields)/2-1] + yields[len(yields)/2]) / 2
		}
		if median > 0 {
			for i := range plants {
				p := &plants[i]
				if p.SpecificYieldToday == nil {
					continue
				}
				ratio := *p.SpecificYieldToday / median
				p.YieldRatio = &ratio
				switch {
				case ratio < 0.6:
					p.Status = "VERY_LOW"
					signals = append(signals, HealthSignal{Kind: "LOW_PERFORMANCE", Severity: "danger", PlantID: p.PlantID, PlantName: p.Name, Ratio: &ratio})
				case ratio < 0.8:
					p.Status = "LOW"
					signals = append(signals, HealthSignal{Kind: "LOW_PERFORMANCE", Severity: "warning", PlantID: p.PlantID, PlantName: p.Name, Ratio: &ratio})
				}
			}
		}
	}
	sort.SliceStable(signals, func(a, b int) bool {
		if signals[a].Severity != signals[b].Severity {
			return signals[a].Severity == "danger"
		}
		return signals[a].PlantName < signals[b].PlantName
	})
	return signals
}
