package core

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/netip"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
)

// EnergyFlowBinding points one flow node at one telemetry point.
type EnergyFlowBinding struct {
	DeviceID string `json:"deviceId"`
	PointKey string `json:"pointKey"`
}

// EnergyFlowConfig is a plant's Site Dashboard topology. A node with no
// binding is not installed and is hidden; PV and load may sum several meters.
// The sign flags say how each bidirectional meter reports direction, so the
// dashboard can normalize before choosing an arrow.
type EnergyFlowConfig struct {
	PV                   []EnergyFlowBinding `json:"pv"`
	Load                 []EnergyFlowBinding `json:"load"`
	Grid                 *EnergyFlowBinding  `json:"grid"`
	GridImportPositive   bool                `json:"gridImportPositive"`
	ESSPower             *EnergyFlowBinding  `json:"essPower"`
	ESSDischargePositive bool                `json:"essDischargePositive"`
	ESSSoc               *EnergyFlowBinding  `json:"essSoc"`
	ESSStored            *EnergyFlowBinding  `json:"essStored"`
	DeadbandKW           float64             `json:"deadbandKw"`
	Configured           bool                `json:"configured"`
	UpdatedAt            *time.Time          `json:"updatedAt"`
}

const maxEnergyFlowMeters = 64

func defaultEnergyFlowConfig() EnergyFlowConfig {
	return EnergyFlowConfig{PV: []EnergyFlowBinding{}, Load: []EnergyFlowBinding{}, GridImportPositive: true, ESSDischargePositive: true, DeadbandKW: 0.5}
}

func (s *Service) EnergyFlow(ctx context.Context, principal auth.Principal, plantID string) (EnergyFlowConfig, error) {
	plant, err := s.authorizedPlant(ctx, s.queries, principal, plantID, "read")
	if err != nil {
		return EnergyFlowConfig{}, err
	}
	config, err := readEnergyFlow(ctx, s.pool, plant.ID)
	if err != nil || config.Configured {
		return config, err
	}
	// Nothing saved yet: suggest PV = every active device's AC_POWER register
	// (register roles, migration 000058). configured stays false, so the
	// editor still asks someone to confirm; grid/load/ESS have no role to
	// infer from and stay empty.
	rows, err := s.pool.Query(ctx, `
SELECT k.device_id::text, k.address_key
FROM telemetry.device_role_key k
JOIN plant.device d ON d.organization_id = k.organization_id AND d.id = k.device_id
WHERE k.plant_id = $1 AND k.role = 'AC_POWER' AND d.is_active
ORDER BY d.name, d.id`, plant.ID)
	if err != nil {
		return EnergyFlowConfig{}, fmt.Errorf("suggest energy flow: %w", err)
	}
	config.PV, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (EnergyFlowBinding, error) {
		var binding EnergyFlowBinding
		return binding, row.Scan(&binding.DeviceID, &binding.PointKey)
	})
	if err != nil {
		return EnergyFlowConfig{}, fmt.Errorf("scan energy flow suggestion: %w", err)
	}
	if config.PV == nil {
		config.PV = []EnergyFlowBinding{}
	}
	return config, nil
}

