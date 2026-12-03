//go:build !mips && !mipsle

package store

import (
	"database/sql"
	"fmt"
	"net/url"

	"chpp/modbus-api-middleware/internal/domain"
)

const gatewayConfigSchema = `
CREATE TABLE IF NOT EXISTS gateway_config (
 id INTEGER PRIMARY KEY CHECK(id=1),
 gateway_id TEXT NOT NULL DEFAULT '',
 endpoint TEXT NOT NULL DEFAULT '',
 api_key TEXT NOT NULL DEFAULT '',
 api_polling_enabled INTEGER NOT NULL DEFAULT 0,
 send_interval_seconds INTEGER NOT NULL DEFAULT 5,
 send_timeout_seconds INTEGER NOT NULL DEFAULT 10,
 idle_heartbeat_seconds INTEGER NOT NULL DEFAULT 1800
);`

func (s *Store) ensureGatewayConfig() error {
	if _, err := s.DB.Exec(gatewayConfigSchema); err != nil {
		return err
	}
	if err := s.ensureColumn("gateway_config", "send_interval_seconds", "INTEGER NOT NULL DEFAULT 5"); err != nil {
		return err
	}
	if err := s.ensureColumn("gateway_config", "api_polling_enabled", "INTEGER NOT NULL DEFAULT 0"); err != nil {
		return err
	}
	if err := s.ensureColumn("gateway_config", "send_timeout_seconds", "INTEGER NOT NULL DEFAULT 10"); err != nil {
		return err
	}
	return s.ensureColumn("gateway_config", "idle_heartbeat_seconds", "INTEGER NOT NULL DEFAULT 1800")
}

func (s *Store) hasColumn(table, column string) (bool, error) {
	rows, err := s.DB.Query("PRAGMA table_info(" + table + ")")
	if err != nil {
		return false, err
	}
	defer rows.Close()
	for rows.Next() {
		var cid, notNull, pk int
		var name, typ string
		var dflt sql.NullString
		if err = rows.Scan(&cid, &name, &typ, &notNull, &dflt, &pk); err != nil {
			return false, err
		}
		if name == column {
			return true, nil
		}
	}
	return false, rows.Err()
}

func (s *Store) ensureColumn(table, column, definition string) error {
	ok, err := s.hasColumn(table, column)
	if err != nil || ok {
		return err
	}
	_, err = s.DB.Exec("ALTER TABLE " + table + " ADD COLUMN " + column + " " + definition)
	return err
}

func (s *Store) GatewayConfig() (domain.GatewayConfig, error) {
	var v domain.GatewayConfig
	var apiPollingEnabled int
	if err := s.ensureGatewayConfig(); err != nil {
		return v, err
	}
	err := s.DB.QueryRow("SELECT gateway_id,endpoint,api_key,api_polling_enabled,send_interval_seconds,send_timeout_seconds,idle_heartbeat_seconds FROM gateway_config WHERE id=1").Scan(&v.GatewayID, &v.Endpoint, &v.APIKey, &apiPollingEnabled, &v.SendIntervalSeconds, &v.SendTimeoutSeconds, &v.IdleHeartbeatSeconds)
	v.APIPollingEnabled = apiPollingEnabled != 0
	if err == sql.ErrNoRows {
		return normalizeGatewayConfig(v), nil
	}
	return normalizeGatewayConfig(v), err
}

func (s *Store) SaveGatewayConfig(v domain.GatewayConfig) (domain.GatewayConfig, error) {
	v = normalizeGatewayConfig(v)
	if v.Endpoint != "" {
		u, err := url.ParseRequestURI(v.Endpoint)
		if err != nil || u.Scheme == "" || u.Host == "" || (u.Scheme != "http" && u.Scheme != "https") {
			return v, fmt.Errorf("endpoint must be http(s) URL")
		}
	}
	if err := s.ensureGatewayConfig(); err != nil {
		return v, err
	}
	return v, upsertGatewayConfig(s.DB, v)
}

// upsertGatewayConfig takes *sql.DB or *sql.Tx, so a config push can write
// its gateway settings inside the snapshot's own transaction.
func upsertGatewayConfig(db interface {
	Exec(query string, args ...any) (sql.Result, error)
}, v domain.GatewayConfig) error {
	apiPollingEnabled := 0
	if v.APIPollingEnabled {
		apiPollingEnabled = 1
	}
	_, err := db.Exec(`INSERT INTO gateway_config(id,gateway_id,endpoint,api_key,api_polling_enabled,send_interval_seconds,send_timeout_seconds,idle_heartbeat_seconds) VALUES(1,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET gateway_id=excluded.gateway_id, endpoint=excluded.endpoint, api_key=excluded.api_key, api_polling_enabled=excluded.api_polling_enabled, send_interval_seconds=excluded.send_interval_seconds, send_timeout_seconds=excluded.send_timeout_seconds, idle_heartbeat_seconds=excluded.idle_heartbeat_seconds`, v.GatewayID, v.Endpoint, v.APIKey, apiPollingEnabled, v.SendIntervalSeconds, v.SendTimeoutSeconds, v.IdleHeartbeatSeconds)
	return err
}
