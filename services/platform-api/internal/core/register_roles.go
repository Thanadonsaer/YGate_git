package core

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/netip"
	"slices"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
)

// RegisterRoles is what the rollup understands (migration 000058 CHECK).
var RegisterRoles = []string{"AC_POWER", "DAILY_YIELD", "TOTAL_YIELD", "RATED_POWER", "DEVICE_STATUS", "FAULT_CODE"}

// DeviceModelRoles returns role -> address key for the model's register profile.
func (s *Service) DeviceModelRoles(ctx context.Context, principal auth.Principal, modelID string) (map[string]string, error) {
	modelUUID, err := parseUUID(modelID)
	if err != nil {
		return nil, ErrNotFound
	}
	organizationID, err := s.authorizedDeviceModelScope(ctx, principal, modelUUID, "read")
	if err != nil {
		return nil, err
	}
	return modelRoles(ctx, s.pool, organizationID, modelUUID)
}

func modelRoles(ctx context.Context, querier interface {
	Query(context.Context, string, ...any) (pgx.Rows, error)
}, organizationID, modelID pgtype.UUID) (map[string]string, error) {
	rows, err := querier.Query(ctx, `
SELECT address.role, address.address_key
FROM plant.device_model model
JOIN plant.register_profile_address address
  ON address.organization_id = model.organization_id AND address.profile_id = model.register_profile_id
WHERE model.organization_id = $1 AND model.id = $2 AND address.role IS NOT NULL`, organizationID, modelID)
	if err != nil {
		return nil, fmt.Errorf("list register roles: %w", err)
	}
	defer rows.Close()
	roles := map[string]string{}
	for rows.Next() {
		var role, key string
		if err := rows.Scan(&role, &key); err != nil {
			return nil, fmt.Errorf("scan register role: %w", err)
		}
		roles[role] = key
	}
	return roles, rows.Err()
}

// SetDeviceModelRoles replaces every role on the model's register profile
// (shared by all models on that profile). An empty address clears the role.
// The last 8 days are re-rolled afterwards, so newly mapped devices show
// history in the portfolio instead of starting from zero.
func (s *Service) SetDeviceModelRoles(ctx context.Context, principal auth.Principal, modelID string, roles map[string]string, sourceIP *netip.Addr) (map[string]string, error) {
	modelUUID, err := parseUUID(modelID)
	if err != nil {
		return nil, ErrNotFound
	}
	for role := range roles {
		if !slices.Contains(RegisterRoles, role) {
			return nil, fmt.Errorf("%w: unknown role %s", ErrInvalid, role)
		}
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin register roles update: %w", err)
	}
	defer tx.Rollback(ctx)
	organizationID, err := authorizedDeviceModelScopeQuery(ctx, tx, principal, modelUUID, "update")
	if err != nil {
		return nil, err
	}
	var profileID pgtype.UUID
	if err = tx.QueryRow(ctx, `SELECT register_profile_id FROM plant.device_model WHERE organization_id=$1 AND id=$2`, organizationID, modelUUID).Scan(&profileID); err != nil {
		return nil, fmt.Errorf("load device model register profile: %w", err)
	}
	if !profileID.Valid {
		return nil, fmt.Errorf("%w: device model has no register profile", ErrInvalid)
	}
	before, err := modelRoles(ctx, tx, organizationID, modelUUID)
	if err != nil {
		return nil, err
	}
	if _, err = tx.Exec(ctx, `UPDATE plant.register_profile_address SET role = NULL, updated_at = now() WHERE organization_id=$1 AND profile_id=$2 AND role IS NOT NULL`, organizationID, profileID); err != nil {
		return nil, fmt.Errorf("clear register roles: %w", err)
	}
	for role, key := range roles {
		if key == "" {
			continue
		}
		tag, err := tx.Exec(ctx, `UPDATE plant.register_profile_address SET role=$3, updated_at = now() WHERE organization_id=$1 AND profile_id=$2 AND address_key=$4`, organizationID, profileID, role, key)
		if err != nil {
			return nil, fmt.Errorf("set register role: %w", err)
		}
		if tag.RowsAffected() == 0 {
			return nil, fmt.Errorf("%w: address %s is not in this model's register profile", ErrInvalid, key)
		}
	}
	after, err := modelRoles(ctx, tx, organizationID, modelUUID)
	if err != nil {
		return nil, err
	}
	correlationID, err := newUUID()
	if err != nil {
		return nil, err
	}
	beforeJSON, _ := json.Marshal(before)
	afterJSON, _ := json.Marshal(after)
	if err = s.queries.WithTx(tx).CreateAuditEventFull(ctx, dbgen.CreateAuditEventFullParams{OrganizationID: organizationID, ActorUserID: principal.UserID, Action: "device_model_register_roles.updated", TargetType: "device_model", TargetID: modelUUID, BeforeData: beforeJSON, AfterData: afterJSON, SourceIp: sourceIP, CorrelationID: correlationID}); err != nil {
		return nil, fmt.Errorf("audit register roles update: %w", err)
	}
	if err = tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit register roles update: %w", err)
	}
	s.requestReroll()
	return after, nil
}

// Re-rolls are coalesced: at most one runs at a time, and saves made while it
// runs queue exactly one more pass. Repeated PUTs therefore cannot stack up
// concurrent 8-day rollups against the database.
var reroll struct {
	sync.Mutex
	running, pending bool
}

func (s *Service) requestReroll() {
	reroll.Lock()
	defer reroll.Unlock()
	if reroll.running {
		reroll.pending = true
		return
	}
	reroll.running = true
	go func() {
		for {
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
			if _, err := s.pool.Exec(ctx, `SELECT telemetry.rollup_hours(now() - interval '8 days', now())`); err != nil {
				log.Printf("re-rollup after register role change: %v", err)
			}
			cancel()
			reroll.Lock()
			if !reroll.pending {
				reroll.running = false
				reroll.Unlock()
				return
			}
			reroll.pending = false
			reroll.Unlock()
		}
	}()
}
