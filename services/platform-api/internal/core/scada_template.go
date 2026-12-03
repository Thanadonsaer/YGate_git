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

// ScadaTemplateDefault seeds a new screen from the plant's own data: the
// energy-flow topology from the Site Dashboard, one card per device with an
// AC_POWER register role, and a parameter list for every other device.
const ScadaTemplateDefault = "default"

// Node budget: 3 nodes per inverter card, 1 per other device, the rest is
// header + energy flow. Stays well under maxScadaNodes.
const (
	scadaTemplateMaxInverters = 60
	scadaTemplateMaxOthers    = 24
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

// defaultScadaTemplate lays the screen out top to bottom: title and clock,
// energy flow, inverter cards, other devices. Pure, so it is unit tested.
func defaultScadaTemplate(plantName, timezone string, flow EnergyFlowConfig, devices []scadaTemplateDevice) ScadaDesign {
	design := DefaultScadaDesign()
	design.Viewport.Zoom = .8
	add := func(kind string, x, y, width, height float64, data ScadaNodeData) string {
		id := fmt.Sprintf("tpl-%s-%d", kind, len(design.Nodes)+1)
		node := ScadaNode{ID: id, Type: kind, Position: ScadaPosition{X: x, Y: y}, Width: width, Height: height, Data: data}
		if kind == "section" {
			node.ZIndex = -1
		}
		design.Nodes = append(design.Nodes, node)
		return id
	}
	link := func(source, target string) {
		design.Edges = append(design.Edges, ScadaEdge{ID: fmt.Sprintf("tpl-edge-%d", len(design.Edges)+1), Source: source, Target: target, Type: "smoothstep"})
	}
	byID := map[string]scadaTemplateDevice{}
	for _, device := range devices {
		byID[device.ID] = device
	}

	titleSize := 26.0
	add("label", 40, 10, 0, 0, ScadaNodeData{Label: scadaLabel(plantName, "SCADA"), FontSize: &titleSize, FontWeight: "bold"})
	if _, err := time.LoadLocation(timezone); err != nil || timezone == "" {
		timezone = "Asia/Bangkok"
	}
	add("clock", 1080, 10, 0, 0, ScadaNodeData{Label: "Plant time", Timezone: timezone})
	y := 90.0

	// Energy flow: one column per installed part, values under the symbol.
	// Only bindings to active plant devices are kept, so a stale flow config
	// cannot make the new screen fail binding validation on save.
	items := func(bindings []EnergyFlowBinding, fallback string) []ScadaDataItem {
		var out []ScadaDataItem
		for _, binding := range bindings {
			device, ok := byID[binding.DeviceID]
			if !ok || binding.PointKey == "" || len(out) == 20 {
				continue
			}
			out = append(out, ScadaDataItem{Label: scadaLabel(device.Name, fallback), Binding: ScadaTelemetryBinding{DeviceID: binding.DeviceID, PointKey: binding.PointKey, Decimals: 1}})
		}
		return out
	}
	single := func(binding *EnergyFlowBinding, label string) []ScadaDataItem {
		if binding == nil {
			return nil
		}
		out := items([]EnergyFlowBinding{*binding}, label)
		for i := range out {
			out[i].Label = label
		}
		return out
	}
	type flowColumn struct {
		label, kind string
		items       []ScadaDataItem
	}
	ess := append(append(single(flow.ESSPower, "ESS power"), single(flow.ESSSoc, "State of charge")...), single(flow.ESSStored, "Stored energy")...)
	var columns []flowColumn
	for _, column := range []flowColumn{
		{"Solar PV", "solar-panel", items(flow.PV, "PV")},
		{"Battery (ESS)", "inverter", ess},
		{"Load", "meter", items(flow.Load, "Load")},
		{"Grid", "grid", single(flow.Grid, "Grid power")},
	} {
		if len(column.items) > 0 {
			columns = append(columns, column)
		}
	}
	if len(columns) > 0 {
		tallest := 0
		for _, column := range columns {
			tallest = max(tallest, len(column.items))
		}
		valuesHeight := 110.0
		if tallest > 1 {
			valuesHeight = 70 + 32*float64(tallest)
		}
		add("section", 20, y, 1260, 140+valuesHeight, ScadaNodeData{Label: "Energy flow"})
		symbols := make([]string, len(columns))
		for i, column := range columns {
			x := 60 + float64(i)*300
			symbols[i] = add("equipment", x, y+40, 0, 0, ScadaNodeData{Label: column.label, EquipmentKind: column.kind})
			if len(column.items) == 1 {
				binding := column.items[0].Binding
				data := ScadaNodeData{Label: column.items[0].Label, Binding: &binding, DisplayType: "text"}
				if column.items[0].Label == "State of charge" {
					minimum, maximum := 0.0, 100.0
					data.DisplayType, data.MinValue, data.MaxValue = "progress", &minimum, &maximum
				}
				add("metric", x, y+140, 0, 0, data)
			} else {
				add("table", x, y+140, 260, valuesHeight-20, ScadaNodeData{Label: column.label, Items: column.items})
			}
		}
		// Everything feeds the load bus; without a load meter, the grid.
		hub := -1
		for i, column := range columns {
			if column.kind == "meter" || hub == -1 && column.kind == "grid" {
				hub = i
			}
		}
		for i := range columns {
			if hub != -1 && i != hub {
				link(symbols[i], symbols[hub])
			}
		}
		y += 140 + valuesHeight + 30
	}

	var inverters, others []scadaTemplateDevice
	for _, device := range devices {
		if device.Power != nil && len(inverters) < scadaTemplateMaxInverters {
			inverters = append(inverters, device)
		} else if device.Power == nil && len(others) < scadaTemplateMaxOthers {
			others = append(others, device)
		}
	}

	// Inverter cards: symbol, AC power (gauge when rated power is known),
	// today's yield. Three cards per row, at most 8 rows per section: the
	// validator caps a node at 2000px, and one section too tall for it used
	// to send the whole template to the blank fallback on large plants.
	const cardWidth, cardHeight, perRow, blockRows = 420.0, 230.0, 3, 8
	for start := 0; start < len(inverters); start += perRow * blockRows {
		block := inverters[start:min(start+perRow*blockRows, len(inverters))]
		rows := (len(block) + perRow - 1) / perRow
		label := "Inverters"
		if len(inverters) > perRow*blockRows {
			label = fmt.Sprintf("Inverters %d-%d", start+1, start+len(block))
		}
		add("section", 20, y, 1260, 50+float64(rows)*cardHeight, ScadaNodeData{Label: label})
		for i, device := range block {
			x, top := 40+float64(i%perRow)*cardWidth, y+50+float64(i/perRow)*cardHeight
			symbol := add("equipment", x, top+20, 0, 0, ScadaNodeData{Label: scadaLabel(device.Name, "Inverter"), EquipmentKind: "inverter"})
			power := ScadaNodeData{Label: "AC power", Binding: device.Power, DisplayType: "text"}
			if device.PowerMax != nil && *device.PowerMax <= 1e15 {
				minimum := 0.0
				power.DisplayType, power.MinValue, power.MaxValue = "gauge", &minimum, device.PowerMax
			}
			powerID := add("metric", x+170, top, 0, 0, power)
			link(symbol, powerID)
			if device.DailyYield != nil {
				add("metric", x+170, top+100, 0, 0, ScadaNodeData{Label: "Daily yield", Binding: device.DailyYield, DisplayType: "text"})
			}
		}
		y += 50 + float64(rows)*cardHeight + 30
	}

	// Meters, weather stations, anything else: the full parameter list.
	if len(others) > 0 {
		const cellWidth, cellHeight, perRow = 310.0, 260.0, 4
		rows := (len(others) + perRow - 1) / perRow
		add("section", 20, y, 1260, 50+float64(rows)*cellHeight, ScadaNodeData{Label: "Other devices"})
		for i, device := range others {
			add("device-summary", 40+float64(i%perRow)*cellWidth, y+50+float64(i/perRow)*cellHeight, 290, 240, ScadaNodeData{Label: scadaLabel(device.Name, "Device"), DeviceID: device.ID})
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