func (s *Service) UpdateEnergyFlow(ctx context.Context, principal auth.Principal, plantID string, input EnergyFlowConfig, sourceIP *netip.Addr) (EnergyFlowConfig, error) {
	correlationID, err := newUUID()
	if err != nil {
		return EnergyFlowConfig{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return EnergyFlowConfig{}, fmt.Errorf("begin update energy flow: %w", err)
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	plant, err := s.authorizedPlant(ctx, q, principal, plantID, "update")
	if err != nil {
		return EnergyFlowConfig{}, err
	}
	rows, err := tx.Query(ctx, `SELECT id::text FROM plant.device WHERE plant_id=$1`, plant.ID)
	if err != nil {
		return EnergyFlowConfig{}, fmt.Errorf("list plant devices for energy flow: %w", err)
	}
	deviceIDs, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return EnergyFlowConfig{}, fmt.Errorf("scan plant devices for energy flow: %w", err)
	}
	cleaned, err := validateEnergyFlowConfig(input, deviceIDs)
	if err != nil {
		return EnergyFlowConfig{}, err
	}
	before, err := readEnergyFlow(ctx, tx, plant.ID)
	if err != nil {
		return EnergyFlowConfig{}, err
	}
	body, _ := json.Marshal(cleaned)
	if _, err = tx.Exec(ctx, `
INSERT INTO plant.energy_flow (plant_id, config, updated_by, updated_at) VALUES ($1, $2, $3, now())
ON CONFLICT (plant_id) DO UPDATE SET config=EXCLUDED.config, updated_by=EXCLUDED.updated_by, updated_at=now()`,
		plant.ID, body, principal.UserID); err != nil {
		return EnergyFlowConfig{}, fmt.Errorf("save energy flow: %w", err)
	}
	saved, err := readEnergyFlow(ctx, tx, plant.ID)
	if err != nil {
		return EnergyFlowConfig{}, err
	}
	beforeData, _ := json.Marshal(before)
	afterData, _ := json.Marshal(saved)
	if err = q.CreateAuditEventFull(ctx, dbgen.CreateAuditEventFullParams{
		OrganizationID: plant.OrganizationID, ActorUserID: principal.UserID, Action: "plant.energy_flow_updated",
		TargetType: "plant", TargetID: plant.ID, BeforeData: beforeData, AfterData: afterData, SourceIp: sourceIP, CorrelationID: correlationID,
	}); err != nil {
		return EnergyFlowConfig{}, fmt.Errorf("audit energy flow update: %w", err)
	}
	if err = tx.Commit(ctx); err != nil {
		return EnergyFlowConfig{}, fmt.Errorf("commit energy flow: %w", err)
	}
	return saved, nil
}

// authorizedPlant resolves plantID to a plant the caller holds plant:<action> on.
func (s *Service) authorizedPlant(ctx context.Context, q *dbgen.Queries, principal auth.Principal, plantID, action string) (dbgen.GetAuthorizedPlantResourceRow, error) {
	id, err := parseUUID(plantID)
	if err != nil {
		return dbgen.GetAuthorizedPlantResourceRow{}, ErrNotFound
	}
	plant, err := q.GetAuthorizedPlantResource(ctx, dbgen.GetAuthorizedPlantResourceParams{PlantID: id, UserID: principal.UserID, Action: action, ResourceType: "plant"})
	if errors.Is(err, pgx.ErrNoRows) {
		return dbgen.GetAuthorizedPlantResourceRow{}, ErrNotFound
	}
	if err != nil {
		return dbgen.GetAuthorizedPlantResourceRow{}, fmt.Errorf("authorize plant: %w", err)
	}
	return plant, nil
}

func readEnergyFlow(ctx context.Context, querier rowQuerier, plantID pgtype.UUID) (EnergyFlowConfig, error) {
	var body []byte
	var updatedAt time.Time
	err := querier.QueryRow(ctx, `SELECT config, updated_at FROM plant.energy_flow WHERE plant_id=$1`, plantID).Scan(&body, &updatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return defaultEnergyFlowConfig(), nil
	}
	if err != nil {
		return EnergyFlowConfig{}, fmt.Errorf("read energy flow: %w", err)
	}
	config := defaultEnergyFlowConfig()
	if err = json.Unmarshal(body, &config); err != nil {
		return EnergyFlowConfig{}, fmt.Errorf("decode energy flow: %w", err)
	}
	config.Configured = true
	config.UpdatedAt = &updatedAt
	return config, nil
}

// validateEnergyFlowConfig trims the input and rejects bindings to devices
// outside the plant, blank point keys and out-of-range deadbands.
func validateEnergyFlowConfig(input EnergyFlowConfig, plantDeviceIDs []string) (EnergyFlowConfig, error) {
	allowed := make(map[string]bool, len(plantDeviceIDs))
	for _, id := range plantDeviceIDs {
		allowed[strings.ToLower(id)] = true
	}
	clean := func(binding EnergyFlowBinding) (EnergyFlowBinding, bool) {
		binding.DeviceID = strings.ToLower(strings.TrimSpace(binding.DeviceID))
		binding.PointKey = strings.TrimSpace(binding.PointKey)
		return binding, allowed[binding.DeviceID] && binding.PointKey != "" && len(binding.PointKey) <= 200
	}
	cleanList := func(list []EnergyFlowBinding) ([]EnergyFlowBinding, bool) {
		if len(list) > maxEnergyFlowMeters {
			return nil, false
		}
		out := make([]EnergyFlowBinding, 0, len(list))
		for _, binding := range list {
			binding, ok := clean(binding)
			if !ok {
				return nil, false
			}
			out = append(out, binding)
		}
		return out, true
	}
	cleanOne := func(binding *EnergyFlowBinding) (*EnergyFlowBinding, bool) {
		if binding == nil {
			return nil, true
		}
		value, ok := clean(*binding)
		return &value, ok
	}
	out := EnergyFlowConfig{GridImportPositive: input.GridImportPositive, ESSDischargePositive: input.ESSDischargePositive, DeadbandKW: input.DeadbandKW}
	var ok [6]bool
	out.PV, ok[0] = cleanList(input.PV)
	out.Load, ok[1] = cleanList(input.Load)
	out.Grid, ok[2] = cleanOne(input.Grid)
	out.ESSPower, ok[3] = cleanOne(input.ESSPower)
	out.ESSSoc, ok[4] = cleanOne(input.ESSSoc)
	out.ESSStored, ok[5] = cleanOne(input.ESSStored)
	for _, valid := range ok {
		if !valid {
			return EnergyFlowConfig{}, ErrInvalid
		}
	}
	// SOC / stored energy describe the battery node, which only exists with a power meter.
	if out.ESSPower == nil && (out.ESSSoc != nil || out.ESSStored != nil) {
		return EnergyFlowConfig{}, ErrInvalid
	}
	if out.DeadbandKW < 0 || out.DeadbandKW > 1000 {
		return EnergyFlowConfig{}, ErrInvalid
	}
	return out, nil
}
