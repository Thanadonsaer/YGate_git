package core

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/netip"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/database/dbgen"
	"ygate/platform-api/internal/gatewayhub"
)

var (
	ErrMiddlewareNotFound   = errors.New("middleware gateway not found")
	ErrMiddlewareInvalid    = errors.New("invalid middleware gateway data")
	ErrMiddlewareConflict   = errors.New("middleware gateway already exists")
	ErrMiddlewareOffline    = errors.New("middleware gateway is offline")
	ErrMiddlewareCommandNAK = errors.New("middleware gateway rejected the command")
)

// MiddlewareGateway is the admin-facing view of a middleware_client row
// extended with the gateway-identity fields this feature adds.
type MiddlewareGateway struct {
	ID                    string     `json:"id"`
	OrganizationID        string     `json:"organizationId"`
	OrganizationName      string     `json:"organizationName"`
	Name                  string     `json:"name"`
	SiteName              string     `json:"siteName"`
	KeyPrefix             string     `json:"keyPrefix"`
	SoftwareVersion       *string    `json:"softwareVersion"`
	AutoOnboard           bool       `json:"autoOnboard"`
	IsActive              bool       `json:"isActive"`
	IsOnline              bool       `json:"isOnline"`
	ConfigVersion         int64      `json:"configVersion"`
	ConfigAppliedVersion  int64      `json:"configAppliedVersion"`
	PollIntervalSeconds   int32      `json:"pollIntervalSeconds"`
	CommandTimeoutSeconds int32      `json:"commandTimeoutSeconds"`
	IdleHeartbeatSeconds  int32      `json:"idleHeartbeatSeconds"`
	APIPollingEnabled     bool       `json:"apiPollingEnabled"`
	LastSeenAt            *time.Time `json:"lastSeenAt"`
	CreatedAt             time.Time  `json:"createdAt"`
	UpdatedAt             time.Time  `json:"updatedAt"`
}

type CreatedMiddlewareGateway struct {
	MiddlewareGateway
	APIKey string `json:"apiKey"`
}

type CreateMiddlewareInput struct {
	OrganizationID        string
	Name                  string
	SiteName              string
	AutoOnboard           bool
	PollIntervalSeconds   int32
	CommandTimeoutSeconds int32
	IdleHeartbeatSeconds  int32
	APIPollingEnabled     bool
}

type UpdateMiddlewareInput struct {
	Name                  string
	SiteName              string
	IsActive              bool
	AutoOnboard           bool
	PollIntervalSeconds   int32
	CommandTimeoutSeconds int32
	IdleHeartbeatSeconds  int32
	APIPollingEnabled     bool
}

// The config snapshot shape is intentionally identical, field for field, to
// modbus-api-middleware/internal/domain/configuration.go's Brand/DeviceSet/
// Address/ConnectionConfig/Plant structs. It is stored as-is in
// middleware_client.config_snapshot and pushed to the gateway as-is over
// the realtime WebSocket -- no server-side translation step, so the
// middleware's existing Save*/domain decode logic can consume it directly.

type MiddlewareAddress struct {
	AddressID    int64   `json:"addressId"`
	DeviceSetID  int64   `json:"deviceSetId"`
	FunctionCode int     `json:"functionCode"`
	Register     int     `json:"register"`
	Description  string  `json:"description"`
	CanonicalKey string  `json:"canonicalKey,omitempty"`
	SourceTag    string  `json:"sourceTag,omitempty"`
	Factor       float64 `json:"factor"`
	Offset       float64 `json:"offset,omitempty"`
	DataType     string  `json:"dataType"`
	Length       int     `json:"length,omitempty"`
	WordOrder    string  `json:"wordOrder,omitempty"`
	SourceUnit   string  `json:"sourceUnit,omitempty"`
	Remark       string  `json:"remark,omitempty"`
	Enabled      bool    `json:"enabled"`
}

type MiddlewareDeviceSet struct {
	DeviceSetID  int64               `json:"deviceSetId"`
	BrandID      int64               `json:"brandId,omitempty"`
	BrandName    string              `json:"brandName,omitempty"`
	DevTypeID    int                 `json:"devTypeId,omitempty"`
	DevType      string              `json:"devType"`
	DevModel     string              `json:"devModel"`
	AddressMode  string              `json:"addressMode,omitempty"`
	ByteOrder    string              `json:"byteOrder,omitempty"`
	WordOrder    string              `json:"wordOrder,omitempty"`
	MaxBlockSize int                 `json:"maxBlockSize,omitempty"`
	Addresses    []MiddlewareAddress `json:"addresses"`
}

type MiddlewareBrand struct {
	BrandID          int64  `json:"brandId"`
	BrandName        string `json:"brandName"`
	BrandDescription string `json:"brandDescription,omitempty"`
}

type MiddlewareConnection struct {
	ConnectionID   int64  `json:"connectionId"`
	ConnectionName string `json:"connectionName"`
	Host           string `json:"host"`
	Port           int    `json:"port"`
	UnitID         int    `json:"unitId,omitempty"`
	// SlaveID is only read on import: a Middleware older than the unitId
	// field exports its unit as slaveId alone.
	SlaveID     int    `json:"slaveId,omitempty"`
	DeviceSetID int64  `json:"deviceSetId"`
	DevDn       string `json:"devDn,omitempty"`
	DeviceName  string `json:"deviceName,omitempty"`
	PlantCode   string `json:"plantCode,omitempty"`
	PlantName   string `json:"plantName,omitempty"`
	Enabled     bool   `json:"enabled"`
}

type MiddlewarePlant struct {
	PlantCode string `json:"plantCode"`
	PlantName string `json:"plantName"`
}

type MiddlewareConfigSnapshot struct {
	Version             int64                  `json:"version"`
	Brands              []MiddlewareBrand      `json:"brands"`
	DeviceSets          []MiddlewareDeviceSet  `json:"deviceSets"`
	Connections         []MiddlewareConnection `json:"connections"`
	Plants              []MiddlewarePlant      `json:"plants"`
	SendIntervalSeconds int32                  `json:"sendIntervalSeconds,omitempty"`
	APIPollingEnabled   bool                   `json:"apiPollingEnabled"`
	// omitempty so a gateway running an older build, which does not know the
	// field, is simply left on its own default instead of being sent a zero.
	IdleHeartbeatSeconds int32 `json:"idleHeartbeatSeconds,omitempty"`
}

type ImportMiddlewareConfigResult struct {
	DeviceModelsCreated      int                         `json:"deviceModelsCreated"`
	DeviceModelsReused       int                         `json:"deviceModelsReused"`
	RegisterMetadataUpserted int                         `json:"registerMetadataUpserted"`
	RegisterMetadataSkipped  int                         `json:"registerMetadataSkipped"`
	RegisterMetadataPruned   int                         `json:"registerMetadataPruned"`
	DevicesCreated           int                         `json:"devicesCreated"`
	DevicesUpdated           int                         `json:"devicesUpdated"`
	DevicesSkipped           int                         `json:"devicesSkipped"`
	ConnectionsFound         []ImportedConnectionSummary `json:"connectionsFound"`
}

