package core

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
)

// maxEnergyAnalysisRange matches the rollup retention (PLATFORM_ROLLUP_RETENTION, 730 days) plus slack.
const maxEnergyAnalysisRange = 800 * 24 * time.Hour

// Daylight window for availability: local 06:00-17:59.
const daylightFirstHour, daylightLastHour = 6, 17

type EnergyAnalysisDevice struct {
	DeviceID  string   `json:"deviceId"`
	PlantID   string   `json:"plantId"`
	Name      string   `json:"name"`
	RatedKW   *float64 `json:"ratedKw"`
	EnergyKWh float64  `json:"energyKwh"`
	PeakKWh   float64  `json:"peakKwh"`   // Thai TOU peak hours (isPeak), for revenue
	DataHours int      `json:"dataHours"` // daylight hours with at least one sample
	OKHours   int      `json:"okHours"`   // daylight hours with samples and no fault sample
}

// EnergyAnalysis feeds the Analytics page: the scope's hourly energy (what
// every chart re-buckets) and per-inverter totals (ranking, loss, revenue).
type EnergyAnalysis struct {
	From          time.Time              `json:"from"`
	To            time.Time              `json:"to"`
	Timezone      string                 `json:"timezone"`
	GeneratedAt   time.Time              `json:"generatedAt"`
	DaylightHours int                    `json:"daylightHours"` // elapsed daylight hours in [from, min(to, now))
	Hours         [][2]float64           `json:"hours"`         // [unix seconds of hour start, kWh], hours with rollup rows only
	Devices       []EnergyAnalysisDevice `json:"devices"`
}

// Devices that feed the rollup (an energy role); plants filter by permission.
const energyAnalysisDevicesSQL = `
SELECT d.id::text, d.plant_id::text, d.name,
       max(telemetry.role_value(l.register_address_map, k.address_key, k.scale, k.value_offset, k.unit)) FILTER (WHERE k.role = 'RATED_POWER')
FROM plant.device d
JOIN plant.plant p ON p.organization_id = d.organization_id AND p.id = d.plant_id
JOIN telemetry.device_role_key k ON k.organization_id = d.organization_id AND k.device_id = d.id
LEFT JOIN telemetry.raw_register_reading_latest l ON l.organization_id = d.organization_id AND l.device_id = d.id
WHERE d.is_active AND p.is_active
  AND auth.has_permission($1, 'read', 'device', p.organization_id, p.id)
  AND ($2::uuid[] IS NULL OR p.id = ANY($2))
  AND ($3::uuid[] IS NULL OR d.id = ANY($3))
GROUP BY d.id, d.plant_id, d.name, p.name
HAVING bool_or(k.role IN ('AC_POWER', 'DAILY_YIELD', 'TOTAL_YIELD'))
ORDER BY p.name, d.name, d.id`

const energyAnalysisDeviceTotalsSQL = `
WITH h AS (
    SELECT device_id, energy_kwh, samples, fault_samples,
           extract(hour FROM hour_start AT TIME ZONE $4)::int AS hour,
           extract(isodow FROM hour_start AT TIME ZONE $4)::int AS dow
    FROM telemetry.device_hourly
    WHERE device_id = ANY($1) AND hour_start >= $2 AND hour_start < $3
)
SELECT device_id::text, sum(energy_kwh)::float8,
       COALESCE(sum(energy_kwh) FILTER (WHERE dow < 6 AND hour >= 9 AND hour < 22), 0)::float8,
       (count(*) FILTER (WHERE samples > 0 AND hour BETWEEN $5 AND $6))::int,
       (count(*) FILTER (WHERE samples > 0 AND fault_samples = 0 AND hour BETWEEN $5 AND $6))::int
FROM h GROUP BY device_id`

const energyAnalysisHoursSQL = `
SELECT extract(epoch FROM hour_start)::float8, sum(energy_kwh)::float8
FROM telemetry.device_hourly
WHERE device_id = ANY($1) AND hour_start >= $2 AND hour_start < $3
GROUP BY hour_start ORDER BY hour_start`

