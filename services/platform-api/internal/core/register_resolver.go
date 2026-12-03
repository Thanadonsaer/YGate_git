package core

import (
	"math"
	"sort"
	"strconv"
	"strings"
)

type RegisterValueMapping struct {
	ID           string `json:"id,omitempty"` // register_value_mapping.id; set when read from the catalog
	MatchValue   *int64 `json:"matchValue,omitempty"`
	BitIndex     *int32 `json:"bitIndex,omitempty"`
	DisplayValue string `json:"displayValue"`
	AlarmState   string `json:"alarmState,omitempty"`
	Severity     string `json:"severity,omitempty"`
}

type RegisterDefinition struct {
	AddressKey string  `json:"addressKey"`
	Scale      float64 `json:"scale"`
	Offset     float64 `json:"offset"`
	Decimals   int32   `json:"decimals"`
	// MappingMode is EXACT (default) or BITMASK; BitInterpretation applies to
	// BITMASK only: INDEPENDENT_FLAGS (default) or ONE_HOT.
	MappingMode       string                 `json:"mappingMode,omitempty"`
	BitInterpretation string                 `json:"bitInterpretation,omitempty"`
	Mappings          []RegisterValueMapping `json:"mappings,omitempty"`
}

type ResolvedValueMatch struct {
	Mapping      RegisterValueMapping `json:"mapping"`
	NumericValue float64              `json:"numericValue"`
}

type ResolvedRegister struct {
	AddressKey   string               `json:"addressKey"`
	NumericValue float64              `json:"numericValue"`
	DisplayValue string               `json:"displayValue"`
	Matches      []ResolvedValueMatch `json:"matches,omitempty"`
}

// ResolveRegister is the one rule for turning a raw register value into its
// numeric value and label. Register alarms call it directly; the read
// models use the SQL twin telemetry.display_data_items (migration 000056),
// which register_resolver_integration_test.go pins to this function.
//
// Mappings match the raw value rounded to an integer, like the SQL round().
// EXACT takes the first mapping whose matchValue equals it. BITMASK takes
// every set bit that has a mapping, lowest bit first -- only the lowest for
// ONE_HOT, which is a single status rather than independent flags.
func ResolveRegister(definition RegisterDefinition, raw float64) ResolvedRegister {
	numeric := raw*definition.Scale + definition.Offset
	result := ResolvedRegister{AddressKey: definition.AddressKey, NumericValue: numeric, DisplayValue: formatRegisterNumber(numeric, definition.Decimals)}
	if len(definition.Mappings) == 0 || math.IsNaN(raw) || math.IsInf(raw, 0) {
		return result
	}
	rounded := math.Round(raw)
	if strings.EqualFold(definition.MappingMode, "BITMASK") {
		if raw >= 0 {
			bits := uint64(rounded)
			for _, mapping := range definition.Mappings {
				if mapping.BitIndex != nil && *mapping.BitIndex >= 0 && *mapping.BitIndex < 64 && bits&(uint64(1)<<uint(*mapping.BitIndex)) != 0 {
					result.Matches = append(result.Matches, ResolvedValueMatch{Mapping: mapping, NumericValue: numeric})
				}
			}
			sort.SliceStable(result.Matches, func(i, j int) bool {
				return *result.Matches[i].Mapping.BitIndex < *result.Matches[j].Mapping.BitIndex
			})
			if strings.EqualFold(definition.BitInterpretation, "ONE_HOT") && len(result.Matches) > 1 {
				result.Matches = result.Matches[:1]
			}
		}
	} else {
		for _, mapping := range definition.Mappings {
			if mapping.MatchValue != nil && *mapping.MatchValue == int64(rounded) {
				result.Matches = append(result.Matches, ResolvedValueMatch{Mapping: mapping, NumericValue: numeric})
				break
			}
		}
	}
	labels := make([]string, 0, len(result.Matches))
	for _, match := range result.Matches {
		if label := strings.TrimSpace(match.Mapping.DisplayValue); label != "" {
			labels = append(labels, label)
		}
	}
	if len(labels) > 0 {
		result.DisplayValue = strings.Join(labels, ", ")
	}
	return result
}

func formatRegisterNumber(value float64, decimals int32) string {
	if decimals < 0 {
		decimals = 0
	}
	if decimals > 9 {
		decimals = 9
	}
	return strconv.FormatFloat(value, 'f', int(decimals), 64)
}
