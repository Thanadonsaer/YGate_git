package httpapi

import (
	"net/http"
	"strings"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

// GET /energy/analysis?from=&to=[&plants=][&devices=][&tz=]: hourly energy and
// per-inverter totals from the rollup, for the Analytics page.
func energyAnalysisHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		query := r.URL.Query()
		from, fromErr := time.Parse(time.RFC3339, query.Get("from"))
		to, toErr := time.Parse(time.RFC3339, query.Get("to"))
		if fromErr != nil || toErr != nil {
			http.Error(w, "invalid energy analysis range", http.StatusBadRequest)
			return
		}
		result, err := service.EnergyAnalysis(r.Context(), principal, portfolioTimezone(r), from, to, splitIDs(query.Get("plants")), splitIDs(query.Get("devices")), time.Now())
		writePortfolioResult(w, err, result)
	}
}

func splitIDs(raw string) []string {
	if raw = strings.TrimSpace(raw); raw == "" {
		return nil
	}
	return strings.Split(raw, ",")
}
