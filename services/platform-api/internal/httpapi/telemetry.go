package httpapi

import (
	"context"
	"net/http"
	"strconv"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type latestTelemetryReader interface {
	LatestTelemetry(context.Context, auth.Principal, string) ([]core.LatestTelemetry, error)
}

type historyTelemetryReader interface {
	TelemetryHistory(context.Context, auth.Principal, string, string, core.TelemetryHistoryInput) (core.TelemetryHistoryPage, error)
}

func latestTelemetryHandler(service latestTelemetryReader) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		readings, err := service.LatestTelemetry(r.Context(), principal, r.PathValue("plantId"))
		if writeCoreError(w, err, "plant") {
			return
		}
		writeJSON(w, http.StatusOK, readings)
	}
}

func telemetryHistoryHandler(service historyTelemetryReader) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		from, fromErr := time.Parse(time.RFC3339, r.URL.Query().Get("from"))
		to, toErr := time.Parse(time.RFC3339, r.URL.Query().Get("to"))
		limit := 100
		var limitErr error
		if value := r.URL.Query().Get("limit"); value != "" {
			limit, limitErr = strconv.Atoi(value)
		}
		if fromErr != nil || toErr != nil || limitErr != nil {
			http.Error(w, "invalid telemetry history query", http.StatusBadRequest)
			return
		}
		page, err := service.TelemetryHistory(r.Context(), principal, r.PathValue("plantId"), r.PathValue("deviceId"), core.TelemetryHistoryInput{
			From: from, To: to, Limit: limit, Cursor: r.URL.Query().Get("cursor"),
		})
		if writeCoreError(w, err, "plant or device") {
			return
		}
		writeJSON(w, http.StatusOK, page)
	}
}
