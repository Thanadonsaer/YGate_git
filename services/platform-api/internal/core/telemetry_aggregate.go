package core

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
)

// maxAggregateBuckets caps one response; Analytics asks for ~300.
const maxAggregateBuckets = 2000

type TelemetryBucket struct {
	ObservedAt  time.Time          `json:"observedAt"`
	DataItemMap map[string]float64 `json:"dataItemMap"`
}

type TelemetryAggregate struct {
	BucketSeconds int               `json:"bucketSeconds"`
	Data          []TelemetryBucket `json:"data"`
}

// TelemetryAggregate averages every numeric register of one device into
// fixed buckets aligned to from. One request replaces paging through every
// raw reading, which is what made a 7-day Analytics load hang.
func (s *Service) TelemetryAggregate(ctx context.Context, principal auth.Principal, plantID, deviceID string, from, to time.Time, bucket time.Duration) (TelemetryAggregate, error) {
	plantUUID, err := parseUUID(plantID)
	if err != nil {
		return TelemetryAggregate{}, ErrNotFound
	}
	deviceUUID, err := parseUUID(deviceID)
	if err != nil {
		return TelemetryAggregate{}, ErrNotFound
	}
	if from.IsZero() || to.IsZero() || !from.Before(to) || to.Sub(from) > maxTelemetryHistoryRange ||
		bucket < time.Minute || to.Sub(from)/bucket > maxAggregateBuckets {
		return TelemetryAggregate{}, ErrInvalid
	}
	plant, err := s.queries.GetAuthorizedPlantResource(ctx, dbgen.GetAuthorizedPlantResourceParams{
		PlantID: plantUUID, UserID: principal.UserID, Action: "read", ResourceType: "device",
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return TelemetryAggregate{}, ErrNotFound
	}
	if err != nil {
		return TelemetryAggregate{}, fmt.Errorf("authorize telemetry aggregate: %w", err)
	}
	if _, err = s.queries.GetPlantDevice(ctx, dbgen.GetPlantDeviceParams{
		OrganizationID: plant.OrganizationID, PlantID: plant.ID, DeviceID: deviceUUID,
	}); errors.Is(err, pgx.ErrNoRows) {
		return TelemetryAggregate{}, ErrNotFound
	} else if err != nil {
		return TelemetryAggregate{}, fmt.Errorf("get telemetry device: %w", err)
	}

	rows, err := s.pool.Query(ctx, `
WITH mapped AS (
    SELECT date_bin($4::interval, raw.observed_at, $5::timestamptz) AS bucket,
           telemetry.mapped_data_items(raw.organization_id, raw.plant_id, raw.device_id, device.device_model_id, raw.register_address_map) AS items
    FROM telemetry.raw_register_reading raw
    JOIN plant.device device ON device.organization_id = raw.organization_id AND device.plant_id = raw.plant_id AND device.id = raw.device_id
    WHERE raw.organization_id = $1 AND raw.plant_id = $2 AND raw.device_id = $3
      AND raw.observed_at >= $5 AND raw.observed_at < $6
), averaged AS (
    SELECT bucket, kv.key, avg((kv.value #>> '{}')::double precision) AS value
    FROM mapped CROSS JOIN LATERAL jsonb_each(mapped.items) kv
    WHERE jsonb_typeof(kv.value) = 'number'
    GROUP BY bucket, kv.key
)
SELECT bucket, jsonb_object_agg(key, value)
FROM averaged
GROUP BY bucket
ORDER BY bucket`, plant.OrganizationID, plant.ID, deviceUUID,
		pgtype.Interval{Microseconds: bucket.Microseconds(), Valid: true},
		pgtype.Timestamptz{Time: from.UTC(), Valid: true}, pgtype.Timestamptz{Time: to.UTC(), Valid: true})
	if err != nil {
		return TelemetryAggregate{}, fmt.Errorf("aggregate telemetry: %w", err)
	}
	defer rows.Close()
	result := TelemetryAggregate{BucketSeconds: int(bucket / time.Second), Data: []TelemetryBucket{}}
	for rows.Next() {
		var at pgtype.Timestamptz
		var raw []byte
		if err := rows.Scan(&at, &raw); err != nil {
			return TelemetryAggregate{}, fmt.Errorf("scan telemetry aggregate: %w", err)
		}
		item := TelemetryBucket{ObservedAt: at.Time}
		if err := json.Unmarshal(raw, &item.DataItemMap); err != nil {
			return TelemetryAggregate{}, fmt.Errorf("decode telemetry aggregate: %w", err)
		}
		result.Data = append(result.Data, item)
	}
	return result, rows.Err()
}
