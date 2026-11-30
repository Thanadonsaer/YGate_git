// Package rollup keeps telemetry.device_hourly current on a ticker.
//
// The aggregation lives in SQL (telemetry.rollup_hours, migration 000058) so
// it can be rerun by hand over any window; this package only picks the window
// and prunes hours past the rollup retention.
package rollup

import (
	"context"
	"log"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const runTimeout = 10 * time.Minute

// Run rolls up immediately, then every interval until ctx is done. Call it as
// `go rollup.Run(...)`. A failed run is logged and retried on the next tick.
func Run(ctx context.Context, pool *pgxpool.Pool, interval, keep time.Duration) {
	if interval <= 0 {
		interval = 5 * time.Minute
	}
	if keep <= 0 {
		keep = 730 * 24 * time.Hour
	}
	log.Printf("telemetry rollup: every %s, keeping %s", interval, keep)
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		runCtx, cancel := context.WithTimeout(ctx, runTimeout)
		if _, err := RunOnce(runCtx, pool, keep, time.Now()); err != nil {
			log.Printf("telemetry rollup: %v", err)
		}
		cancel()
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

// RunOnce recomputes from two hours before the newest rolled-up hour (late
// Middleware deliveries land there), or from 8 days back when the table is
// empty -- which is the first-deploy backfill over the 7-day raw window.
func RunOnce(ctx context.Context, pool *pgxpool.Pool, keep time.Duration, now time.Time) (int, error) {
	var from time.Time
	if err := pool.QueryRow(ctx,
		`SELECT COALESCE(max(hour_start) - interval '2 hours', $1::timestamptz - interval '8 days') FROM telemetry.device_hourly`,
		now,
	).Scan(&from); err != nil {
		return 0, err
	}
	var upserted int
	if err := pool.QueryRow(ctx, `SELECT telemetry.rollup_hours($1, $2)`, from, now).Scan(&upserted); err != nil {
		return 0, err
	}
	if _, err := pool.Exec(ctx, `DELETE FROM telemetry.device_hourly WHERE hour_start < $1`, now.Add(-keep)); err != nil {
		return upserted, err
	}
	return upserted, nil
}
