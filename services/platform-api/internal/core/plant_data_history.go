package core

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
)

// DataHistoryDay is one local day on which a gateway serving the plant
// delivered at least one accepted ingest batch.
type DataHistoryDay struct {
	Date    string    `json:"date"`    // YYYY-MM-DD in the requested timezone
	Pulls   int64     `json:"pulls"`   // successful pulls that accepted something
	Batches int64     `json:"batches"` // accepted ingest batches
	First   time.Time `json:"first"`
	Last    time.Time `json:"last"`
}

// PlantDataHistory is the plant's data-arrival record, read from the
// append-only audit log rather than telemetry: raw readings are kept only for
// the retention window, the audit rows are kept for good, so this is what can
// still show that a site was sending data on its commissioning day.
type PlantDataHistory struct {
	PlantID            string           `json:"plantId"`
	Timezone           string           `json:"timezone"`
	GeneratedAt        time.Time        `json:"generatedAt"`
	PlantCreatedAt     *time.Time       `json:"plantCreatedAt"`
	FirstDeviceAddedAt *time.Time       `json:"firstDeviceAddedAt"`
	FirstReceivedAt    *time.Time       `json:"firstReceivedAt"`
	LastReceivedAt     *time.Time       `json:"lastReceivedAt"`
	LoggingSince       *time.Time       `json:"loggingSince"` // first pull audit in the organization: days before it are unknown, not empty
	Gateways           []string         `json:"gateways"`
	Days               []DataHistoryDay `json:"days"`
}

func (s *Service) PlantDataHistory(ctx context.Context, principal auth.Principal, plantID, timezone string, now time.Time) (PlantDataHistory, error) {
	if _, err := time.LoadLocation(timezone); err != nil {
		return PlantDataHistory{}, ErrInvalid
	}
	plantUUID, err := parseUUID(plantID)
	if err != nil {
		return PlantDataHistory{}, ErrNotFound
	}
	plant, err := s.queries.GetAuthorizedPlantResource(ctx, dbgen.GetAuthorizedPlantResourceParams{PlantID: plantUUID, UserID: principal.UserID, Action: "read", ResourceType: "device"})
	if errors.Is(err, pgx.ErrNoRows) {
		return PlantDataHistory{}, ErrNotFound
	}
	if err != nil {
		return PlantDataHistory{}, fmt.Errorf("authorize plant data history: %w", err)
	}
	// The history is read out of the audit log, so it needs audit read on top
	// of plant access, and gateway names need middleware read: a plant viewer
	// must not get through here what the Audit and Middleware pages withhold.
	var canAudit, canGateways bool
	if err := s.pool.QueryRow(ctx, `SELECT auth.has_permission($1, 'read', 'audit', $2, $3), auth.has_permission($1, 'read', 'middleware_client', $2, $3)`,
		principal.UserID, plant.OrganizationID, plant.ID).Scan(&canAudit, &canGateways); err != nil {
		return PlantDataHistory{}, fmt.Errorf("check plant data history permission: %w", err)
	}
	if !canAudit {
		return PlantDataHistory{}, ErrForbidden
	}

	history := PlantDataHistory{PlantID: plantID, Timezone: timezone, GeneratedAt: now, Gateways: []string{}, Days: []DataHistoryDay{}}

	if err := s.pool.QueryRow(ctx, `
SELECT p.created_at,
       (SELECT min(a.occurred_at) FROM public.audit_log a
         WHERE a.organization_id = p.organization_id
           AND a.action IN ('device.created', 'device.auto_onboarded')
           AND a.after_data->>'plantId' = p.id::text),
       (SELECT min(a.occurred_at) FROM public.audit_log a
         WHERE a.organization_id = p.organization_id AND a.action = 'middleware.pull.succeeded'),
       COALESCE((SELECT array_agg(mc.name ORDER BY mc.name)
                   FROM middleware_gateway.middleware_plant mp
                   JOIN auth.middleware_client mc ON mc.id = mp.middleware_client_id
                  WHERE mp.plant_id = p.id), '{}')
FROM plant.plant p
WHERE p.organization_id = $1 AND p.id = $2`, plant.OrganizationID, plant.ID).
		Scan(&history.PlantCreatedAt, &history.FirstDeviceAddedAt, &history.LoggingSince, &history.Gateways); err != nil {
		return PlantDataHistory{}, fmt.Errorf("plant data history milestones: %w", err)
	}
	if !canGateways {
		history.Gateways = []string{}
	}

	rows, err := s.pool.Query(ctx, `
SELECT to_char(a.occurred_at AT TIME ZONE $3, 'YYYY-MM-DD'), count(*),
       sum((a.after_data->>'accepted')::numeric)::bigint, min(a.occurred_at), max(a.occurred_at)
FROM public.audit_log a
WHERE a.organization_id = $1
  AND a.action = 'middleware.pull.succeeded'
  AND a.target_id IN (SELECT middleware_client_id FROM middleware_gateway.middleware_plant WHERE plant_id = $2)
  AND jsonb_typeof(a.after_data->'accepted') = 'number'
  AND (a.after_data->>'accepted')::numeric > 0
GROUP BY 1
ORDER BY 1`, plant.OrganizationID, plant.ID, timezone)
	if err != nil {
		return PlantDataHistory{}, fmt.Errorf("plant data history days: %w", err)
	}
	defer rows.Close()
	for rows.Next() {
		var day DataHistoryDay
		if err := rows.Scan(&day.Date, &day.Pulls, &day.Batches, &day.First, &day.Last); err != nil {
			return PlantDataHistory{}, fmt.Errorf("scan plant data history day: %w", err)
		}
		history.Days = append(history.Days, day)
	}
	if err := rows.Err(); err != nil {
		return PlantDataHistory{}, fmt.Errorf("plant data history days: %w", err)
	}
	if n := len(history.Days); n > 0 {
		first, last := history.Days[0].First, history.Days[n-1].Last
		history.FirstReceivedAt, history.LastReceivedAt = &first, &last
	}
	return history, nil
}
