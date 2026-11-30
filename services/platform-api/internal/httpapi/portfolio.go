package httpapi

import (
	"context"
	"errors"
	"log"
	"net/http"
	"strings"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type portfolioReader interface {
	PortfolioSummary(context.Context, auth.Principal, string, []string, time.Time) (core.PortfolioSummary, error)
	HealthSignals(context.Context, auth.Principal, string, time.Time) (core.HealthSignalList, error)
}

// Every plant in the field runs on Bangkok time; ?tz= overrides it for the
// day boundaries of "today" and the 7-day series.
func portfolioTimezone(r *http.Request) string {
	if tz := r.URL.Query().Get("tz"); tz != "" {
		return tz
	}
	return "Asia/Bangkok"
}

// writePortfolioResult maps the core errors this package's other handlers map
// the same way (invalid -> 400, forbidden -> 403, anything else -> logged 500).
func writePortfolioResult(w http.ResponseWriter, err error, body any) {
	switch {
	case errors.Is(err, core.ErrInvalid):
		http.Error(w, "invalid timezone or plant id", http.StatusBadRequest)
	case errors.Is(err, core.ErrForbidden):
		http.Error(w, "permission denied", http.StatusForbidden)
	case err != nil:
		log.Printf("portfolio summary failed: %v", err)
		http.Error(w, "internal server error", http.StatusInternalServerError)
	default:
		writeJSON(w, http.StatusOK, body)
	}
}

func portfolioSummaryHandler(service portfolioReader) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		// ?plants=<uuid>,<uuid> narrows the summary to the sites picked on the page.
		var plantIDs []string
		if raw := strings.TrimSpace(r.URL.Query().Get("plants")); raw != "" {
			plantIDs = strings.Split(raw, ",")
		}
		summary, err := service.PortfolioSummary(r.Context(), principal, portfolioTimezone(r), plantIDs, time.Now())
		writePortfolioResult(w, err, summary)
	}
}

func healthSignalsHandler(service portfolioReader) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		signals, err := service.HealthSignals(r.Context(), principal, portfolioTimezone(r), time.Now())
		writePortfolioResult(w, err, signals)
	}
}
