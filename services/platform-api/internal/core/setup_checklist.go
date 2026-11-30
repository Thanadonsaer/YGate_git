package core

import (
	"context"
	"fmt"

	"ygate/platform-api/internal/auth"
)

// PlantSetup says which setup steps a plant still misses. Each flag is true
// when done; the web page links every missing one to the page that fixes it.
type PlantSetup struct {
	PlantID      string `json:"plantId"`
	Gateway      bool   `json:"gateway"`      // a middleware gateway serves the plant
	DeviceModels bool   `json:"deviceModels"` // every active device has a model
	Roles        bool   `json:"roles"`        // every model has AC_POWER and a yield role
	Capacity     bool   `json:"capacity"`     // installed kWp filled in
	EnergyFlow   bool   `json:"energyFlow"`   // energy flow saved (not just suggested)
	AlarmRule    bool   `json:"alarmRule"`    // at least one active alarm rule
	Devices      int    `json:"devices"`
	// Models without the roles, so the checklist can link straight to them.
	MissingRoleModels []SetupModel `json:"missingRoleModels"`
}

type SetupModel struct {
	ID   string `json:"id"`
	Name string `json:"name"`
}

func (s *Service) PlantSetupChecklist(ctx context.Context, principal auth.Principal) ([]PlantSetup, error) {
	rows, err := s.pool.Query(ctx, `
WITH models AS (
    SELECT m.organization_id, m.id, m.manufacturer || ' ' || m.model AS name,
           bool_or(a.role = 'AC_POWER') IS TRUE AND bool_or(a.role IN ('DAILY_YIELD', 'TOTAL_YIELD')) IS TRUE AS has_roles
    FROM plant.device_model m
    LEFT JOIN plant.register_profile_address a ON a.organization_id = m.organization_id AND a.profile_id = m.register_profile_id
    GROUP BY m.organization_id, m.id
)
SELECT p.id::text,
       EXISTS (SELECT 1 FROM middleware_gateway.middleware_plant mp WHERE mp.plant_id = p.id),
       COALESCE(bool_and(d.device_model_id IS NOT NULL) FILTER (WHERE d.is_active), false),
       COALESCE(bool_and(m.has_roles) FILTER (WHERE d.is_active), false),
       COALESCE(p.installed_ac_kw > 0, false),
       EXISTS (SELECT 1 FROM plant.energy_flow f WHERE f.plant_id = p.id),
       EXISTS (SELECT 1 FROM alarm.alarm_rule r WHERE r.organization_id = p.organization_id AND r.plant_id = p.id AND r.is_active),
       (count(d.id) FILTER (WHERE d.is_active))::int,
       COALESCE(jsonb_agg(DISTINCT jsonb_build_object('id', m.id::text, 'name', m.name)) FILTER (WHERE d.is_active AND NOT m.has_roles), '[]')
FROM plant.plant p
LEFT JOIN plant.device d ON d.organization_id = p.organization_id AND d.plant_id = p.id
LEFT JOIN models m ON m.organization_id = d.organization_id AND m.id = d.device_model_id
WHERE auth.has_permission($1, 'read', 'device', p.organization_id, p.id)
GROUP BY p.id
ORDER BY p.name, p.id
LIMIT 500`, principal.UserID)
	if err != nil {
		return nil, fmt.Errorf("plant setup checklist: %w", err)
	}
	defer rows.Close()
	items := []PlantSetup{}
	for rows.Next() {
		var item PlantSetup
		if err := rows.Scan(&item.PlantID, &item.Gateway, &item.DeviceModels, &item.Roles, &item.Capacity, &item.EnergyFlow, &item.AlarmRule, &item.Devices, &item.MissingRoleModels); err != nil {
			return nil, fmt.Errorf("scan plant setup: %w", err)
		}
		items = append(items, item)
	}
	return items, rows.Err()
}
