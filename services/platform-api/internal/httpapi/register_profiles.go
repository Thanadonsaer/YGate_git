package httpapi

import (
	"net/http"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type registerProfileRequest struct {
	OrganizationID string `json:"organizationId"`
	Name           string `json:"name"`
	Manufacturer   string `json:"manufacturer"`
	Description    string `json:"description"`
}

type registerProfileAddressRequest struct {
	core.RegisterProfileAddressInput
}

func listRegisterProfilesHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		profiles, err := service.ListRegisterProfiles(r.Context(), principal)
		if writeCoreError(w, err, "register profile") {
			return
		}
		writeJSON(w, http.StatusOK, profiles)
	}
}

func createRegisterProfileHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request registerProfileRequest
		if !decodeJSON(w, r, &request, 16<<10) {
			return
		}
		profile, err := service.CreateRegisterProfile(r.Context(), principal, core.CreateRegisterProfileInput{
			OrganizationID: request.OrganizationID, Name: request.Name, Manufacturer: request.Manufacturer, Description: request.Description,
		}, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "register profile") {
			return
		}
		writeJSON(w, http.StatusCreated, profile)
	}
}

func listRegisterProfileAddressesHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		addresses, err := service.ListRegisterProfileAddresses(r.Context(), principal, r.PathValue("profileId"))
		if writeCoreError(w, err, "register profile") {
			return
		}
		writeJSON(w, http.StatusOK, addresses)
	}
}

func upsertRegisterProfileAddressHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request registerProfileAddressRequest
		if !decodeJSON(w, r, &request, 64<<10) {
			return
		}
		address, err := service.UpsertRegisterProfileAddress(r.Context(), principal, r.PathValue("profileId"), request.RegisterProfileAddressInput, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "register profile") {
			return
		}
		writeJSON(w, http.StatusOK, address)
	}
}

func assignRegisterProfileHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request struct {
			ProfileID string `json:"profileId"`
		}
		if !decodeJSON(w, r, &request, 8<<10) {
			return
		}
		err := service.AssignRegisterProfile(r.Context(), principal, r.PathValue("modelId"), request.ProfileID, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "device model or profile") {
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}