type ImportedConnectionSummary struct {
	Host        string `json:"host"`
	Port        int    `json:"port"`
	UnitID      int    `json:"unitId"`
	DeviceModel string `json:"deviceModel"`
}

// normalizeModbusDataType mirrors modbus-api-middleware/internal/decoder.NormalizeDataType --
// duplicated here (not imported: different Go module) so a legacy
// Middleware's free-text data types (SHORT/USHORT/FLOAT/...) map onto the
// canonical MIDDLEWARE_DATA_TYPES the rest of this system already uses.
func normalizeModbusDataType(dataType string) string {
	switch strings.ToUpper(strings.TrimSpace(dataType)) {
	case "SHORT", "INT16":
		return "I16"
	case "USHORT", "UINT16":
		return "U16"
	case "LONG", "SLONG", "INT32", "S32", "SW_INT", "SMA_INT32":
		return "I32"
	case "ULONG", "DWORD", "UINT32", "SW_UINT", "SMA_UINT32":
		return "U32"
	case "UINT64", "SMA_UINT64":
		return "U64"
	case "FLOAT", "SW_FLOAT":
		return "FLOAT32"
	default:
		return strings.ToUpper(strings.TrimSpace(dataType))
	}
}

// importFromSnapshot upserts DeviceModel + DeviceModelRegisterMetadata rows,
// and syncs Device rows (IP/Port/Unit ID), from an already-decoded
// MiddlewareConfigSnapshot pulled live from a Middleware's local config (see
// ImportMiddlewareConfig). Idempotent: an existing DeviceModel (matched by
// manufacturer/deviceType/model) is reused, never duplicated; register
// metadata is upserted by addressKey the same way the Register Metadata
// page's own PUT already works. Each Connection is matched to a Device by
// (Plant matched via PlantCode, Device matched via external_id=DevDn) --
// only Plants that already exist in the platform are touched (Plant
// creation stays a human decision, see the design spec); a Connection whose
// Plant isn't found yet is skipped and counted, never silently dropped.
// When a Connection's PlantCode doesn't match any Plant (a Middleware's
// local Connection editor lets PlantCode default from the Connection name's
// first "-"-separated segment, e.g. "RASC" for "RASC-INV-1" -- unreliable
// for any real code containing its own hyphen, like "PTT-RASC"), it falls
// back to this Middleware's single assigned Plant when there is exactly
// one (middleware_plant already scopes Push Config the same way, so this
// isn't a guess beyond what the admin already configured).
func (s *Service) importFromSnapshot(ctx context.Context, principal auth.Principal, organizationID, middlewareID string, snapshot MiddlewareConfigSnapshot, sourceIP *netip.Addr) (ImportMiddlewareConfigResult, error) {
	var result ImportMiddlewareConfigResult

	existing, err := s.DeviceModels(ctx, principal)
	if err != nil {
		return result, fmt.Errorf("list existing device models: %w", err)
	}
	type modelKey struct{ manufacturer, deviceType, model string }
	byKey := make(map[modelKey]string, len(existing))
	for _, m := range existing {
		if m.OrganizationID != organizationID {
			continue
		}
		byKey[modelKey{m.Manufacturer, m.DeviceType, m.Model}] = m.ID
	}

	plants, err := s.Plants(ctx, principal)
	if err != nil {
		return result, fmt.Errorf("list existing plants: %w", err)
	}
	plantIDByCode := make(map[string]string, len(plants))
	for _, p := range plants {
		if p.OrganizationID != organizationID {
			continue
		}
		plantIDByCode[strings.ToUpper(strings.TrimSpace(p.Code))] = p.ID
	}
	var fallbackPlantID string
	if mwUUID, err := parseUUID(middlewareID); err == nil {
		var assignedPlantIDs []string
		rows, err := s.pool.Query(ctx, `SELECT plant_id FROM middleware_gateway.middleware_plant WHERE middleware_client_id=$1`, mwUUID)
		if err != nil {
			return result, fmt.Errorf("load assigned plants: %w", err)
		}
		for rows.Next() {
			var id pgtype.UUID
			if err = rows.Scan(&id); err != nil {
				rows.Close()
				return result, err
			}
			assignedPlantIDs = append(assignedPlantIDs, uuidString(id))
		}
		rows.Close()
		if err = rows.Err(); err != nil {
			return result, err
		}
		if len(assignedPlantIDs) == 1 {
			fallbackPlantID = assignedPlantIDs[0]
		}
	}

	brandNames := make(map[int64]string, len(snapshot.Brands))
	for _, b := range snapshot.Brands {
		brandNames[b.BrandID] = b.BrandName
	}

	resolvedModelName := make(map[int64]string, len(snapshot.DeviceSets))
	modelIDByDeviceSet := make(map[int64]string, len(snapshot.DeviceSets))
	for _, ds := range snapshot.DeviceSets {
		manufacturer := strings.TrimSpace(brandNames[ds.BrandID])
		if manufacturer == "" {
			manufacturer = strings.TrimSpace(ds.BrandName)
		}
		devType := strings.TrimSpace(ds.DevType)
		devModel := strings.TrimSpace(ds.DevModel)
		// Match by the SAME trimmed key CreateDeviceModel stores under (it
		// trims on write) -- comparing raw, untrimmed snapshot text against
		// already-trimmed stored names silently missed every match whenever
		// a Middleware's local device_sets row had stray whitespace, so
		// every re-import created a brand-new (functionally duplicate)
		// Device Model + register set instead of reusing the existing one.
		key := modelKey{manufacturer, devType, devModel}
		modelID, ok := byKey[key]
		if ok {
			result.DeviceModelsReused++
		} else {
			created, err := s.CreateDeviceModel(ctx, principal, DeviceModelInput{
				OrganizationID: organizationID, Manufacturer: manufacturer, DeviceType: devType, Model: devModel, IsActive: true,
			}, sourceIP)
			if err != nil {
				return result, fmt.Errorf("create device model %s/%s/%s: %w", manufacturer, devType, devModel, err)
			}
			modelID = created.ID
			byKey[key] = modelID
			result.DeviceModelsCreated++
		}
		resolvedModelName[ds.DeviceSetID] = fmt.Sprintf("%s / %s / %s", manufacturer, devType, devModel)
		modelIDByDeviceSet[ds.DeviceSetID] = modelID

		// Address Key is "reg"+register, the key ingestion auto-creates and
		// the decoders look up -- a middleware's own CanonicalKey naming isn't
		// carried over. Telemetry is keyed by register number alone
		// (ADR-0004), so a second address on the same register (e.g. read via
		// both FC3 and FC4) can never be told apart on the wire: the old
		// "reg<n>_fc<fc>" key matched no reading, and both reads overwrote each
		// other at the Middleware. Keep the first, skip the rest.
		usedKeys := make(map[string]bool, len(ds.Addresses))
		for _, addr := range ds.Addresses {
			addressKey := fmt.Sprintf("reg%d", addr.Register)
			if usedKeys[addressKey] {
				log.Printf("import middleware %s: skip register %d FC%d on %s: register already imported under another function code", middlewareID, addr.Register, addr.FunctionCode, resolvedModelName[ds.DeviceSetID])
				result.RegisterMetadataSkipped++
				continue
			}
			usedKeys[addressKey] = true
			functionCode := int32(addr.FunctionCode)
			register := int32(addr.Register)
			_, err := s.SetDeviceModelRegisterMetadata(ctx, principal, modelID, UpdateDeviceModelRegisterMetadataInput{
				UpdateDeviceRegisterMetadataInput: UpdateDeviceRegisterMetadataInput{
					AddressKey: addressKey, DisplayName: addr.Description, Unit: addr.SourceUnit, DataType: "number", Scale: addr.Factor, Offset: addr.Offset, Decimals: 2, IsEnabled: addr.Enabled,
				},
				ModbusFunctionCode: &functionCode,
				ModbusRegister:     &register,
				ModbusWordOrder:    addr.WordOrder,
				ModbusDataType:     normalizeModbusDataType(addr.DataType),
			}, sourceIP)
			if err != nil {
				// ponytail: best-effort per row (each write is its own tx);
				// one import tx needs *InTx variants of the public writers.
				log.Printf("import middleware %s: skip register %s on %s: %v", middlewareID, addressKey, resolvedModelName[ds.DeviceSetID], err)
				result.RegisterMetadataSkipped++
				continue
			}
			result.RegisterMetadataUpserted++
		}

		// A re-import must fully replace this model's Modbus register map with
		// what the middleware reports now, not just add to it -- otherwise
		// stale rows left behind by an earlier import (e.g. ones keyed under a
		// since-changed addressKey scheme) linger forever and get sent to
		// every middleware as duplicate addresses on top of the current ones.
		// Only modbus-mapped rows are pruned; manually-added non-Modbus
		// register metadata for this model (modbus_function_code IS NULL) is
		// left untouched.
		keepKeys := make([]string, 0, len(usedKeys))
		for k := range usedKeys {
			keepKeys = append(keepKeys, k)
		}
		pruned, err := s.pruneModbusRegisterMetadata(ctx, principal, modelID, keepKeys, sourceIP)
		if err != nil {
			return result, fmt.Errorf("prune stale register metadata for %s: %w", resolvedModelName[ds.DeviceSetID], err)
		}
		result.RegisterMetadataPruned += pruned
	}

	// deviceIDByExternalID is loaded lazily per Plant (most imports only ever
	// touch the one or few Plants a gateway serves) and reused across
	// Connections that land on the same Plant.
	deviceIDByExternalID := make(map[string]map[string]string)
	for _, conn := range snapshot.Connections {
		if conn.UnitID <= 0 {
			conn.UnitID = conn.SlaveID
		}
		result.ConnectionsFound = append(result.ConnectionsFound, ImportedConnectionSummary{
			Host: conn.Host, Port: conn.Port, UnitID: conn.UnitID, DeviceModel: resolvedModelName[conn.DeviceSetID],
		})

		modelID, ok := modelIDByDeviceSet[conn.DeviceSetID]
		externalID := strings.TrimSpace(conn.DevDn)
		if externalID == "" {
			externalID = strings.TrimSpace(conn.ConnectionName)
		}
		plantID, plantOk := plantIDByCode[strings.ToUpper(strings.TrimSpace(conn.PlantCode))]
		if !plantOk && fallbackPlantID != "" {
			plantID, plantOk = fallbackPlantID, true
		}
		if !ok || externalID == "" || !plantOk {
			result.DevicesSkipped++
			continue
		}

		if deviceIDByExternalID[plantID] == nil {
			plantDevices, err := s.Devices(ctx, principal, plantID)
			if err != nil {
				return result, fmt.Errorf("list existing devices for plant %s: %w", conn.PlantCode, err)
			}
			byExternalID := make(map[string]string, len(plantDevices))
			for _, d := range plantDevices {
				byExternalID[d.ExternalID] = d.ID
			}
			deviceIDByExternalID[plantID] = byExternalID
		}

		name := strings.TrimSpace(conn.DeviceName)
		if name == "" {
			name = externalID
		}
		var port *int32
		if conn.Port > 0 {
			p := int32(conn.Port)
			port = &p
		}

		if deviceID, exists := deviceIDByExternalID[plantID][externalID]; exists {
			if _, err := s.UpdateDevice(ctx, principal, plantID, deviceID, UpdateDeviceInput{
				Name: name, DeviceModelID: modelID, ModbusHost: conn.Host, ModbusPort: port, ModbusUnitID: int32(conn.UnitID), IsActive: conn.Enabled,
			}, sourceIP); err != nil {
				log.Printf("import middleware %s: skip device update %s: %v", middlewareID, externalID, err)
				result.DevicesSkipped++
				continue
			}
			result.DevicesUpdated++
		} else {
			created, err := s.CreateDevice(ctx, principal, plantID, CreateDeviceInput{
				ExternalID: externalID, Name: name, DeviceModelID: modelID, ModbusHost: conn.Host, ModbusPort: port, ModbusUnitID: int32(conn.UnitID),
			}, sourceIP)
			if err != nil {
				log.Printf("import middleware %s: skip device create %s: %v", middlewareID, externalID, err)
				result.DevicesSkipped++
				continue
			}
			deviceIDByExternalID[plantID][externalID] = created.ID
			result.DevicesCreated++
		}
	}
	return result, nil
}

