package core

import (
	"context"
	"encoding/json"
	"os"
	"strconv"
	"testing"
	"time"

	"ygate/platform-api/internal/testdb"
)

// The read models label registers in SQL (telemetry.display_data_items) and
// decode them there too (telemetry.mapped_data_items); register alarms use
// ResolveRegister in Go. This pins the two to one rule, and pins both SQL
// functions to the profile the model is actually assigned.
func TestRegisterDecodersAgreeWithResolveRegisterAgainstPostgreSQL(t *testing.T) {
	databaseURL := os.Getenv("PLATFORM_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("PLATFORM_TEST_DATABASE_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool := testdb.Disposable(t, ctx, databaseURL)

	orgID := mustUUID(t, "56000000-0000-4000-8000-000000000001")
	modelID := mustUUID(t, "56000000-0000-4000-8000-000000000002")
	sharedProfileID := mustUUID(t, "56000000-0000-4000-8000-000000000003")
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO organization(id,code,name) VALUES($1,'REG-RESOLVE','Register Resolve')`, orgID)
	exec(`INSERT INTO plant.register_profile(id,organization_id,name) VALUES($1,$2,'Own'),($3,$2,'Shared')`, modelID, orgID, sharedProfileID)
	// The model starts on its own profile, then is reassigned to a shared one:
	// both decoders must follow register_profile_id, not assume it is the model id.
	exec(`INSERT INTO plant.device_model(id,organization_id,manufacturer,model,device_type,register_profile_id) VALUES($1,$2,'Test','M1','INVERTER',$3)`, modelID, orgID, sharedProfileID)
	exec(`INSERT INTO plant.register_profile_address(id,organization_id,profile_id,address_key,display_name,scale) VALUES(md5('stale')::uuid,$1,$2,'reg40001','stale own row',100)`, orgID, modelID)

	cases := []RegisterDefinition{
		{AddressKey: "reg40001", Scale: 0.1, MappingMode: "EXACT", Mappings: []RegisterValueMapping{
			{MatchValue: int64Ptr(2), DisplayValue: "Running"}, {MatchValue: int64Ptr(3), DisplayValue: "Fault"}}},
		{AddressKey: "reg40002", Scale: 1, MappingMode: "BITMASK", BitInterpretation: "INDEPENDENT_FLAGS", Mappings: []RegisterValueMapping{
			{BitIndex: int32Ptr(0), DisplayValue: "DC overvoltage"}, {BitIndex: int32Ptr(2), DisplayValue: "AC fault"}}},
		{AddressKey: "reg40003", Scale: 1, MappingMode: "BITMASK", BitInterpretation: "ONE_HOT", Mappings: []RegisterValueMapping{
			{BitIndex: int32Ptr(1), DisplayValue: "Standby"}, {BitIndex: int32Ptr(3), DisplayValue: "Derating"}}},
	}
	for i, definition := range cases {
		addressID := mustUUID(t, "56000000-0000-4000-8000-00000000010"+strconv.Itoa(i))
		interpretation := definition.BitInterpretation
		if interpretation == "" {
			interpretation = "INDEPENDENT_FLAGS" // column default; unused by EXACT
		}
		exec(`INSERT INTO plant.register_profile_address(id,organization_id,profile_id,address_key,display_name,scale,mapping_mode,bit_interpretation) VALUES($1,$2,$3,$4,$4,$5,$6,$7)`,
			addressID, orgID, sharedProfileID, definition.AddressKey, definition.Scale, definition.MappingMode, interpretation)
		for order, mapping := range definition.Mappings {
			exec(`INSERT INTO plant.register_value_mapping(id,organization_id,profile_address_id,match_value,bit_index,display_value,sort_order) VALUES(md5($1)::uuid,$2,$3,$4,$5,$6,$7)`,
				definition.AddressKey+strconv.Itoa(order), orgID, addressID, nullableInt64(mapping.MatchValue), nullableInt32(mapping.BitIndex), mapping.DisplayValue, order)
		}
	}

	raws := map[string][]float64{
		"reg40001": {2, 2.4, 3, 7}, // 2.4 rounds to 2, like SQL round()
		"reg40002": {5, 4, 0},      // bits 0+2, bit 2, none
		"reg40003": {10, 2, 8},     // ONE_HOT: lowest set bit only
	}
	for i, definition := range cases {
		bare := definition.AddressKey[len("reg"):] // telemetry arrives keyed by the bare register
		for _, raw := range raws[definition.AddressKey] {
			payload, _ := json.Marshal(map[string]float64{bare: raw})
			var labels, numeric map[string]any
			if err := pool.QueryRow(ctx, `SELECT telemetry.display_data_items($1,$2,$3), telemetry.mapped_data_items($1,$1,$1,$2,$3)`, orgID, modelID, payload).Scan(&labels, &numeric); err != nil {
				t.Fatal(err)
			}
			want := ResolveRegister(cases[i], raw)
			gotLabel, labelled := labels[bare].(string)
			if labelled != (len(want.Matches) > 0) || labelled && gotLabel != want.DisplayValue {
				t.Errorf("%s raw %v: SQL label %q (present=%v), ResolveRegister %q (matches=%d)", definition.AddressKey, raw, gotLabel, labelled, want.DisplayValue, len(want.Matches))
			}
			if got, _ := numeric[bare].(float64); got != want.NumericValue {
				t.Errorf("%s raw %v: SQL numeric %v, ResolveRegister %v (scale must come from the assigned profile)", definition.AddressKey, raw, got, want.NumericValue)
			}
		}
	}

	// Test Read decodes through the same functions: scaled value and label.
	plantID, deviceID := mustUUID(t, "56000000-0000-4000-8000-000000000201"), mustUUID(t, "56000000-0000-4000-8000-000000000202")
	exec(`INSERT INTO plant.plant(id,organization_id,code,name,timezone) VALUES($1,$2,'RESOLVE','Resolve','UTC')`, plantID, orgID)
	exec(`INSERT INTO plant.device(id,organization_id,plant_id,device_model_id,external_id,name) VALUES($1,$2,$3,$4,'INV-1','Inverter 1')`, deviceID, orgID, plantID, modelID)
	decoded := New(pool, nil).decodeReadNow(ctx, deviceID, json.RawMessage(`{"reading":{"registerAddressMap":{"40001":20}},"measurements":[]}`))
	var got struct {
		Reading struct {
			DataItemMap    map[string]float64 `json:"dataItemMap"`
			DisplayItemMap map[string]string  `json:"displayItemMap"`
		} `json:"reading"`
	}
	if err := json.Unmarshal(decoded, &got); err != nil || got.Reading.DataItemMap["40001"] != 2 || got.Reading.DisplayItemMap["40001"] != "" {
		t.Fatalf("read-now decoded = %s err=%v, want 40001 scaled to 2 (20 x 0.1) with no label (20 matches no mapping)", decoded, err)
	}
}

func int32Ptr(value int32) *int32 { return &value }
