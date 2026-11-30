package httpapi

import (
	"context"
	"net/http"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type portfolioReader interface {
	PortfolioSummary(context.Context, auth.Principal, string, time.Time) (core.PortfolioSummary, error)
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

func portfolioSummaryHandler(service portfolioReader) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		summary, err := service.PortfolioSummary(r.Context(), principal, portfolioTimezone(r), time.Now())
		if writeCoreError(w, err, "timezone") {
			return
		}
		writeJSON(w, http.StatusOK, summary)
	}
}

func healthSignalsHandler(service portfolioReader) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		signals, err := service.HealthSignals(r.Context(), principal, portfolioTimezone(r), time.Now())
		if writeCoreError(w, err, "timezone") {
			return
		}
		writeJSON(w, http.StatusOK, signals)
	}
}