type ConfigAckInput struct {
	Version int64
	Status  string // APPLIED | FAILED
	Reason  string
}

func (s *Service) Middlewares(ctx context.Context, principal auth.Principal) ([]MiddlewareGateway, error) {
	allowed, err := s.queries.HasUserPermission(ctx, dbgen.HasUserPermissionParams{UserID: principal.UserID, Action: "read", ResourceType: "middleware_client"})
	if err != nil {
		return nil, fmt.Errorf("check middleware read permission: %w", err)
	}
	if !allowed {
		return nil, ErrForbidden
	}
	rows, err := s.pool.Query(ctx, `
SELECT mc.id, mc.organization_id, o.name, mc.name, mc.site_name, mc.key_prefix, mc.software_version,
	       mc.auto_onboard, mc.is_active, mc.config_version, mc.config_applied_version, mc.poll_interval_seconds, mc.command_timeout_seconds, mc.idle_heartbeat_seconds, mc.api_polling_enabled, mc.last_seen_at, mc.created_at, mc.updated_at
FROM auth.middleware_client mc
JOIN organization o ON o.id = mc.organization_id
WHERE auth.has_permission($1, 'read', 'middleware_client', mc.organization_id, NULL)
ORDER BY o.name, mc.name
LIMIT 200`, principal.UserID)
	if err != nil {
		return nil, fmt.Errorf("list middlewares: %w", err)
	}
	defer rows.Close()
	gateways := []MiddlewareGateway{}
	for rows.Next() {
		gateway, err := scanMiddlewareGateway(rows)
		if err != nil {
			return nil, err
		}
		gateway.IsOnline = s.hub.IsOnline(gateway.ID)
		gateways = append(gateways, gateway)
	}
	return gateways, rows.Err()
}

