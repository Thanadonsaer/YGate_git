package core

import (
	"errors"
	"testing"
)

func TestValidateEnergyFlowConfig(t *testing.T) {
	const dev = "11111111-1111-4111-8111-111111111111"
	devices := []string{dev}
	bind := func(id, key string) EnergyFlowBinding { return EnergyFlowBinding{DeviceID: id, PointKey: key} }

	got, err := validateEnergyFlowConfig(EnergyFlowConfig{
		PV:         []EnergyFlowBinding{bind(" "+dev+" ", " 40001 ")},
		ESSPower:   &EnergyFlowBinding{DeviceID: dev, PointKey: "40100"},
		ESSSoc:     &EnergyFlowBinding{DeviceID: dev, PointKey: "40102"},
		DeadbandKW: 0.5,
	}, devices)
	if err != nil {
		t.Fatalf("valid config rejected: %v", err)
	}
	if got.PV[0].DeviceID != dev || got.PV[0].PointKey != "40001" || got.Load == nil {
		t.Fatalf("config not cleaned: %+v", got)
	}

	for name, input := range map[string]EnergyFlowConfig{
		"foreign device":      {PV: []EnergyFlowBinding{bind("22222222-2222-4222-8222-222222222222", "1")}},
		"blank point":         {Grid: &EnergyFlowBinding{DeviceID: dev}},
		"soc without battery": {ESSSoc: &EnergyFlowBinding{DeviceID: dev, PointKey: "1"}},
		"negative deadband":   {DeadbandKW: -1},
	} {
		if _, err := validateEnergyFlowConfig(input, devices); !errors.Is(err, ErrInvalid) {
			t.Errorf("%s: want ErrInvalid, got %v", name, err)
		}
	}
}
