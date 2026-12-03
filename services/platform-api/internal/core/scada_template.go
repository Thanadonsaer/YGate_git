package core

import (
	"context"
	"fmt"
	"log"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
)

// ScadaTemplateDefault seeds a new screen from the plant's own data: plant
// KPIs (inverter totals, grid and load from the Site Dashboard energy flow)
// and one card per device with an AC_POWER register role.
const ScadaTemplateDefault = "default"

// One node per inverter (12 rows of 6 keeps the section under the 2000px
// node limit); KPI and health nodes list at most scadaTemplateMaxItems points.
const (
	scadaTemplateMaxInverters = 72
	scadaTemplateMaxOthers    = 24
	scadaTemplateMaxItems     = maxScadaAggregateItems
)

type scadaTemplateDevice struct {
	ID         string
	Name       string
	Power      *ScadaTelemetryBinding
	PowerMax   *float64 // rated power in the AC_POWER point's own unit
	DailyYield *ScadaTelemetryBinding
}

// loadDefaultScadaDesign reads what the template needs inside the create
// transaction. A design the validator would reject falls back to a blank one,
// so odd plant data can never block creating a screen.
func loadDefaultScadaDesign(ctx context.Context, tx pgx.Tx, organizationID, plantID pgtype.UUID) (ScadaDesign, error) {
	var plantName, timezone string
	if err := tx.QueryRow(ctx, `SELECT name, timezone FROM plant.plant WHERE organization_id=$1 AND id=$2`, organizationID, plantID).Scan(&plantName, &timezone); err != nil {
		return ScadaDesign{}, fmt.Errorf("scada template plant: %w", err)
	}
	flow, err := readEnergyFlow(ctx, tx, plantID)
	if err != nil {
		return ScadaDesign{}, err
	}
	// The point key is the key the gateway reports (dataItemMap), which may be
	// the profile's address key without its "reg" prefix -- same rule as
	// telemetry.role_value.
	rows, err := tx.Query(ctx, `
SELECT d.id::text, d.name, k.role,
       CASE WHEN l.register_address_map IS NULL OR l.register_address_map ? k.address_key THEN k.address_key
            ELSE regexp_replace(k.address_key, '^reg', '') END,
       btrim(k.unit),
       telemetry.kilo_factor(k.unit),
       telemetry.role_value(l.register_address_map, k.address_key, k.scale, k.value_offset, k.unit)
FROM plant.device d
LEFT JOIN telemetry.device_role_key k
  ON k.organization_id = d.organization_id AND k.device_id = d.id AND k.role IN ('AC_POWER', 'DAILY_YIELD', 'RATED_POWER')
LEFT JOIN telemetry.raw_register_reading_latest l ON l.organization_id = d.organization_id AND l.device_id = d.id
WHERE d.organization_id = $1 AND d.plant_id = $2 AND d.is_active
ORDER BY d.name, d.id, k.role`, organizationID, plantID)
	if err != nil {
		return ScadaDesign{}, fmt.Errorf("scada template devices: %w", err)
	}
	defer rows.Close()
	var devices []scadaTemplateDevice
	ratedKW := map[string]float64{}
	powerFactor := map[string]float64{}
	for rows.Next() {
		var id, name string
		var role, key, unit *string
		var factor, value *float64
		if err := rows.Scan(&id, &name, &role, &key, &unit, &factor, &value); err != nil {
			return ScadaDesign{}, fmt.Errorf("scan scada template device: %w", err)
		}
		if len(devices) == 0 || devices[len(devices)-1].ID != id {
			devices = append(devices, scadaTemplateDevice{ID: id, Name: name})
		}
		if role == nil || key == nil {
			continue
		}
		device := &devices[len(devices)-1]
		binding := &ScadaTelemetryBinding{DeviceID: id, PointKey: *key, Decimals: 1}
		if unit != nil && len(*unit) <= 20 {
			binding.Unit = *unit
		}
		switch *role {
		case "AC_POWER":
			device.Power = binding
			if factor != nil && *factor > 0 {
				powerFactor[id] = *factor
			}
		case "DAILY_YIELD":
			device.DailyYield = binding
		case "RATED_POWER":
			if value != nil && *value > 0 {
				ratedKW[id] = *value
			}
		}
	}
	if err := rows.Err(); err != nil {
		return ScadaDesign{}, fmt.Errorf("read scada template devices: %w", err)
	}
	for i := range devices {
		if kw, ok := ratedKW[devices[i].ID]; ok && devices[i].Power != nil && powerFactor[devices[i].ID] > 0 {
			limit := kw / powerFactor[devices[i].ID]
			devices[i].PowerMax = &limit
		}
	}
	design := defaultScadaTemplate(plantName, timezone, flow, devices)
	if err := ValidateScadaDesign(design); err != nil {
		log.Printf("scada default template rejected for plant %s, starting blank: %v", uuidString(plantID), err)
		return DefaultScadaDesign(), nil
	}
	return design, nil
}

