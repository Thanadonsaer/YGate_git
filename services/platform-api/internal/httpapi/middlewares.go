package httpapi

import (
	"net/http"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type createMiddlewareRequest struct {
	OrganizationID        string `json:"organizationId"`
	Name                  string `json:"name"`
	SiteName              string `json:"siteName"`
	AutoOnboard           bool   `json:"autoOnboard"`
	PollIntervalSeconds   int32  `json:"pollIntervalSeconds"`
	CommandTimeoutSeconds int32  `json:"commandTimeoutSeconds"`
	IdleHeartbeatSeconds  int32  `json:"idleHeartbeatSeconds"`
	APIPollingEnabled     bool   `json:"apiPollingEnabled"`
}

type assignMiddlewarePlantRequest struct {
	PlantID string `json:"plantId"`
}

type updateMiddlewareRequest struct {
	Name                  string `json:"name"`
	SiteName              string `json:"siteName"`
	IsActive              *bool  `json:"isActive"`
	AutoOnboard           bool   `json:"autoOnboard"`
	PollIntervalSeconds   int32  `json:"pollIntervalSeconds"`
	CommandTimeoutSeconds int32  `json:"commandTimeoutSeconds"`
	IdleHeartbeatSeconds  int32  `json:"idleHeartbeatSeconds"`
	APIPollingEnabled     bool   `json:"apiPollingEnabled"`
}

func listMiddlewaresHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		gateways, err := service.Middlewares(r.Context(), principal)
		if writeCoreError(w, err, "middleware gateway") {
			return
		}
		writeJSON(w, http.StatusOK, gateways)
	}
}

func createMiddlewareHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request createMiddlewareRequest
		if !decodeJSON(w, r, &request, 32<<10) {
			return
		}
		gateway, err := service.CreateMiddleware(r.Context(), principal, core.CreateMiddlewareInput{
			OrganizationID: request.OrganizationID, Name: request.Name, SiteName: request.SiteName, AutoOnboard: request.AutoOnboard,
			PollIntervalSeconds: request.PollIntervalSeconds, IdleHeartbeatSeconds: request.IdleHeartbeatSeconds,
			CommandTimeoutSeconds: request.CommandTimeoutSeconds,
			APIPollingEnabled:     request.APIPollingEnabled,
		}, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "middleware gateway") {
			return
		}
		writeJSON(w, http.StatusCreated, gateway)
	}
}

func updateMiddlewareHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request updateMiddlewareRequest
		if !decodeJSON(w, r, &request, 32<<10) {
			return
		}
		if request.IsActive == nil {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		gateway, err := service.UpdateMiddleware(r.Context(), principal, r.PathValue("middlewareId"), core.UpdateMiddlewareInput{
			Name: request.Name, SiteName: request.SiteName, IsActive: *request.IsActive, AutoOnboard: request.AutoOnboard,
			PollIntervalSeconds: request.PollIntervalSeconds, IdleHeartbeatSeconds: request.IdleHeartbeatSeconds,
			CommandTimeoutSeconds: request.CommandTimeoutSeconds,
			APIPollingEnabled:     request.APIPollingEnabled,
		}, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "middleware gateway") {
			return
		}
		writeJSON(w, http.StatusOK, gateway)
	}
}

func getMiddlewareConfigHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		snapshot, err := service.MiddlewareConfig(r.Context(), principal, r.PathValue("middlewareId"))
		if writeCoreError(w, err, "middleware gateway") {
			return
		}
		writeJSON(w, http.StatusOK, snapshot)
	}
}

func importMiddlewareConfigHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		result, err := service.ImportMiddlewareConfig(r.Context(), principal, r.PathValue("middlewareId"), remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "middleware gateway") {
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func pushMiddlewareConfigHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		result, err := service.PushMiddlewareConfig(r.Context(), principal, r.PathValue("middlewareId"), remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "middleware gateway") {
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func listMiddlewarePlantsHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		plants, err := service.MiddlewarePlants(r.Context(), principal, r.PathValue("middlewareId"))
		if writeCoreError(w, err, "middleware gateway") {
			return
		}
		writeJSON(w, http.StatusOK, plants)
	}
}

func assignMiddlewarePlantHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request assignMiddlewarePlantRequest
		if !decodeJSON(w, r, &request, 4<<10) {
			return
		}
		err := service.AssignMiddlewarePlant(r.Context(), principal, r.PathValue("middlewareId"), request.PlantID, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "middleware gateway") {
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func unassignMiddlewarePlantHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		err := service.UnassignMiddlewarePlant(r.Context(), principal, r.PathValue("middlewareId"), r.PathValue("plantId"), remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "middleware gateway") {
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
