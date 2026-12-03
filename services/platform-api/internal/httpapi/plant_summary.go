package httpapi

import (
	"net/http"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

// GET /plants/{id}/summary?tz=: Site Dashboard trends and inverter ranking.
func plantSummaryHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		summary, err := service.PlantSummary(r.Context(), principal, r.PathValue("plantId"), portfolioTimezone(r), time.Now())
		writeSetupResult(w, err, summary)
	}
}

// GET /plants/{id}/data-history?tz=: days on which the plant's gateways
// delivered data, from the audit log (outlives telemetry retention).
func plantDataHistoryHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		history, err := service.PlantDataHistory(r.Context(), principal, r.PathValue("plantId"), portfolioTimezone(r), time.Now())
		writeSetupResult(w, err, history)
	}
}