func (s *Service) CreateMiddleware(ctx context.Context, principal auth.Principal, input CreateMiddlewareInput, sourceIP *netip.Addr) (CreatedMiddlewareGateway, error) {
	organizationID := principal.OrganizationID
	var err error
	if strings.TrimSpace(input.OrganizationID) != "" {
		organizationID, err = parseUUID(input.OrganizationID)
		if err != nil {
			return CreatedMiddlewareGateway{}, ErrMiddlewareInvalid
		}
	}
	input.Name = strings.TrimSpace(input.Name)
	input.SiteName = strings.TrimSpace(input.SiteName)
	if input.PollIntervalSeconds == 0 {
		input.PollIntervalSeconds = 60
	}
	if input.IdleHeartbeatSeconds == 0 {
		input.IdleHeartbeatSeconds = 1800
	}
	if input.CommandTimeoutSeconds == 0 {
		input.CommandTimeoutSeconds = 60
	}
	if input.Name == "" || len(input.Name) > 200 || len(input.SiteName) > 200 || !organizationID.Valid ||
		input.PollIntervalSeconds < 5 || input.PollIntervalSeconds > 3600 ||
		input.CommandTimeoutSeconds < 5 || input.CommandTimeoutSeconds > 300 ||
		input.IdleHeartbeatSeconds < 60 || input.IdleHeartbeatSeconds > 86400 {
		return CreatedMiddlewareGateway{}, ErrMiddlewareInvalid
	}
	secret := make([]byte, 32)
	if _, err = rand.Read(secret); err != nil {
		return CreatedMiddlewareGateway{}, fmt.Errorf("generate middleware api key: %w", err)
	}
	apiKey := "ygm_" + base64.RawURLEncoding.EncodeToString(secret)
	keyHash := sha256.Sum256([]byte(apiKey))
	id, err := newUUID()
	if err != nil {
		return CreatedMiddlewareGateway{}, err
	}
	correlationID, err := newUUID()
	if err != nil {
		return CreatedMiddlewareGateway{}, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return CreatedMiddlewareGateway{}, fmt.Errorf("begin create middleware: %w", err)
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	if err = s.requireOrganizationPermission(ctx, q, principal, "create", "middleware_client", organizationID); err != nil {
		return CreatedMiddlewareGateway{}, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO auth.middleware_client(id, organization_id, name, site_name, key_prefix, key_hash, auto_onboard, poll_interval_seconds, api_polling_enabled, idle_heartbeat_seconds, command_timeout_seconds) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
		id, organizationID, input.Name, input.SiteName, apiKey[:12], keyHash[:], input.AutoOnboard, input.PollIntervalSeconds, input.APIPollingEnabled, input.IdleHeartbeatSeconds, input.CommandTimeoutSeconds); err != nil {
		return CreatedMiddlewareGateway{}, mapMiddlewareWriteError(err)
	}
	gateway, err := s.getMiddlewareInTx(ctx, tx, id)
	if err != nil {
		return CreatedMiddlewareGateway{}, err
	}
	after, _ := json.Marshal(gateway)
	if err = q.CreateAuditEventFull(ctx, dbgen.CreateAuditEventFullParams{
		OrganizationID: organizationID, ActorUserID: principal.UserID, Action: "middleware_client.created",
		TargetType: "middleware_client", TargetID: id, AfterData: after, SourceIp: sourceIP, CorrelationID: correlationID,
	}); err != nil {
		return CreatedMiddlewareGateway{}, fmt.Errorf("audit middleware create: %w", err)
	}
	if err = tx.Commit(ctx); err != nil {
		return CreatedMiddlewareGateway{}, fmt.Errorf("commit create middleware: %w", err)
	}
	return CreatedMiddlewareGateway{MiddlewareGateway: gateway, APIKey: apiKey}, nil
}

func (s *Service) UpdateMiddleware(ctx context.Context, principal auth.Principal, middlewareID string, input UpdateMiddlewareInput, sourceIP *netip.Addr) (MiddlewareGateway, error) {
	id, err := parseUUID(middlewareID)
	if err != nil {
		return MiddlewareGateway{}, ErrMiddlewareNotFound
	}
	input.Name = strings.TrimSpace(input.Name)
	input.SiteName = strings.TrimSpace(input.SiteName)
	if input.PollIntervalSeconds == 0 {
		input.PollIntervalSeconds = 60
	}
	if input.IdleHeartbeatSeconds == 0 {
		input.IdleHeartbeatSeconds = 1800
	}
	if input.CommandTimeoutSeconds == 0 {
		input.CommandTimeoutSeconds = 60
	}
	if input.Name == "" || len(input.Name) > 200 || len(input.SiteName) > 200 ||
		input.PollIntervalSeconds < 5 || input.PollIntervalSeconds > 3600 ||
		input.CommandTimeoutSeconds < 5 || input.CommandTimeoutSeconds > 300 ||
		input.IdleHeartbeatSeconds < 60 || input.IdleHeartbeatSeconds > 86400 {
		return MiddlewareGateway{}, ErrMiddlewareInvalid
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return MiddlewareGateway{}, fmt.Errorf("begin update middleware: %w", err)
	}
	defer tx.Rollback(ctx)
	q := s.queries.WithTx(tx)
	before, err := s.getMiddlewareInTx(ctx, tx, id)
	if errors.Is(err, pgx.ErrNoRows) {
		return MiddlewareGateway{}, ErrMiddlewareNotFound
	}
	if err != nil {
		return MiddlewareGateway{}, err
	}
	organizationID, err := parseUUID(before.OrganizationID)
	if err != nil {
		return MiddlewareGateway{}, ErrMiddlewareNotFound
	}
	if err = s.requireOrganizationPermission(ctx, q, principal, "update", "middleware_client", organizationID); err != nil {
		return MiddlewareGateway{}, err
	}
	if _, err = tx.Exec(ctx, `UPDATE auth.middleware_client SET name=$2, site_name=$3, is_active=$4, auto_onboard=$5, poll_interval_seconds=$6, api_polling_enabled=$7, idle_heartbeat_seconds=$8, command_timeout_seconds=$9, updated_at=now() WHERE id=$1`,
		id, input.Name, input.SiteName, input.IsActive, input.AutoOnboard, input.PollIntervalSeconds, input.APIPollingEnabled, input.IdleHeartbeatSeconds, input.CommandTimeoutSeconds); err != nil {
		return MiddlewareGateway{}, mapMiddlewareWriteError(err)
	}
	after, err := s.getMiddlewareInTx(ctx, tx, id)
	if err != nil {
		return MiddlewareGateway{}, err
	}
	correlationID, err := newUUID()
	if err != nil {
		return MiddlewareGateway{}, err
	}
	beforeJSON, _ := json.Marshal(before)
	afterJSON, _ := json.Marshal(after)
	if err = q.CreateAuditEventFull(ctx, dbgen.CreateAuditEventFullParams{
		OrganizationID: organizationID, ActorUserID: principal.UserID, Action: "middleware_client.updated",
		TargetType: "middleware_client", TargetID: id, BeforeData: beforeJSON, AfterData: afterJSON,
		SourceIp: sourceIP, CorrelationID: correlationID,
	}); err != nil {
		return MiddlewareGateway{}, fmt.Errorf("audit middleware update: %w", err)
	}
	if err = tx.Commit(ctx); err != nil {
		return MiddlewareGateway{}, fmt.Errorf("commit update middleware: %w", err)
	}
	return after, nil
}

// MiddlewareConfig returns the last computed-and-pushed config snapshot for
// middlewareID (read-only -- see buildConfigSnapshot for how it's produced).
func (s *Service) MiddlewareConfig(ctx context.Context, principal auth.Principal, middlewareID string) (MiddlewareConfigSnapshot, error) {
	id, err := parseUUID(middlewareID)
	if err != nil {
		return MiddlewareConfigSnapshot{}, ErrMiddlewareNotFound
	}
	var raw []byte
	var version int64
	var organizationID pgtype.UUID
	err = s.pool.QueryRow(ctx, `SELECT organization_id, config_snapshot, config_version FROM auth.middleware_client WHERE id=$1`, id).Scan(&organizationID, &raw, &version)
	if errors.Is(err, pgx.ErrNoRows) {
		return MiddlewareConfigSnapshot{}, ErrMiddlewareNotFound
	}
	if err != nil {
		return MiddlewareConfigSnapshot{}, fmt.Errorf("get middleware config: %w", err)
	}
	if err = authorize(ctx, s.pool, principal, "read", "middleware_config", organizationID, pgtype.UUID{}); err != nil {
		return MiddlewareConfigSnapshot{}, err
	}
	snapshot := MiddlewareConfigSnapshot{Version: version, Brands: []MiddlewareBrand{}, DeviceSets: []MiddlewareDeviceSet{}, Connections: []MiddlewareConnection{}, Plants: []MiddlewarePlant{}}
	if len(raw) > 0 {
		if err = json.Unmarshal(raw, &snapshot); err != nil {
			return MiddlewareConfigSnapshot{}, fmt.Errorf("decode stored middleware config: %w", err)
		}
	}
	snapshot.Version = version
	return snapshot, nil
}

// RunMiddlewareCommand relays a connect-test/read-now command for deviceID
// to whichever Middleware currently serves its Plant, and waits (up to 15s)
// for the result.
func (s *Service) RunMiddlewareCommand(ctx context.Context, principal auth.Principal, plantID, deviceID, kind string) (json.RawMessage, error) {
	devUUID, err := parseUUID(deviceID)
	if err != nil {
		return nil, ErrNotFound
	}
	plantUUID, err := parseUUID(plantID)
	if err != nil {
		return nil, ErrNotFound
	}
	var organizationID pgtype.UUID
	var middlewareID pgtype.UUID
	err = s.pool.QueryRow(ctx, `
SELECT d.organization_id, mp.middleware_client_id
FROM plant.device d
LEFT JOIN middleware_gateway.middleware_plant mp ON mp.plant_id = d.plant_id
WHERE d.id=$1 AND d.plant_id=$2`, devUUID, plantUUID).Scan(&organizationID, &middlewareID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("resolve device middleware: %w", err)
	}
	if err = authorize(ctx, s.pool, principal, "read", "middleware_config", organizationID, plantUUID); err != nil {
		return nil, err
	}
	if !middlewareID.Valid {
		return nil, ErrMiddlewareOffline
	}
	runCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	// The browser renders {ok, data, error} next to the device, so a gateway
	// that answered ok:false is a test result to show, not a request failure.
	data, err := s.hub.Call(runCtx, uuidString(middlewareID), kind, map[string]any{"connectionId": wireID(devUUID)}, nil)
	var rejected *gatewayhub.RejectedError
	if errors.As(err, &rejected) {
		return json.Marshal(map[string]any{"ok": false, "error": rejected.Reason})
	}
	if err != nil {
		return nil, middlewareCallError(kind, err)
	}
	if kind == "readNow" {
		data = s.decodeReadNow(ctx, devUUID, data)
	}
	return json.Marshal(map[string]any{"ok": true, "data": data})
}

// decodeReadNow adds dataItemMap/displayItemMap to a read-now reading, made
// by the same SQL decoders the telemetry read models use, so Test Read shows
// scaled values and labels instead of the raw registers the Middleware sends.
// On any failure the reading goes back undecoded rather than failing the test.
func (s *Service) decodeReadNow(ctx context.Context, deviceID pgtype.UUID, data json.RawMessage) json.RawMessage {
	var result map[string]json.RawMessage
	var reading map[string]json.RawMessage
	if json.Unmarshal(data, &result) != nil || json.Unmarshal(result["reading"], &reading) != nil || len(reading["registerAddressMap"]) == 0 {
		return data
	}
	var numeric, labels json.RawMessage
	if err := s.pool.QueryRow(ctx, `
SELECT telemetry.mapped_data_items(d.organization_id, d.plant_id, d.id, d.device_model_id, $2::jsonb),
       telemetry.display_data_items(d.organization_id, d.device_model_id, $2::jsonb)
FROM plant.device d WHERE d.id=$1`, deviceID, []byte(reading["registerAddressMap"])).Scan(&numeric, &labels); err != nil {
		log.Printf("decode read-now for device %s: %v", uuidString(deviceID), err)
		return data
	}
	reading["dataItemMap"], reading["displayItemMap"] = numeric, labels
	result["reading"] = mustMarshal(reading)
	return mustMarshal(result)
}

// middlewareCallError maps gatewayhub.Call's errors onto core's.
func middlewareCallError(kind string, err error) error {
	var rejected *gatewayhub.RejectedError
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return fmt.Errorf("middleware %s timed out: %w", kind, ErrMiddlewareCommandNAK)
	case errors.As(err, &rejected):
		return fmt.Errorf("middleware %s failed: %s: %w", kind, rejected.Reason, ErrMiddlewareCommandNAK)
	case errors.Is(err, gatewayhub.ErrOffline):
		return ErrMiddlewareOffline
	default:
		return err
	}
}