// EnergyAnalysis reads telemetry.device_hourly for [from, to) over every
// readable plant, or only plantIDs / deviceIDs when given.
func (s *Service) EnergyAnalysis(ctx context.Context, principal auth.Principal, timezone string, from, to time.Time, plantIDs, deviceIDs []string, now time.Time) (EnergyAnalysis, error) {
	location, err := time.LoadLocation(timezone)
	if err != nil || from.IsZero() || !from.Before(to) || to.Sub(from) > maxEnergyAnalysisRange {
		return EnergyAnalysis{}, ErrInvalid
	}
	plants, err := parseUUIDs(plantIDs)
	if err != nil {
		return EnergyAnalysis{}, err
	}
	devices, err := parseUUIDs(deviceIDs)
	if err != nil {
		return EnergyAnalysis{}, err
	}
	allowed, err := s.queries.HasUserPermission(ctx, dbgen.HasUserPermissionParams{UserID: principal.UserID, Action: "read", ResourceType: "device"})
	if err != nil {
		return EnergyAnalysis{}, fmt.Errorf("check energy analysis permission: %w", err)
	}
	if !allowed {
		return EnergyAnalysis{}, ErrForbidden
	}

	result := EnergyAnalysis{From: from.UTC(), To: to.UTC(), Timezone: timezone, GeneratedAt: now.UTC(),
		DaylightHours: daylightHours(from, minTime(to, now), location), Hours: [][2]float64{}, Devices: []EnergyAnalysisDevice{}}
	rows, err := s.pool.Query(ctx, energyAnalysisDevicesSQL, principal.UserID, plants, devices)
	if err != nil {
		return EnergyAnalysis{}, fmt.Errorf("energy analysis devices: %w", err)
	}
	index := map[string]int{}
	ids := []string{}
	for rows.Next() {
		var device EnergyAnalysisDevice
		if err := rows.Scan(&device.DeviceID, &device.PlantID, &device.Name, &device.RatedKW); err != nil {
			rows.Close()
			return EnergyAnalysis{}, fmt.Errorf("scan energy analysis device: %w", err)
		}
		if device.RatedKW != nil && *device.RatedKW <= 0 {
			device.RatedKW = nil
		}
		index[device.DeviceID] = len(result.Devices)
		ids = append(ids, device.DeviceID)
		result.Devices = append(result.Devices, device)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return EnergyAnalysis{}, fmt.Errorf("read energy analysis devices: %w", err)
	}
	if len(ids) == 0 {
		return result, nil
	}

	rows, err = s.pool.Query(ctx, energyAnalysisDeviceTotalsSQL, ids, from, to, timezone, daylightFirstHour, daylightLastHour)
	if err != nil {
		return EnergyAnalysis{}, fmt.Errorf("energy analysis totals: %w", err)
	}
	for rows.Next() {
		var id string
		var kwh, peak float64
		var data, ok int
		if err := rows.Scan(&id, &kwh, &peak, &data, &ok); err != nil {
			rows.Close()
			return EnergyAnalysis{}, fmt.Errorf("scan energy analysis totals: %w", err)
		}
		if i, found := index[id]; found {
			d := &result.Devices[i]
			d.EnergyKWh, d.PeakKWh, d.DataHours, d.OKHours = kwh, peak, data, ok
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return EnergyAnalysis{}, fmt.Errorf("read energy analysis totals: %w", err)
	}

	rows, err = s.pool.Query(ctx, energyAnalysisHoursSQL, ids, from, to)
	if err != nil {
		return EnergyAnalysis{}, fmt.Errorf("energy analysis hours: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var hour [2]float64
		if err := rows.Scan(&hour[0], &hour[1]); err != nil {
			return EnergyAnalysis{}, fmt.Errorf("scan energy analysis hour: %w", err)
		}
		result.Hours = append(result.Hours, hour)
	}
	return result, rows.Err()
}

func parseUUIDs(raw []string) ([]pgtype.UUID, error) {
	var ids []pgtype.UUID // nil = no filter (SQL NULL)
	for _, value := range raw {
		id, err := parseUUID(value)
		if err != nil {
			return nil, ErrInvalid
		}
		ids = append(ids, id)
	}
	return ids, nil
}

func minTime(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

// daylightHours counts the whole local hours in [from, to) between
// daylightFirstHour and daylightLastHour: the denominator of availability.
func daylightHours(from, to time.Time, location *time.Location) int {
	count := 0
	for hour := from.Truncate(time.Hour); hour.Before(to); hour = hour.Add(time.Hour) {
		if hour.Before(from) {
			continue
		}
		if h := hour.In(location).Hour(); h >= daylightFirstHour && h <= daylightLastHour {
			count++
		}
	}
	return count
}
