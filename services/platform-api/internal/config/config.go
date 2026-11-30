package config

import (
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	ListenAddr             string
	DatabaseURL            string
	SessionIdleTimeout     time.Duration
	SessionAbsoluteTimeout time.Duration
	CookieSecure           bool
	PasswordResetTTL       time.Duration
	PasswordResetURL       string
	SMTPAddr               string
	SMTPFrom               string
	SMTPUsername           string
	SMTPPassword           string
	AllowedOrigins         []string
	MiddlewarePatchDir     string
	SiteLogoDir            string
	PlantImageDir          string
	PublicBaseURL          string
	TelemetryRetention     time.Duration
	TelemetryRetentionScan time.Duration
	RollupInterval         time.Duration
	RollupRetention        time.Duration
}

func Load() (Config, error) {
	cfg := Config{
		ListenAddr:   strings.TrimSpace(os.Getenv("PLATFORM_HTTP_ADDR")),
		DatabaseURL:  strings.TrimSpace(os.Getenv("PLATFORM_DATABASE_URL")),
		CookieSecure: true,
	}
	if cfg.ListenAddr == "" {
		cfg.ListenAddr = "127.0.0.1:44441"
	}
	if cfg.DatabaseURL == "" {
		cfg.DatabaseURL = strings.TrimSpace(os.Getenv("DATABASE_URL"))
	}
	if cfg.DatabaseURL == "" {
		return Config{}, fmt.Errorf("PLATFORM_DATABASE_URL or DATABASE_URL is required")
	}
	var err error
	if cfg.DatabaseURL, err = normalizeDatabaseURL(cfg.DatabaseURL); err != nil {
		return Config{}, err
	}
	if cfg.SessionIdleTimeout, err = durationEnv("PLATFORM_SESSION_IDLE_TIMEOUT", 30*time.Minute); err != nil {
		return Config{}, err
	}
	if cfg.SessionAbsoluteTimeout, err = durationEnv("PLATFORM_SESSION_ABSOLUTE_TIMEOUT", 24*time.Hour); err != nil {
		return Config{}, err
	}
	if cfg.SessionIdleTimeout > cfg.SessionAbsoluteTimeout {
		return Config{}, fmt.Errorf("PLATFORM_SESSION_IDLE_TIMEOUT must not exceed PLATFORM_SESSION_ABSOLUTE_TIMEOUT")
	}
	// How long raw telemetry is kept, and how often the sweep runs. Hourly is
	// frequent enough for a multi-day window and keeps each run's delete small.
	if cfg.TelemetryRetention, err = durationEnv("PLATFORM_TELEMETRY_RETENTION", 7*24*time.Hour); err != nil {
		return Config{}, err
	}
	if cfg.TelemetryRetentionScan, err = durationEnv("PLATFORM_TELEMETRY_RETENTION_SCAN", time.Hour); err != nil {
		return Config{}, err
	}
	// Hourly rollups outlive raw telemetry so Portfolio Summary can show months.
	if cfg.RollupInterval, err = durationEnv("PLATFORM_ROLLUP_INTERVAL", 5*time.Minute); err != nil {
		return Config{}, err
	}
	if cfg.RollupRetention, err = durationEnv("PLATFORM_ROLLUP_RETENTION", 730*24*time.Hour); err != nil {
		return Config{}, err
	}
	if cfg.PasswordResetTTL, err = durationEnv("PLATFORM_PASSWORD_RESET_TTL", 30*time.Minute); err != nil {
		return Config{}, err
	}
	cfg.PasswordResetURL = strings.TrimSpace(os.Getenv("PLATFORM_PASSWORD_RESET_URL"))
	cfg.SMTPAddr = strings.TrimSpace(os.Getenv("PLATFORM_SMTP_ADDR"))
	cfg.SMTPFrom = strings.TrimSpace(os.Getenv("PLATFORM_SMTP_FROM"))
	cfg.SMTPUsername = strings.TrimSpace(os.Getenv("PLATFORM_SMTP_USERNAME"))
	cfg.SMTPPassword = os.Getenv("PLATFORM_SMTP_PASSWORD")
	if cfg.SMTPAddr != "" && (cfg.SMTPFrom == "" || cfg.PasswordResetURL == "") {
		return Config{}, fmt.Errorf("PLATFORM_SMTP_FROM and PLATFORM_PASSWORD_RESET_URL are required when PLATFORM_SMTP_ADDR is set")
	}
	if value := strings.TrimSpace(os.Getenv("PLATFORM_COOKIE_SECURE")); value != "" {
		if cfg.CookieSecure, err = strconv.ParseBool(value); err != nil {
			return Config{}, fmt.Errorf("PLATFORM_COOKIE_SECURE: %w", err)
		}
	}
	cfg.AllowedOrigins = csvEnv("PLATFORM_WEBSOCKET_ORIGINS", []string{
		"localhost:8080",
		"127.0.0.1:8080",
	})
	cfg.MiddlewarePatchDir = strings.TrimSpace(os.Getenv("PLATFORM_MIDDLEWARE_PATCH_DIR"))
	if cfg.MiddlewarePatchDir == "" {
		cfg.MiddlewarePatchDir = "./data/middleware-patches"
	}
	cfg.SiteLogoDir = strings.TrimSpace(os.Getenv("PLATFORM_SITE_LOGO_DIR"))
	cfg.PlantImageDir = strings.TrimSpace(os.Getenv("PLATFORM_PLANT_IMAGE_DIR"))
	if cfg.PlantImageDir == "" {
		cfg.PlantImageDir = "./data/plant-images"
	}
	if cfg.SiteLogoDir == "" {
		cfg.SiteLogoDir = "./data/site-logos"
	}
	cfg.PublicBaseURL = strings.TrimRight(strings.TrimSpace(os.Getenv("PLATFORM_PUBLIC_BASE_URL")), "/")
	return cfg, nil
}

func normalizeDatabaseURL(value string) (string, error) {
	parsed, err := url.Parse(value)
	if err != nil || (parsed.Scheme != "postgres" && parsed.Scheme != "postgresql") {
		return "", fmt.Errorf("database URL must be a valid postgres URL")
	}
	query := parsed.Query()
	if schema := query.Get("schema"); schema != "" {
		if query.Get("search_path") == "" {
			query.Set("search_path", schema)
		}
		query.Del("schema")
	}
	// pgx defaults pool_max_conns to 32 per pool when unset, sized for a
	// single monolith owning the whole instance. Now that auth-service runs
	// as a separate process against the same Postgres instance (and more
	// services are planned per the microservices split), every service
	// defaulting to 32 risks exceeding Postgres's own max_connections as
	// more services come online. Default to a smaller, multi-service-safe
	// value here; an operator can still override via ?pool_max_conns=N in
	// PLATFORM_DATABASE_URL, since this only fills the gap when unset.
	if query.Get("pool_max_conns") == "" {
		query.Set("pool_max_conns", "10")
	}
	parsed.RawQuery = query.Encode()
	return parsed.String(), nil
}

func csvEnv(name string, fallback []string) []string {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return fallback
	}
	result := make([]string, 0)
	for _, item := range strings.Split(value, ",") {
		if item = strings.TrimSpace(item); item != "" {
			result = append(result, item)
		}
	}
	return result
}

func durationEnv(name string, fallback time.Duration) (time.Duration, error) {
	value := strings.TrimSpace(os.Getenv(name))
	if value == "" {
		return fallback, nil
	}
	duration, err := time.ParseDuration(value)
	if err != nil || duration <= 0 {
		return 0, fmt.Errorf("%s must be a positive duration", name)
	}
	return duration, nil
}