// ImportMiddlewareConfig sends a config-export command.request to
// middlewareID over the realtime channel, waits (up to 15s) for its local
// config, and imports it via importFromSnapshot. One-time onboarding
// import, not an ongoing sync -- see the design spec.
func (s *Service) ImportMiddlewareConfig(ctx context.Context, principal auth.Principal, middlewareID string, sourceIP *netip.Addr) (ImportMiddlewareConfigResult, error) {
	mwUUID, err := parseUUID(middlewareID)
	if err != nil {
		return ImportMiddlewareConfigResult{}, ErrMiddlewareNotFound
	}
	var mwOrgID pgtype.UUID
	if err = s.pool.QueryRow(ctx, `SELECT organization_id FROM auth.middleware_client WHERE id=$1`, mwUUID).Scan(&mwOrgID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ImportMiddlewareConfigResult{}, ErrMiddlewareNotFound
		}
		return ImportMiddlewareConfigResult{}, fmt.Errorf("lookup middleware organization: %w", err)
	}
	if err = s.requireOrganizationPermission(ctx, s.queries, principal, "update", "middleware_config", mwOrgID); err != nil {
		return ImportMiddlewareConfigResult{}, err
	}

	runCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	data, err := s.hub.Call(runCtx, uuidString(mwUUID), "config-export", nil, nil)
	if err != nil {
		return ImportMiddlewareConfigResult{}, middlewareCallError("config-export", err)
	}
	var snapshot MiddlewareConfigSnapshot
	if err = json.Unmarshal(data, &snapshot); err != nil {
		return ImportMiddlewareConfigResult{}, fmt.Errorf("decode config-export response: %w", err)
	}
	return s.importFromSnapshot(ctx, principal, uuidString(mwOrgID), middlewareID, snapshot, sourceIP)
}

