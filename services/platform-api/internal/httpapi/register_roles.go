package httpapi

import (
	"errors"
	"log"
	"net/http"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

// writeSetupResult maps core errors for the register-role and setup-checklist
// endpoints: invalid -> 400 with the reason, not found/forbidden -> 404/403.
func writeSetupResult(w http.ResponseWriter, err error, body any) {
	switch {
	case errors.Is(err, core.ErrInvalid):
		http.Error(w, err.Error(), http.StatusBadRequest)
	case errors.Is(err, core.ErrNotFound):
		http.Error(w, "not found", http.StatusNotFound)
	case errors.Is(err, core.ErrForbidden):
		http.Error(w, "permission denied", http.StatusForbidden)
	case err != nil:
		log.Printf("setup request failed: %v", err)
		http.Error(w, "internal server error", http.StatusInternalServerError)
	default:
		writeJSON(w, http.StatusOK, body)
	}
}

func listRegisterRolesHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		roles, err := service.DeviceModelRoles(r.Context(), principal, r.PathValue("modelId"))
		writeSetupResult(w, err, map[string]any{"roles": roles, "available": core.RegisterRoles})
	}
}

func setRegisterRolesHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request struct {
			Roles map[string]string `json:"roles"`
		}
		if !decodeJSON(w, r, &request, 8<<10) {
			return
		}
		roles, err := service.SetDeviceModelRoles(r.Context(), principal, r.PathValue("modelId"), request.Roles, remoteIP(r.RemoteAddr))
		writeSetupResult(w, err, map[string]any{"roles": roles, "available": core.RegisterRoles})
	}
}

func plantSetupChecklistHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		items, err := service.PlantSetupChecklist(r.Context(), principal)
		writeSetupResult(w, err, items)
	}
}
