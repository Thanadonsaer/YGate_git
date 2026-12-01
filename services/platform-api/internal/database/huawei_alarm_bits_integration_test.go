package database_test

import (
	"context"
	"os"
	"testing"
	"time"

	"ygate/platform-api/internal/testdb"
)

// 000060 only touches rows that exist when it runs, so seed first and re-apply
// it (it is idempotent) to see what it does to real models.
func TestHuaweiInverterAlarmBitsMigration(t *testing.T) {
	databaseURL := os.Getenv("PLATFORM_TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("PLATFORM_TEST_DATABASE_URL is not set")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	pool := testdb.Disposable(t, ctx, databaseURL)
	migration, err := os.ReadFile("migrations/000060_huawei_inverter_alarm_bits.sql")
	if err != nil {
		t.Fatal(err)
	}
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := pool.Exec(ctx, sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	const org, huawei, other = "60000000-0000-4000-8000-000000000001", "60000000-0000-4000-8000-000000000002", "60000000-0000-4000-8000-000000000003"
	exec(`INSERT INTO organization(id,code,name) VALUES($1,'HW-ALARM','Huawei Alarm')`, org)
	exec(`INSERT INTO plant.register_profile(id,organization_id,name) VALUES($1,$3,'Huawei'),($2,$3,'Other')`, huawei, other, org)
	exec(`INSERT INTO plant.device_model(id,organization_id,manufacturer,model,device_type,register_profile_id) VALUES($1,$3,'Huawei','SUN2000-100KTL-M1','INVERTER',$1),($2,$3,'Sungrow','SG110CX','INVERTER',$2)`, huawei, other, org)
	// An imported reg32008 with one bit the admin already labelled.
	exec(`INSERT INTO plant.register_profile_address(id,organization_id,profile_id,address_key,display_name,modbus_function_code,modbus_register,modbus_data_type) VALUES($1,$2,$1,'reg32008','Alarm 1',3,32008,'U16')`, huawei, org)
	exec(`INSERT INTO plant.register_value_mapping(id,organization_id,profile_address_id,bit_index,display_value) VALUES(gen_random_uuid(),$1,$2,0,'Custom label')`, org, huawei)

	for range 2 {
		tx, err := pool.Begin(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = tx.Exec(ctx, string(migration)); err != nil {
			t.Fatal(err)
		}
		if err = tx.Commit(ctx); err != nil {
			t.Fatal(err)
		}
	}

	var addresses, mappings, custom, otherRows int
	if err = pool.QueryRow(ctx, `
SELECT count(DISTINCT a.id), count(m.id), count(*) FILTER (WHERE m.display_value='Custom label')
FROM plant.register_profile_address a JOIN plant.register_value_mapping m ON m.profile_address_id=a.id
WHERE a.profile_id=$1 AND a.is_alarm AND a.mapping_mode='BITMASK' AND a.modbus_register BETWEEN 32008 AND 32010`, huawei).Scan(&addresses, &mappings, &custom); err != nil {
		t.Fatal(err)
	}
	if addresses != 3 || mappings != 46 || custom != 1 {
		t.Fatalf("addresses=%d mappings=%d custom=%d, want 3 alarm addresses, 46 bits, admin label kept", addresses, mappings, custom)
	}
	if err = pool.QueryRow(ctx, `SELECT count(*) FROM plant.register_profile_address WHERE profile_id=$1`, other).Scan(&otherRows); err != nil || otherRows != 0 {
		t.Fatalf("non-Huawei profile rows=%d err=%v, want untouched", otherRows, err)
	}
}