// buildConfigSnapshot computes what middlewareID's config.snapshot should
// currently be: Plants assigned to it (middleware_plant), the Devices in
// those Plants that have modbus_host/modbus_port set and are active, the
// Device Models those Devices reference, and the Modbus-flavored register
// metadata on those models. Loading and assembling are split so the
// assembly -- every rule about what the Middleware is sent -- is a pure
// function tested without Postgres (middleware_snapshot_assembly_test.go).
func buildConfigSnapshot(ctx context.Context, tx pgx.Tx, middlewareID pgtype.UUID) (MiddlewareConfigSnapshot, error) {
	rows, err := loadSnapshotRows(ctx, tx, middlewareID)
	if err != nil {
		return MiddlewareConfigSnapshot{}, err
	}
	return assembleConfigSnapshot(rows), nil
}

// snapshotRows is everything buildConfigSnapshot reads, as plain rows.
type snapshotRows struct {
	sendIntervalSeconds, idleHeartbeatSeconds int32
	apiPollingEnabled                         bool
	plants                                    []snapshotPlant
	devices                                   []snapshotDevice
	models                                    []snapshotModel
	registers                                 []snapshotRegister
}

type snapshotPlant struct {
	id         pgtype.UUID
	code, name string
}

type snapshotDevice struct {
	id, plantID, modelID   pgtype.UUID
	externalID, name, host string
	port, unitID           int32
}

type snapshotModel struct {
	id                                                                 pgtype.UUID
	manufacturer, model, deviceType, addressMode, byteOrder, wordOrder string
	maxBlockSize                                                       int32
}

type snapshotRegister struct {
	id, modelID                                  pgtype.UUID
	addressKey, displayName, wordOrder, dataType string
	functionCode, register                       int32
	scale, offset                                float64
}

// assembleConfigSnapshot decides what the Middleware is sent. A Device whose
// model is unknown or has no pollable register is left out, and so is a
// model no sent Device uses -- the Middleware only needs what it must poll.
// Brands follow every loaded model, deduplicated by manufacturer.
func assembleConfigSnapshot(rows snapshotRows) MiddlewareConfigSnapshot {
	snapshot := MiddlewareConfigSnapshot{
		Brands: []MiddlewareBrand{}, DeviceSets: []MiddlewareDeviceSet{}, Connections: []MiddlewareConnection{}, Plants: []MiddlewarePlant{},
		SendIntervalSeconds: rows.sendIntervalSeconds, APIPollingEnabled: rows.apiPollingEnabled, IdleHeartbeatSeconds: rows.idleHeartbeatSeconds,
	}
	plantByID := make(map[pgtype.UUID]snapshotPlant, len(rows.plants))
	for _, p := range rows.plants {
		plantByID[p.id] = p
		snapshot.Plants = append(snapshot.Plants, MiddlewarePlant{PlantCode: p.code, PlantName: p.name})
	}
	modelByID := make(map[pgtype.UUID]snapshotModel, len(rows.models))
	brandSeen := make(map[string]bool)
	for _, m := range rows.models {
		modelByID[m.id] = m
		if !brandSeen[m.manufacturer] {
			brandSeen[m.manufacturer] = true
			snapshot.Brands = append(snapshot.Brands, MiddlewareBrand{BrandID: brandWireID(m.manufacturer), BrandName: m.manufacturer})
		}
	}
	addressesByModel := make(map[pgtype.UUID][]MiddlewareAddress)
	for _, r := range rows.registers {
		addressesByModel[r.modelID] = append(addressesByModel[r.modelID], MiddlewareAddress{
			AddressID: wireID(r.id), DeviceSetID: wireID(r.modelID), FunctionCode: int(r.functionCode), Register: int(r.register),
			Description: r.displayName, CanonicalKey: r.addressKey, Factor: r.scale, Offset: r.offset,
			DataType: r.dataType, WordOrder: r.wordOrder, Enabled: true,
		})
	}
	deviceSetSeen := make(map[pgtype.UUID]bool)
	for _, d := range rows.devices {
		model, ok := modelByID[d.modelID]
		addresses := addressesByModel[d.modelID]
		if !ok || len(addresses) == 0 {
			continue
		}
		if !deviceSetSeen[d.modelID] {
			deviceSetSeen[d.modelID] = true
			snapshot.DeviceSets = append(snapshot.DeviceSets, MiddlewareDeviceSet{
				DeviceSetID: wireID(d.modelID), BrandID: brandWireID(model.manufacturer), BrandName: model.manufacturer,
				DevType: model.deviceType, DevModel: model.model, AddressMode: model.addressMode,
				ByteOrder: model.byteOrder, WordOrder: model.wordOrder, MaxBlockSize: int(model.maxBlockSize), Addresses: addresses,
			})
		}
		plant := plantByID[d.plantID]
		snapshot.Connections = append(snapshot.Connections, MiddlewareConnection{
			ConnectionID: wireID(d.id), ConnectionName: d.name, Host: d.host, Port: int(d.port), UnitID: int(d.unitID),
			DeviceSetID: wireID(d.modelID), DevDn: d.externalID, DeviceName: d.name,
			PlantCode: plant.code, PlantName: plant.name, Enabled: true,
		})
	}
	return snapshot
}