// defaultScadaTemplate lays the screen out on a 1600px-wide canvas (layout A
// of apps/web/prototypes/scada-template.prototype.html): title, plant health
// and clock; a KPI row; one card per inverter in a fixed 6-column grid, so
// more inverters only add rows and no two nodes can overlap. Plants with no
// AC_POWER role mapped get each device's parameter list instead. Pure, so it
// is unit tested.
func defaultScadaTemplate(plantName, timezone string, flow EnergyFlowConfig, devices []scadaTemplateDevice) ScadaDesign {
	const width, pad, gap = 1600.0, 40.0, 16.0
	const inner = width - 2*pad
	design := DefaultScadaDesign()
	design.Viewport.Zoom = .8
	add := func(kind string, x, y, w, h float64, data ScadaNodeData) {
		node := ScadaNode{ID: fmt.Sprintf("tpl-%s-%d", kind, len(design.Nodes)+1), Type: kind, Position: ScadaPosition{X: x, Y: y}, Width: w, Height: h, Data: data}
		if kind == "section" {
			node.ZIndex = -1
		}
		design.Nodes = append(design.Nodes, node)
	}
	byID := map[string]scadaTemplateDevice{}
	for _, device := range devices {
		byID[device.ID] = device
	}
	var inverters, others []scadaTemplateDevice
	for _, device := range devices {
		if device.Power != nil && len(inverters) < scadaTemplateMaxInverters {
			inverters = append(inverters, device)
		} else if device.Power == nil && len(others) < scadaTemplateMaxOthers {
			others = append(others, device)
		}
	}
	itemsOf := func(pick func(scadaTemplateDevice) *ScadaTelemetryBinding) []ScadaDataItem {
		var out []ScadaDataItem
		for _, device := range inverters {
			if binding := pick(device); binding != nil {
				out = append(out, ScadaDataItem{Label: scadaLabel(device.Name, "Inverter"), Binding: *binding})
			}
		}
		return out
	}
	// Energy-flow meters, kept only when they point at an active plant device.
	flowItems := func(bindings []EnergyFlowBinding, fallback string) []ScadaDataItem {
		var out []ScadaDataItem
		for _, binding := range bindings {
			if device, ok := byID[binding.DeviceID]; ok && binding.PointKey != "" && len(out) < scadaTemplateMaxItems {
				out = append(out, ScadaDataItem{Label: scadaLabel(device.Name, fallback), Binding: ScadaTelemetryBinding{DeviceID: binding.DeviceID, PointKey: binding.PointKey, Decimals: 1}})
			}
		}
		return out
	}
	power := itemsOf(func(d scadaTemplateDevice) *ScadaTelemetryBinding { return d.Power })

	titleSize := 32.0
	add("label", pad, 40, 680, 56, ScadaNodeData{Label: scadaLabel(plantName, "SCADA"), FontSize: &titleSize, FontWeight: "bold"})
	if len(power) > 0 {
		add("health", 760, 52, 420, 32, ScadaNodeData{Label: "Inverter status", Items: power})
	}
	if _, err := time.LoadLocation(timezone); err != nil || timezone == "" {
		timezone = "Asia/Bangkok"
	}
	add("clock", width-pad-220, 12, 220, 120, ScadaNodeData{Label: "Plant time", Timezone: timezone})
	y := 148.0

	type kpi struct {
		label string
		items []ScadaDataItem
	}
	var kpis []kpi
	for _, k := range []kpi{
		{"AC power now", power},
		{"Today's yield", itemsOf(func(d scadaTemplateDevice) *ScadaTelemetryBinding { return d.DailyYield })},
		{"Grid", func() []ScadaDataItem {
			if flow.Grid == nil {
				return nil
			}
			return flowItems([]EnergyFlowBinding{*flow.Grid}, "Grid")
		}()},
		{"Load", flowItems(flow.Load, "Load")},
	} {
		if len(k.items) > 0 {
			kpis = append(kpis, k)
		}
	}
	if len(kpis) > 0 {
		w := (inner - gap*float64(len(kpis)-1)) / float64(len(kpis))
		for i, k := range kpis {
			add("kpi", pad+float64(i)*(w+gap), y, w, 112, ScadaNodeData{Label: k.label, Items: k.items})
		}
		y += 112 + 24
	}

	if len(inverters) > 0 {
		const cols, cardHeight = 6, 132.0
		cardWidth := (inner - 40 - gap*(cols-1)) / cols
		rows := (len(inverters) + cols - 1) / cols
		add("section", pad, y, inner, 72+float64(rows)*cardHeight+float64(rows-1)*gap, ScadaNodeData{Label: fmt.Sprintf("Inverters · %d", len(inverters))})
		for i, device := range inverters {
			card := ScadaNodeData{Label: scadaLabel(device.Name, "Inverter"), Binding: device.Power}
			if device.PowerMax != nil && *device.PowerMax <= 1e15 {
				minimum := 0.0
				card.MinValue, card.MaxValue = &minimum, device.PowerMax
			}
			if device.DailyYield != nil {
				card.Items = []ScadaDataItem{{Label: "Today", Binding: *device.DailyYield}}
			}
			add("inverter-card", pad+20+float64(i%cols)*(cardWidth+gap), y+52+float64(i/cols)*(cardHeight+gap), cardWidth, cardHeight, card)
		}
		return design
	}

	// No AC_POWER role mapped yet: show what each device reports.
	if len(others) > 0 {
		const cellWidth, cellHeight, perRow = 370.0, 260.0, 4
		rows := (len(others) + perRow - 1) / perRow
		add("section", pad, y, inner, 50+float64(rows)*cellHeight, ScadaNodeData{Label: "Devices"})
		for i, device := range others {
			add("device-summary", pad+20+float64(i%perRow)*cellWidth, y+50+float64(i/perRow)*cellHeight, 350, 240, ScadaNodeData{Label: scadaLabel(device.Name, "Device"), DeviceID: device.ID})
		}
	}
	return design
}

// scadaLabel fits a free-text name into the validator's 100-byte label limit
// without splitting a UTF-8 character (Thai is 3 bytes per character).
func scadaLabel(value, fallback string) string {
	value = strings.TrimSpace(value)
	for len(value) > 100 {
		_, size := utf8.DecodeLastRuneInString(value)
		value = strings.TrimSpace(value[:len(value)-size])
	}
	if value == "" {
		return fallback
	}
	return value
}
