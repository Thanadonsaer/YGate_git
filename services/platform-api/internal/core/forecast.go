package core

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"

	"ygate/platform-api/internal/auth"
)

// ErrUpstream: the weather service could not be reached or answered badly.
var ErrUpstream = errors.New("upstream unavailable")

// openMeteoURL is a var so tests can point it at an httptest server.
var openMeteoURL = "https://api.open-meteo.com/v1/forecast"

const (
	forecastPastDays   = 14 // calibration window
	forecastAheadDays  = 3
	forecastReportDays = 7 // backcast days shown next to actuals
	defaultPR          = 0.8
)

type ForecastHour struct {
	Time          time.Time `json:"time"`
	IrradianceWm2 float64   `json:"irradianceWm2"`
	ForecastKWh   float64   `json:"forecastKwh"`
	ActualKWh     *float64  `json:"actualKwh"`
}

type ForecastDay struct {
	Date        string   `json:"date"`
	ForecastKWh float64  `json:"forecastKwh"`
	ActualKWh   *float64 `json:"actualKwh"`
}

type PlantForecast struct {
	PlantID     string    `json:"plantId"`
	Name        string    `json:"name"`
	Timezone    string    `json:"timezone"`
	GeneratedAt time.Time `json:"generatedAt"`
	Source      string    `json:"source"`
	// Calibration: "history" (factor fitted on the last 14 days) or
	// "capacity" (kWp x 0.8 when there is not enough history).
	Calibration     string         `json:"calibration"`
	FactorKWhPerWh  float64        `json:"factorKwhPerWhm2"`
	CalibrationDays int            `json:"calibrationDays"`
	CapacityKW      *float64       `json:"capacityKw"`
	AccuracyPct     *float64       `json:"accuracyPct"` // 100 - WAPE of daily totals over the backcast days
	Hours           []ForecastHour `json:"hours"`       // local today .. +2 days
	Days            []ForecastDay  `json:"days"`        // 7 past days, today, 2 ahead
}

type irradiance struct {
	at    time.Time
	hours map[time.Time]float64 // hour start (UTC) -> mean W/m2 over that hour
}

// ponytail: process-local cache, one entry per coordinate, 30 minutes.
// Open-Meteo updates hourly; a shared cache is only worth it with many API nodes.
var irradianceCache sync.Map

func fetchIrradiance(ctx context.Context, lat, lon float64) (map[time.Time]float64, error) {
	key := fmt.Sprintf("%.3f,%.3f", lat, lon)
	if cached, ok := irradianceCache.Load(key); ok && time.Since(cached.(irradiance).at) < 30*time.Minute {
		return cached.(irradiance).hours, nil
	}
	query := url.Values{
		"latitude": {strconv.FormatFloat(lat, 'f', 4, 64)}, "longitude": {strconv.FormatFloat(lon, 'f', 4, 64)},
		"hourly": {"shortwave_radiation"}, "timezone": {"GMT"},
		"past_days": {strconv.Itoa(forecastPastDays)}, "forecast_days": {strconv.Itoa(forecastAheadDays)},
	}
	ctx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, openMeteoURL+"?"+query.Encode(), nil)
	if err != nil {
		return nil, err
	}
	response, err := http.DefaultClient.Do(request)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrUpstream, err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w: open-meteo status %d", ErrUpstream, response.StatusCode)
	}
	var body struct {
		Hourly struct {
			Time      []string   `json:"time"`
			Radiation []*float64 `json:"shortwave_radiation"`
		} `json:"hourly"`
	}
	if err := json.NewDecoder(response.Body).Decode(&body); err != nil {
		return nil, fmt.Errorf("%w: decode open-meteo: %v", ErrUpstream, err)
	}
	hours := make(map[time.Time]float64, len(body.Hourly.Time))
	for i, stamp := range body.Hourly.Time {
		at, err := time.Parse("2006-01-02T15:04", stamp)
		if err != nil || i >= len(body.Hourly.Radiation) || body.Hourly.Radiation[i] == nil {
			continue
		}
		// Open-Meteo radiation is the mean over the hour *ending* at the stamp.
		hours[at.Add(-time.Hour).UTC()] = *body.Hourly.Radiation[i]
	}
	irradianceCache.Store(key, irradiance{at: time.Now(), hours: hours})
	return hours, nil
}

