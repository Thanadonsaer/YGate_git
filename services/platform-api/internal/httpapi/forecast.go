package httpapi

import (
	"context"
	"errors"
	"log"
	"net/http"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type forecaster interface {
	PlantForecast(context.Context, auth.Principal, string, string, time.Time) (core.PlantForecast, error)
}

func plantForecastHandler(service forecaster) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		forecast, err := service.PlantForecast(r.Context(), principal, r.PathValue("plantId"), portfolioTimezone(r), time.Now())
		switch {
		case errors.Is(err, core.ErrNotFound), errors.Is(err, core.ErrForbidden):
			http.Error(w, "plant not found", http.StatusNotFound)
		case errors.Is(err, core.ErrInvalid):
			// The reason (no coordinates, no capacity) is something the user can fix.
			http.Error(w, err.Error(), http.StatusBadRequest)
		case errors.Is(err, core.ErrUpstream):
			log.Printf("forecast upstream: %v", err)
			http.Error(w, "weather forecast service unavailable", http.StatusBadGateway)
		case err != nil:
			log.Printf("plant forecast failed: %v", err)
			http.Error(w, "internal server error", http.StatusInternalServerError)
		default:
			writeJSON(w, http.StatusOK, forecast)
		}
	}
}
