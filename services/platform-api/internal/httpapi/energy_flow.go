package httpapi

import (
	"errors"
	"log"
	"net/http"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

func energyFlowHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		config, err := service.EnergyFlow(r.Context(), principal, r.PathValue("plantId"))
		if !writeEnergyFlowError(w, err) {
			writeJSON(w, http.StatusOK, config)
		}
	}
}

func updateEnergyFlowHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request core.EnergyFlowConfig
		if !decodeJSON(w, r, &request, 64<<10) {
			return
		}
		config, err := service.UpdateEnergyFlow(r.Context(), principal, r.PathValue("plantId"), request, remoteIP(r.RemoteAddr))
		if !writeEnergyFlowError(w, err) {
			writeJSON(w, http.StatusOK, config)
		}
	}
}

// writeEnergyFlowError maps core errors to HTTP; false means err was nil.
func writeEnergyFlowError(w http.ResponseWriter, err error) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, core.ErrInvalid):
		http.Error(w, "invalid energy flow", http.StatusBadRequest)
	case errors.Is(err, core.ErrForbidden):
		http.Error(w, "permission denied", http.StatusForbidden)
	case errors.Is(err, core.ErrNotFound):
		http.Error(w, "plant not found", http.StatusNotFound)
	default:
		log.Printf("energy flow request failed: %v", err)
		http.Error(w, "internal server error", http.StatusInternalServerError)
	}
	return true
}