func loadSnapshotRows(ctx context.Context, tx pgx.Tx, middlewareID pgtype.UUID) (snapshotRows, error) {
	var rows snapshotRows
	if err := tx.QueryRow(ctx, `SELECT poll_interval_seconds, api_polling_enabled, idle_heartbeat_seconds FROM auth.middleware_client WHERE id=$1`, middlewareID).
		Scan(&rows.sendIntervalSeconds, &rows.apiPollingEnabled, &rows.idleHeartbeatSeconds); err != nil {
		return rows, fmt.Errorf("load middleware poll interval: %w", err)
	}
	var err error
	rows.plants, err = collect(ctx, tx, `SELECT p.id, p.code, p.name FROM middleware_gateway.middleware_plant mp JOIN plant.plant p ON p.id = mp.plant_id WHERE mp.middleware_client_id=$1`,
		func(r pgx.CollectableRow) (p snapshotPlant, err error) { return p, r.Scan(&p.id, &p.code, &p.name) }, middlewareID)
	if err != nil || len(rows.plants) == 0 {
		return rows, wrapErr("load assigned plants", err)
	}
	plantIDs := make([]pgtype.UUID, len(rows.plants))
	for i, p := range rows.plants {
		plantIDs[i] = p.id
	}
	rows.devices, err = collect(ctx, tx, `
SELECT id, plant_id, device_model_id, external_id, name, modbus_host, modbus_port, modbus_unit_id
FROM plant.device
WHERE plant_id = ANY($1) AND modbus_host IS NOT NULL AND modbus_port IS NOT NULL AND is_active`,
		func(r pgx.CollectableRow) (d snapshotDevice, err error) {
			return d, r.Scan(&d.id, &d.plantID, &d.modelID, &d.externalID, &d.name, &d.host, &d.port, &d.unitID)
		}, plantIDs)
	if err != nil || len(rows.devices) == 0 {
		return rows, wrapErr("load middleware-managed devices", err)
	}
	modelIDs := make([]pgtype.UUID, 0, len(rows.devices))
	seen := make(map[pgtype.UUID]bool)
	for _, d := range rows.devices {
		if !seen[d.modelID] {
			seen[d.modelID] = true
			modelIDs = append(modelIDs, d.modelID)
		}
	}
	rows.models, err = collect(ctx, tx, `
SELECT id, manufacturer, model, device_type, modbus_address_mode, modbus_byte_order, modbus_word_order, modbus_max_block_size
FROM plant.device_model WHERE id = ANY($1)`,
		func(r pgx.CollectableRow) (m snapshotModel, err error) {
			return m, r.Scan(&m.id, &m.manufacturer, &m.model, &m.deviceType, &m.addressMode, &m.byteOrder, &m.wordOrder, &m.maxBlockSize)
		}, modelIDs)
	if err != nil {
		return rows, wrapErr("load device models", err)
	}
	rows.registers, err = collect(ctx, tx, `
SELECT address.id, model.id, address.address_key, address.display_name,
       address.modbus_function_code, address.modbus_register, COALESCE(address.modbus_word_order, ''),
       address.modbus_data_type, address.scale, address.value_offset
FROM plant.device_model model
JOIN plant.register_profile_address address
  ON address.organization_id=model.organization_id AND address.profile_id=model.register_profile_id
WHERE model.id = ANY($1) AND address.modbus_function_code IS NOT NULL`,
		func(r pgx.CollectableRow) (g snapshotRegister, err error) {
			return g, r.Scan(&g.id, &g.modelID, &g.addressKey, &g.displayName, &g.functionCode, &g.register, &g.wordOrder, &g.dataType, &g.scale, &g.offset)
		}, modelIDs)
	return rows, wrapErr("load model registers", err)
}

func collect[T any](ctx context.Context, tx pgx.Tx, sql string, scan pgx.RowToFunc[T], args ...any) ([]T, error) {
	rows, err := tx.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scan)
}

func wrapErr(what string, err error) error {
	if err == nil {
		return nil
	}
	return fmt.Errorf("%s: %w", what, err)
}

// PushMiddlewareConfig is the explicit, admin-triggered "Push Config"
// action. Config is never pushed automatically (not on gateway hello, not
// on Device/Plant/DeviceModel writes) -- only this manual entry point
// rebuilds middlewareID's config from current Device/DeviceModel/Plant data
// and sends it, so a Middleware's own local config is never silently
// overwritten before an admin has had a chance to pull it via
// ImportMiddlewareConfig.
// PushConfigResult summarizes what a Push Config actually computed, so the
// caller can tell "sent config for 4 devices" apart from "sent config, but
// it's empty" -- the latter silently happens whenever every Device in the
// assigned Plants is missing Modbus host/port, or its Device Model has no
// Register Metadata rows with a Modbus function code set (see
// buildConfigSnapshot), and previously surfaced no signal at all.
type PushConfigResult struct {
	PlantCount     int  `json:"plantCount"`
	DeviceCount    int  `json:"deviceCount"`
	DeviceSetCount int  `json:"deviceSetCount"`
	Delivered      bool `json:"delivered"`
}

func (s *Service) PushMiddlewareConfig(ctx context.Context, principal auth.Principal, middlewareID string, sourceIP *netip.Addr) (PushConfigResult, error) {
	mwUUID, err := parseUUID(middlewareID)
	if err != nil {
		return PushConfigResult{}, ErrMiddlewareNotFound
	}
	var mwOrgID pgtype.UUID
	if err = s.pool.QueryRow(ctx, `SELECT organization_id FROM auth.middleware_client WHERE id=$1`, mwUUID).Scan(&mwOrgID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return PushConfigResult{}, ErrMiddlewareNotFound
		}
		return PushConfigResult{}, fmt.Errorf("lookup middleware organization: %w", err)
	}
	if err = s.requireOrganizationPermission(ctx, s.queries, principal, "update", "middleware_config", mwOrgID); err != nil {
		return PushConfigResult{}, err
	}
	result, err := s.doRecomputeAndPushMiddleware(ctx, mwUUID)
	if err != nil {
		return PushConfigResult{}, err
	}
	correlationID, err := newUUID()
	if err != nil {
		return PushConfigResult{}, err
	}
	if err = s.queries.CreateAuditEventFull(ctx, dbgen.CreateAuditEventFullParams{
		OrganizationID: mwOrgID, ActorUserID: principal.UserID, Action: "middleware_config.pushed",
		TargetType: "middleware_client", TargetID: mwUUID, SourceIp: sourceIP, CorrelationID: correlationID,
	}); err != nil {
		return PushConfigResult{}, fmt.Errorf("audit middleware config push: %w", err)
	}
	return result, nil
}

func (s *Service) doRecomputeAndPushMiddleware(ctx context.Context, middlewareID pgtype.UUID) (PushConfigResult, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return PushConfigResult{}, fmt.Errorf("begin recompute middleware config: %w", err)
	}
	defer tx.Rollback(ctx)
	var organizationID pgtype.UUID
	if err = tx.QueryRow(ctx, `SELECT organization_id FROM auth.middleware_client WHERE id=$1 FOR UPDATE`, middlewareID).
		Scan(&organizationID); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return PushConfigResult{}, nil
		}
		return PushConfigResult{}, fmt.Errorf("lock middleware: %w", err)
	}
	snapshot, err := buildConfigSnapshot(ctx, tx, middlewareID)
	if err != nil {
		return PushConfigResult{}, fmt.Errorf("build config snapshot: %w", err)
	}
	result := PushConfigResult{PlantCount: len(snapshot.Plants), DeviceCount: len(snapshot.Connections), DeviceSetCount: len(snapshot.DeviceSets)}
	body := mustMarshal(snapshot)
	// An explicit Push Config is also a repair/reapply operation. Always
	// create a new version so stale middleware snapshots and connection IDs
	// are rewritten with the current configuration.
	var version int64
	if err = tx.QueryRow(ctx, `UPDATE auth.middleware_client SET config_version = config_version + 1, config_snapshot=$2, updated_at=now() WHERE id=$1 RETURNING config_version`,
		middlewareID, body).Scan(&version); err != nil {
		return PushConfigResult{}, fmt.Errorf("save computed config: %w", err)
	}
	snapshot.Version = version
	historyID, err := newUUID()
	if err != nil {
		return PushConfigResult{}, err
	}
	if _, err = tx.Exec(ctx, `INSERT INTO middleware_gateway.middleware_config_history(id, organization_id, middleware_client_id, version, snapshot, push_status) VALUES ($1,$2,$3,$4,$5,'PENDING')`,
		historyID, organizationID, middlewareID, version, mustMarshal(snapshot)); err != nil {
		return PushConfigResult{}, fmt.Errorf("record config history: %w", err)
	}
	if err = tx.Commit(ctx); err != nil {
		return PushConfigResult{}, fmt.Errorf("commit computed config: %w", err)
	}
	if s.hub.PushConfig(uuidString(middlewareID), pushEnvelope("config.snapshot", snapshot)) {
		result.Delivered = true
		_, _ = s.pool.Exec(ctx, `UPDATE middleware_gateway.middleware_config_history SET push_status='SENT' WHERE middleware_client_id=$1 AND version=$2`, middlewareID, version)
	}
	return result, nil
}

