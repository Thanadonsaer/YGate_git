package httpapi

import (
	"net/http"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

func hardDeletePlantHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return hardDeleteHandler("plant", func(r *http.Request, principal auth.Principal) error {
		return service.HardDeletePlant(r.Context(), principal, r.PathValue("plantId"), r.Header.Get("X-Hard-Delete-Confirm"), remoteIP(r.RemoteAddr))
	})
}

func hardDeleteDeviceHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return hardDeleteHandler("device", func(r *http.Request, principal auth.Principal) error {
		return service.HardDeleteDevice(r.Context(), principal, r.PathValue("plantId"), r.PathValue("deviceId"), r.Header.Get("X-Hard-Delete-Confirm"), remoteIP(r.RemoteAddr))
	})
}

func hardDeleteDeviceModelHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return hardDeleteHandler("device model", func(r *http.Request, principal auth.Principal) error {
		return service.HardDeleteDeviceModel(r.Context(), principal, r.PathValue("modelId"), r.Header.Get("X-Hard-Delete-Confirm"), remoteIP(r.RemoteAddr))
	})
}

func hardDeleteAPIKeyHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return hardDeleteHandler("api key", func(r *http.Request, principal auth.Principal) error {
		return service.HardDeleteAPIKey(r.Context(), principal, r.PathValue("keyId"), r.Header.Get("X-Hard-Delete-Confirm"), remoteIP(r.RemoteAddr))
	})
}

func hardDeleteHandler(resource string, remove func(*http.Request, auth.Principal) error) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		err := remove(r, principal)
		if writeCoreError(w, err, "confirmation") {
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