// calibrate fits kWh = factor x W/m2 through the origin on hours that had
// both sun and recorded production. ok=false when there is too little data.
func calibrate(sun map[time.Time]float64, actual map[time.Time]float64) (factor float64, days int, ok bool) {
	var sumActual, sumSun float64
	seen := map[string]bool{}
	for hour, kwh := range actual {
		wm2, has := sun[hour]
		if !has || wm2 < 50 {
			continue
		}
		sumActual += kwh
		sumSun += wm2
		seen[hour.Format("2006-01-02")] = true
	}
	if len(seen) < 3 || sumSun == 0 || sumActual == 0 {
		return 0, len(seen), false
	}
	return sumActual / sumSun, len(seen), true
}

// PlantForecast: hourly production forecast from Open-Meteo irradiance,
// scaled by a factor learned from the plant's own rollup history.
func (s *Service) PlantForecast(ctx context.Context, principal auth.Principal, plantID, timezone string, now time.Time) (PlantForecast, error) {
	location, err := time.LoadLocation(timezone)
	if err != nil {
		return PlantForecast{}, ErrInvalid
	}
	summary, err := s.PortfolioSummary(ctx, principal, timezone, []string{plantID}, now)
	if err != nil {
		return PlantForecast{}, err
	}
	if len(summary.Plants) == 0 {
		return PlantForecast{}, ErrNotFound
	}
	plant := summary.Plants[0]
	if plant.Latitude == nil || plant.Longitude == nil {
		return PlantForecast{}, fmt.Errorf("%w: plant has no coordinates", ErrInvalid)
	}
	sun, err := fetchIrradiance(ctx, *plant.Latitude, *plant.Longitude)
	if err != nil {
		return PlantForecast{}, err
	}

	localNow := now.In(location)
	today := time.Date(localNow.Year(), localNow.Month(), localNow.Day(), 0, 0, 0, 0, location)
	rows, err := s.pool.Query(ctx, `
SELECT hour_start, sum(energy_kwh)::float8
FROM telemetry.device_hourly
WHERE plant_id = $1::uuid AND hour_start >= $2 AND hour_start < $3
GROUP BY hour_start`, plant.PlantID, today.AddDate(0, 0, -forecastPastDays), now)
	if err != nil {
		return PlantForecast{}, fmt.Errorf("forecast history: %w", err)
	}
	actual := map[time.Time]float64{}
	for rows.Next() {
		var hour time.Time
		var kwh float64
		if err := rows.Scan(&hour, &kwh); err != nil {
			rows.Close()
			return PlantForecast{}, fmt.Errorf("scan forecast history: %w", err)
		}
		actual[hour.UTC()] = kwh
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return PlantForecast{}, fmt.Errorf("read forecast history: %w", err)
	}

	result := PlantForecast{PlantID: plant.PlantID, Name: plant.Name, Timezone: timezone, GeneratedAt: now, Source: "open-meteo", CapacityKW: plant.CapacityKW, Hours: []ForecastHour{}, Days: []ForecastDay{}}
	factor, days, ok := calibrate(sun, actual)
	result.CalibrationDays = days
	switch {
	case ok:
		result.Calibration, result.FactorKWhPerWh = "history", factor
	case plant.CapacityKW != nil:
		result.Calibration, result.FactorKWhPerWh = "capacity", *plant.CapacityKW*defaultPR/1000
	default:
		return PlantForecast{}, fmt.Errorf("%w: plant has neither production history nor capacity", ErrInvalid)
	}

	// WAPE (sum of daily errors / sum of actuals): one outage day does not
	// swamp the score the way a per-day percentage average does.
	var errorSum, actualTotal float64
	for day := -forecastReportDays; day < forecastAheadDays; day++ {
		start := today.AddDate(0, 0, day)
		entry := ForecastDay{Date: start.Format("2006-01-02")}
		var actualSum float64
		var hasActual bool
		for hour := start; hour.Before(start.AddDate(0, 0, 1)); hour = hour.Add(time.Hour) {
			key := hour.UTC()
			forecast := sun[key] * result.FactorKWhPerWh
			entry.ForecastKWh += forecast
			kwh, has := actual[key]
			if has {
				actualSum += kwh
				hasActual = true
			}
			if day >= 0 {
				item := ForecastHour{Time: key, IrradianceWm2: sun[key], ForecastKWh: forecast}
				if has {
					v := kwh
					item.ActualKWh = &v
				}
				result.Hours = append(result.Hours, item)
			}
		}
		if hasActual {
			entry.ActualKWh = &actualSum
			if day < 0 && actualSum > 0 {
				errorSum += math.Abs(entry.ForecastKWh - actualSum)
				actualTotal += actualSum
			}
		}
		result.Days = append(result.Days, entry)
	}
	if actualTotal > 0 {
		accuracy := math.Max(0, 100-errorSum/actualTotal*100)
		result.AccuracyPct = &accuracy
	}
	return result, nil
}
