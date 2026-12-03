package core

import (
	"fmt"
	"strings"
	"testing"
)

func TestDefaultScadaTemplate(t *testing.T) {
	inv := "00000000-0000-4000-8000-000000000001"
	meter := "00000000-0000-4000-8000-000000000002"
	rated := 50.0
	devices := []scadaTemplateDevice{
		{ID: inv, Name: strings.Repeat("อินเวอร์เตอร์", 10), Power: &ScadaTelemetryBinding{DeviceID: inv, PointKey: "32080", Unit: "kW", Decimals: 1}, PowerMax: &rated, DailyYield: &ScadaTelemetryBinding{DeviceID: inv, PointKey: "32114", Unit: "kWh", Decimals: 1}},
		{ID: meter, Name: "Main meter"},
	}
	flow := defaultEnergyFlowConfig()
	flow.PV = []EnergyFlowBinding{{DeviceID: inv, PointKey: "32080"}, {DeviceID: "00000000-0000-4000-8000-000000000099", PointKey: "gone"}}
	flow.Grid = &EnergyFlowBinding{DeviceID: meter, PointKey: "activePower"}

	design := defaultScadaTemplate("Site A", "Not/AZone", flow, devices)
	if err := ValidateScadaDesign(design); err != nil {
		t.Fatalf("template rejected by validator: %v", err)
	}
	count := map[string]int{}
	for _, node := range design.Nodes {
		count[node.Type]++
		if strings.Contains(node.Data.Label, "�") {
			t.Fatalf("label split a UTF-8 rune: %q", node.Data.Label)
		}
		if node.Type == "clock" && node.Data.Timezone != "Asia/Bangkok" {
			t.Fatalf("bad timezone not replaced: %q", node.Data.Timezone)
		}
		if node.Data.Binding != nil && node.Data.Binding.DeviceID == "00000000-0000-4000-8000-000000000099" {
			t.Fatal("binding to a device outside the plant kept")
		}
	}
	// title, health, clock; KPIs: AC power, today's yield, grid; one card for the inverter
	want := map[string]int{"label": 1, "health": 1, "clock": 1, "kpi": 3, "section": 1, "inverter-card": 1}
	for kind, n := range want {
		if count[kind] != n {
			t.Fatalf("%s nodes = %d, want %d (all: %v)", kind, count[kind], n, count)
		}
	}
	if len(design.Nodes) != 8 || len(design.Edges) != 0 {
		t.Fatalf("nodes = %d edges = %d, want 8 and 0 (all: %v)", len(design.Nodes), len(design.Edges), count)
	}
	for _, node := range design.Nodes {
		if node.Type == "inverter-card" && (node.Data.MaxValue == nil || *node.Data.MaxValue != rated || len(node.Data.Items) != 1) {
			t.Fatalf("inverter card lost rated power or daily yield: %+v", node.Data)
		}
	}

	// No AC_POWER role mapped: fall back to each device's parameter list.
	plain := defaultScadaTemplate("Site B", "Asia/Bangkok", defaultEnergyFlowConfig(), []scadaTemplateDevice{{ID: meter, Name: "Main meter"}})
	if err := ValidateScadaDesign(plain); err != nil || plain.Nodes[len(plain.Nodes)-1].Type != "device-summary" {
		t.Fatalf("plant without roles: err=%v nodes=%+v", err, plain.Nodes)
	}

	if err := ValidateScadaDesign(defaultScadaTemplate("", "Asia/Bangkok", defaultEnergyFlowConfig(), nil)); err != nil {
		t.Fatalf("empty plant template rejected: %v", err)
	}
}

// A large plant must still get its template, not the blank fallback: every
// section stays inside the validator's 2000px node-size limit.
func TestDefaultScadaTemplateLargePlant(t *testing.T) {
	var devices []scadaTemplateDevice
	flow := defaultEnergyFlowConfig()
	for i := range 100 {
		id := fmt.Sprintf("00000000-0000-4000-8000-%012d", i+1)
		device := scadaTemplateDevice{ID: id, Name: fmt.Sprintf("Device %d", i+1)}
		if i < 70 {
			rated := 110.0
			device.Power = &ScadaTelemetryBinding{DeviceID: id, PointKey: "32080", Unit: "kW", Decimals: 1}
			device.PowerMax = &rated
			device.DailyYield = &ScadaTelemetryBinding{DeviceID: id, PointKey: "32114", Unit: "kWh", Decimals: 1}
			flow.PV = append(flow.PV, EnergyFlowBinding{DeviceID: id, PointKey: "32080"})
		}
		devices = append(devices, device)
	}
	flow.Load = flow.PV[:30]
	flow.Grid = &EnergyFlowBinding{DeviceID: devices[90].ID, PointKey: "activePower"}
	design := defaultScadaTemplate("Big site", "Asia/Bangkok", flow, devices)
	if err := ValidateScadaDesign(design); err != nil {
		t.Fatalf("large plant template rejected: %v", err)
	}
	// Cards are a fixed grid: no two nodes may overlap.
	for i, a := range design.Nodes {
		for _, b := range design.Nodes[i+1:] {
			if a.Type == "section" || b.Type == "section" || a.Width == 0 || b.Width == 0 {
				continue
			}
			if a.Position.X < b.Position.X+b.Width && b.Position.X < a.Position.X+a.Width && a.Position.Y < b.Position.Y+b.Height && b.Position.Y < a.Position.Y+a.Height {
				t.Fatalf("%s overlaps %s", a.ID, b.ID)
			}
		}
	}
}
