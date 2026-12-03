package core

import (
	"context"
	"os"
	"testing"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/gatewayhub"
	"ygate/platform-api/internal/testdb"
)

// Model register metadata has one home (the model's register profile) and
// the register CSV import is one transaction. Both used to be false: the
// page wrote two tables in two transactions, and the import committed row by
// row, so a failure mid-file left half a catalog behind.
func TestRegisterCatalogWritesAndCSVImportAgainstPostgreSQL(t *testing.T) {
	databaseURL := os.Getenv("PLATFORM_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("PLATFORM_TEST_DATABASE_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool := testdb.Disposable(t, ctx, databaseURL)

	orgID := mustUUID(t, "57000000-0000-4000-8000-000000000001")
	adminID := mustUUID(t, "57000000-0000-4000-8000-000000000002")
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO organization(id,code,name) VALUES($1,'REG-CATALOG','Register Catalog')`, orgID)
	exec(`INSERT INTO auth.app_user(id,organization_id,email,display_name,password_hash) VALUES($1,$2,'catalog@test.invalid','Catalog','unused')`, adminID, orgID)
	exec(`INSERT INTO auth.user_role(id,organization_id,user_id,role_id) VALUES(md5('catalog-admin')::uuid,NULL,$1,'00000000-0000-4000-8000-000000000201')`, adminID)
	service := New(pool, gatewayhub.New())
	admin := auth.Principal{UserID: adminID, OrganizationID: orgID}

	csv := "manufacturer,deviceType,model,addressKey,displayName,scale\n" +
		"Acme,INVERTER,X1,reg40001,Active power,0.1\n" +
		"Acme,INVERTER,X1,,missing key,1\n" + // skipped and reported, not fatal
		"Acme,INVERTER,X1,reg40002,Energy,10\n"
	result, err := service.ImportRegisterMetadataCSV(ctx, admin, "", []byte(csv), nil)
	if err != nil || result.RowsUpserted != 2 || result.RowsSkipped != 1 || result.DeviceModelsCreated != 1 {
		t.Fatalf("import result=%+v err=%v, want 2 upserted, 1 skipped, 1 model created", result, err)
	}
	models, err := service.DeviceModels(ctx, admin)
	if err != nil || len(models) != 1 {
		t.Fatalf("models=%+v err=%v", models, err)
	}
	items, err := service.DeviceModelRegisterMetadata(ctx, admin, models[0].ID)
	if err != nil || len(items) != 2 || items[0].Scale != 0.1 {
		t.Fatalf("model register metadata=%+v err=%v, want 2 rows from the profile, reg40001 scale 0.1", items, err)
	}

	// The page's write and delete land on the same profile the decoders read.
	if _, err = service.SetDeviceModelRegisterMetadata(ctx, admin, models[0].ID, UpdateDeviceModelRegisterMetadataInput{
		UpdateDeviceRegisterMetadataInput: UpdateDeviceRegisterMetadataInput{AddressKey: "reg40001", DisplayName: "Active power", Scale: 0.01, IsEnabled: true},
	}, nil); err != nil {
		t.Fatal(err)
	}
	var scale float64
	if err = pool.QueryRow(ctx, `SELECT a.scale FROM plant.register_profile_address a JOIN plant.device_model m ON a.profile_id=m.register_profile_id WHERE m.id=$1 AND a.address_key='reg40001'`, parseUUIDMust(models[0].ID)).Scan(&scale); err != nil || scale != 0.01 {
		t.Fatalf("profile scale=%v err=%v, want 0.01", scale, err)
	}
	if err = service.DeleteDeviceModelRegisterMetadata(ctx, admin, models[0].ID, "reg40002", nil); err != nil {
		t.Fatal(err)
	}
	var legacyRows, audits int
	if err = pool.QueryRow(ctx, `SELECT (SELECT count(*) FROM plant.device_model_register_metadata), (SELECT count(*) FROM audit_log WHERE action LIKE 'device_model%')`).Scan(&legacyRows, &audits); err != nil {
		t.Fatal(err)
	}
	// 1 model created + 2 imported rows + 1 update + 1 delete; nothing in the legacy table.
	if legacyRows != 0 || audits != 5 {
		t.Fatalf("legacy rows=%d audit events=%d, want 0 and 5", legacyRows, audits)
	}
}
