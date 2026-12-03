//go:build !mips && !mipsle

package store

import (
	"path/filepath"
	"testing"

	"chpp/modbus-api-middleware/internal/domain"
)

// contractStore is what both Store adapters promise their callers. The
// RUT906/MIPS build uses the file adapter, every other build uses SQLite;
// each test here runs against both, so the MIPS build can no longer drift
// silently (it already had: unitId 0 after a push, uncapped gateway
// settings, and rejected pushes acked as APPLIED).
type contractStore interface {
	SaveGatewayConfig(domain.GatewayConfig) (domain.GatewayConfig, error)
	GatewayConfig() (domain.GatewayConfig, error)
	ApplyConfigSnapshot(version int64, snapshot domain.ConfigSnapshot) error
	CurrentConfigVersion() (int64, error)
	Connection(id int64) (domain.ConnectionConfig, error)
	Enqueue(key, hash string, reading domain.Reading) (bool, error)
	Ready(limit int) ([]OutboxEvent, error)
	Delivered(ids []int64) error
	Close() error
}

func eachAdapter(t *testing.T, run func(t *testing.T, st contractStore)) {
	open := map[string]func(path string) (contractStore, error){
		"sqlite": func(path string) (contractStore, error) { return OpenNormalized(path) },
		"file":   func(path string) (contractStore, error) { return openFileStore(path) },
	}
	for name, openStore := range open {
		t.Run(name, func(t *testing.T) {
			st, err := openStore(filepath.Join(t.TempDir(), "contract.store"))
			if err != nil {
				t.Fatal(err)
			}
			defer st.Close()
			run(t, st)
		})
	}
}

func TestContractSaveGatewayConfigCapsAndTrims(t *testing.T) {
	eachAdapter(t, func(t *testing.T, st contractStore) {
		got, err := st.SaveGatewayConfig(domain.GatewayConfig{Endpoint: " https://platform.example ", SendIntervalSeconds: 99999, SendTimeoutSeconds: 999, IdleHeartbeatSeconds: 999999})
		if err != nil {
			t.Fatal(err)
		}
		if got.Endpoint != "https://platform.example" || got.SendIntervalSeconds != 3600 || got.SendTimeoutSeconds != 300 || got.IdleHeartbeatSeconds != 86400 {
			t.Fatalf("saved %+v, want trimmed endpoint and capped 3600/300/86400", got)
		}
	})
}

func TestContractConfigPushAppliesTopologyAndSettingsTogether(t *testing.T) {
	eachAdapter(t, func(t *testing.T, st contractStore) {
		if _, err := st.SaveGatewayConfig(domain.GatewayConfig{Endpoint: "https://platform.example", SendIntervalSeconds: 5}); err != nil {
			t.Fatal(err)
		}
		good := mipsValidSnapshot()
		good.SendIntervalSeconds, good.APIPollingEnabled = 30, true
		if err := st.ApplyConfigSnapshot(1, good); err != nil {
			t.Fatalf("valid push: %v", err)
		}
		if conn, err := st.Connection(100); err != nil || conn.UnitID != 45 {
			t.Fatalf("Connection(100)=%+v err=%v, want UnitID 45 promoted from SlaveID", conn, err)
		}
		if cfg, _ := st.GatewayConfig(); cfg.SendIntervalSeconds != 30 || !cfg.APIPollingEnabled || cfg.Endpoint != "https://platform.example" {
			t.Fatalf("gateway config after push = %+v, want interval 30, polling on, endpoint kept", cfg)
		}

		bad := mipsValidSnapshot()
		bad.SendIntervalSeconds = 60
		bad.Connections[0].DeviceSetID = 999
		if err := st.ApplyConfigSnapshot(2, bad); err == nil {
			t.Fatal("push with a dangling deviceSetId applied; want an error so the gateway acks FAILED")
		}
		if version, _ := st.CurrentConfigVersion(); version != 1 {
			t.Fatalf("version after rejected push = %d, want 1", version)
		}
		if cfg, _ := st.GatewayConfig(); cfg.SendIntervalSeconds != 30 {
			t.Fatalf("interval after rejected push = %d, want 30 untouched", cfg.SendIntervalSeconds)
		}
	})
}

func TestContractOutboxDedupesDrainsAndAcks(t *testing.T) {
	eachAdapter(t, func(t *testing.T, st contractStore) {
		reading := domain.Reading{GatewayID: "gw-1", DevDn: "dev-1", PlantCode: "P1", DevTypeID: 1, CollectTime: 1, RegisterAddressMap: map[string]float64{"40001": 1}}
		if created, err := st.Enqueue("key-1", "hash-1", reading); err != nil || !created {
			t.Fatalf("first Enqueue created=%v err=%v", created, err)
		}
		if created, err := st.Enqueue("key-1", "hash-1", reading); err != nil || created {
			t.Fatalf("duplicate Enqueue created=%v err=%v, want ignored", created, err)
		}
		ready, err := st.Ready(10)
		if err != nil || len(ready) != 1 {
			t.Fatalf("Ready=%d err=%v, want 1", len(ready), err)
		}
		if err = st.Delivered([]int64{ready[0].ID}); err != nil {
			t.Fatal(err)
		}
		if ready, _ = st.Ready(10); len(ready) != 0 {
			t.Fatalf("Ready after ack = %d, want 0", len(ready))
		}
	})
}
