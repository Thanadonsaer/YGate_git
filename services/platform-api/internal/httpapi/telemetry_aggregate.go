package httpapi

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strconv"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type telemetryAggregator interface {
	TelemetryAggregate(context.Context, auth.Principal, string, string, time.Time, time.Time, time.Duration) (core.TelemetryAggregate, error)
}

// GET .../telemetry/aggregate?from=&to=&bucket=<seconds>: per-bucket averages
// of every numeric register, for charts over ranges too long to page raw rows.
func telemetryAggregateHandler(service telemetryAggregator) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		query := r.URL.Query()
		from, fromErr := time.Parse(time.RFC3339, query.Get("from"))
		to, toErr := time.Parse(time.RFC3339, query.Get("to"))
		seconds, bucketErr := strconv.Atoi(query.Get("bucket"))
		if fromErr != nil || toErr != nil || bucketErr != nil {
			http.Error(w, "invalid telemetry aggregate query", http.StatusBadRequest)
			return
		}
		result, err := service.TelemetryAggregate(r.Context(), principal, r.PathValue("plantId"), r.PathValue("deviceId"), from, to, time.Duration(seconds)*time.Second)
		switch {
		case errors.Is(err, core.ErrNotFound):
			http.Error(w, "plant or device not found", http.StatusNotFound)
		case errors.Is(err, core.ErrInvalid):
			http.Error(w, "invalid telemetry aggregate query", http.StatusBadRequest)
		case err != nil:
			log.Printf("telemetry aggregate failed: %v", err)
			http.Error(w, "internal server error", http.StatusInternalServerError)
		default:
			writeJSON(w, http.StatusOK, result)
		}
	}
}