// wireID derives a stable int64 wire ID from a Postgres UUID for the
// modbus-api-middleware wire protocol, which only ever treats IDs as
// within-snapshot correlation keys (see docs/adr/0005). Deterministic, so
// the same Device/DeviceModel maps to the same wire ID across pushes --
// needed so a command.request{connectionId} sent for a live Test Connection
// click matches what the middleware currently has loaded.
func wireID(id pgtype.UUID) int64 {
	sum := sha256.Sum256(id.Bytes[:])
	return int64(binary.BigEndian.Uint64(sum[:8]) & 0x7fffffffffffffff)
}

// brandWireID derives a wire ID for a Brand from its manufacturer name
// (device_model has no separate brand table -- manufacturer string is the
// brand identity), so the same manufacturer always maps to the same ID
// across every computed snapshot.
func brandWireID(manufacturer string) int64 {
	sum := sha256.Sum256([]byte("brand:" + manufacturer))
	return int64(binary.BigEndian.Uint64(sum[:8]) & 0x7fffffffffffffff)
}

// HandleGatewayHello is called by the realtime WS handler when a gateway
// first connects. Config push on hello is intentionally disabled -- a
// Middleware's own local config (e.g. legacy data an admin hasn't imported
// yet via "Import from Middleware") must never be silently overwritten just
// because it connected. Config only ever gets pushed via the explicit
// "Push Config" admin action (see PushMiddlewareConfig).
func (s *Service) HandleGatewayHello(ctx context.Context, clientID pgtype.UUID, appliedVersion int64, softwareVersion string) (payload []byte, shouldPush bool, err error) {
	softwareVersion = strings.TrimSpace(softwareVersion)
	_, _ = s.pool.Exec(ctx, `UPDATE auth.middleware_client SET last_seen_at=now(), updated_at=now(), software_version=COALESCE(NULLIF($2,''), software_version) WHERE id=$1`, clientID, softwareVersion)
	return nil, false, nil
}

// RecordConfigAck persists a gateway's config.ack and, on APPLIED, advances
// config_applied_version so future hellos stop re-pushing this version.
func (s *Service) RecordConfigAck(ctx context.Context, clientID pgtype.UUID, ack ConfigAckInput) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin config ack: %w", err)
	}
	defer tx.Rollback(ctx)
	if _, err = tx.Exec(ctx, `UPDATE middleware_gateway.middleware_config_history SET push_status=$3, push_reason=$4, acked_at=now() WHERE middleware_client_id=$1 AND version=$2`,
		clientID, ack.Version, ack.Status, ack.Reason); err != nil {
		return fmt.Errorf("record config ack: %w", err)
	}
	if ack.Status == "APPLIED" {
		if _, err = tx.Exec(ctx, `UPDATE auth.middleware_client SET config_applied_version=$2, last_seen_at=now() WHERE id=$1 AND config_applied_version < $2`, clientID, ack.Version); err != nil {
			return fmt.Errorf("advance applied config version: %w", err)
		}
	} else {
		if _, err = tx.Exec(ctx, `UPDATE auth.middleware_client SET last_seen_at=now() WHERE id=$1`, clientID); err != nil {
			return fmt.Errorf("touch gateway presence: %w", err)
		}
	}
	return tx.Commit(ctx)
}

func mustMarshal(v any) []byte {
	b, _ := json.Marshal(v)
	return b
}

func pushEnvelope(msgType string, snapshot MiddlewareConfigSnapshot) []byte {
	envelope := struct {
		Type string `json:"type"`
		MiddlewareConfigSnapshot
	}{Type: msgType, MiddlewareConfigSnapshot: snapshot}
	b, _ := json.Marshal(envelope)
	return b
}

func (s *Service) getMiddlewareInTx(ctx context.Context, tx pgx.Tx, id pgtype.UUID) (MiddlewareGateway, error) {
	row := tx.QueryRow(ctx, `
SELECT mc.id, mc.organization_id, o.name, mc.name, mc.site_name, mc.key_prefix, mc.software_version,
	       mc.auto_onboard, mc.is_active, mc.config_version, mc.config_applied_version, mc.poll_interval_seconds, mc.command_timeout_seconds, mc.idle_heartbeat_seconds, mc.api_polling_enabled, mc.last_seen_at, mc.created_at, mc.updated_at
FROM auth.middleware_client mc
JOIN organization o ON o.id = mc.organization_id
WHERE mc.id=$1
FOR UPDATE OF mc`, id)
	gateway, err := scanMiddlewareGateway(row)
	if err != nil {
		return MiddlewareGateway{}, err
	}
	gateway.IsOnline = s.hub.IsOnline(gateway.ID)
	return gateway, nil
}

type middlewareScanner interface{ Scan(...any) error }

func scanMiddlewareGateway(row middlewareScanner) (MiddlewareGateway, error) {
	var gateway MiddlewareGateway
	var id, organizationID pgtype.UUID
	var softwareVersion pgtype.Text
	var lastSeenAt, createdAt, updatedAt pgtype.Timestamptz
	if err := row.Scan(&id, &organizationID, &gateway.OrganizationName, &gateway.Name, &gateway.SiteName, &gateway.KeyPrefix, &softwareVersion,
		&gateway.AutoOnboard, &gateway.IsActive, &gateway.ConfigVersion, &gateway.ConfigAppliedVersion, &gateway.PollIntervalSeconds, &gateway.CommandTimeoutSeconds, &gateway.IdleHeartbeatSeconds, &gateway.APIPollingEnabled, &lastSeenAt, &createdAt, &updatedAt); err != nil {
		return MiddlewareGateway{}, fmt.Errorf("scan middleware gateway: %w", err)
	}
	gateway.ID = uuidString(id)
	gateway.OrganizationID = uuidString(organizationID)
	if softwareVersion.Valid {
		gateway.SoftwareVersion = &softwareVersion.String
	}
	gateway.LastSeenAt = timePointer(lastSeenAt)
	gateway.CreatedAt = createdAt.Time
	gateway.UpdatedAt = updatedAt.Time
	return gateway, nil
}

func mapMiddlewareWriteError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		switch pgErr.Code {
		case "23505":
			return ErrMiddlewareConflict
		case "23503", "23514", "22023":
			return ErrMiddlewareInvalid
		}
	}
	return fmt.Errorf("write middleware: %w", err)
}
