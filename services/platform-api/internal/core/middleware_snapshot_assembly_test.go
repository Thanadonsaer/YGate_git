package core

import (
	"testing"

	"github.com/jackc/pgx/v5/pgtype"
)

func TestAssembleConfigSnapshotSendsOnlyWhatTheMiddlewareMustPoll(t *testing.T) {
	id := func(b byte) pgtype.UUID { return pgtype.UUID{Bytes: [16]byte{b}, Valid: true} }
	plant, polled, unpolled := id(1), id(2), id(3)
	rows := snapshotRows{
		sendIntervalSeconds: 30, apiPollingEnabled: true, idleHeartbeatSeconds: 600,
		plants: []snapshotPlant{{id: plant, code: "VT1", name: "Plant VT1"}},
		models: []snapshotModel{
			{id: polled, manufacturer: "Huawei", model: "SUN2000", deviceType: "Inverter", addressMode: "ZERO_BASED", byteOrder: "BIG_ENDIAN", wordOrder: "HIGH_LOW", maxBlockSize: 30},
			{id: unpolled, manufacturer: "Huawei", model: "Meter", deviceType: "Meter", addressMode: "ZERO_BASED", byteOrder: "BIG_ENDIAN", wordOrder: "HIGH_LOW", maxBlockSize: 30},
		},
		devices: []snapshotDevice{
			{id: id(10), plantID: plant, modelID: polled, externalID: "INV-01", name: "Inverter 01", host: "10.0.0.1", port: 502, unitID: 1},
			{id: id(11), plantID: plant, modelID: polled, externalID: "INV-02", name: "Inverter 02", host: "10.0.0.2", port: 502, unitID: 2},
			{id: id(12), plantID: plant, modelID: unpolled, externalID: "MTR-01", name: "Meter 01", host: "10.0.0.3", port: 502, unitID: 3},
		},
		registers: []snapshotRegister{{id: id(20), modelID: polled, addressKey: "reg32080", displayName: "Active power", functionCode: 3, register: 32080, dataType: "I32", scale: 0.001}},
	}
	snapshot := assembleConfigSnapshot(rows)

	if len(snapshot.Plants) != 1 || len(snapshot.Brands) != 1 {
		t.Fatalf("plants=%+v brands=%+v, want 1 plant and Huawei once", snapshot.Plants, snapshot.Brands)
	}
	if len(snapshot.DeviceSets) != 1 || len(snapshot.DeviceSets[0].Addresses) != 1 {
		t.Fatalf("device sets=%+v, want only the model with a pollable register, once", snapshot.DeviceSets)
	}
	if len(snapshot.Connections) != 2 {
		t.Fatalf("connections=%+v, want the 2 inverters and not the meter (its model has nothing to poll)", snapshot.Connections)
	}
	set, conn := snapshot.DeviceSets[0], snapshot.Connections[0]
	if conn.DeviceSetID != set.DeviceSetID || set.Addresses[0].DeviceSetID != set.DeviceSetID || set.BrandID != snapshot.Brands[0].BrandID {
		t.Fatalf("wire ids do not cross-reference: set=%+v conn=%+v", set, conn)
	}
	if conn.PlantCode != "VT1" || conn.UnitID != 1 || !conn.Enabled {
		t.Fatalf("connection=%+v", conn)
	}
	if snapshot.SendIntervalSeconds != 30 || !snapshot.APIPollingEnabled || snapshot.IdleHeartbeatSeconds != 600 {
		t.Fatalf("settings not carried: %+v", snapshot)
	}
	if again := assembleConfigSnapshot(rows); again.Connections[1].ConnectionID != snapshot.Connections[1].ConnectionID {
		t.Fatal("wire ids must be stable across pushes so a Test Connection command finds the loaded connection")
	}
}
