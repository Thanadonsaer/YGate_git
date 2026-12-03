package httpapi

import (
	"net/http"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type createPlantRequest struct {
	OrganizationID    string   `json:"organizationId"`
	Code              string   `json:"code"`
	Name              string   `json:"name"`
	Timezone          string   `json:"timezone"`
	Latitude          *float64 `json:"latitude"`
	Longitude         *float64 `json:"longitude"`
	InstalledDcKW     *float64 `json:"installedDcKw"`
	InstalledAcKW     *float64 `json:"installedAcKw"`
	LifecycleStatus   string   `json:"lifecycleStatus"`
	AlarmEmailEnabled *bool    `json:"alarmEmailEnabled"`
	AlarmNotifyRoleID *string  `json:"alarmNotifyRoleId"`
}

type updatePlantRequest struct {
	Code              string   `json:"code"`
	Name              string   `json:"name"`
	Timezone          string   `json:"timezone"`
	Latitude          *float64 `json:"latitude"`
	Longitude         *float64 `json:"longitude"`
	InstalledDcKW     *float64 `json:"installedDcKw"`
	InstalledAcKW     *float64 `json:"installedAcKw"`
	LifecycleStatus   string   `json:"lifecycleStatus"`
	IsActive          *bool    `json:"isActive"`
	AlarmEmailEnabled *bool    `json:"alarmEmailEnabled"`
	AlarmNotifyRoleID *string  `json:"alarmNotifyRoleId"`
}

func listPlantsHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		plants, err := service.Plants(r.Context(), principal)
		if writeCoreError(w, err, "plant") {
			return
		}
		writeJSON(w, http.StatusOK, plants)
	}
}

func getPlantHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		plant, err := service.Plant(r.Context(), principal, r.PathValue("plantId"))
		if writeCoreError(w, err, "plant") {
			return
		}
		writeJSON(w, http.StatusOK, plant)
	}
}

func createPlantHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request createPlantRequest
		if !decodeJSON(w, r, &request, 32<<10) {
			return
		}
		plant, err := service.CreatePlant(r.Context(), principal, core.CreatePlantInput{
			OrganizationID: request.OrganizationID, Code: request.Code, Name: request.Name, Timezone: request.Timezone,
			Latitude: request.Latitude, Longitude: request.Longitude,
			InstalledDcKW: request.InstalledDcKW, InstalledAcKW: request.InstalledAcKW, LifecycleStatus: request.LifecycleStatus,
			AlarmEmailEnabled: request.AlarmEmailEnabled, AlarmNotifyRoleID: request.AlarmNotifyRoleID,
		}, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "plant") {
			return
		}
		writeJSON(w, http.StatusCreated, plant)
	}
}

func updatePlantHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request updatePlantRequest
		if !decodeJSON(w, r, &request, 32<<10) {
			return
		}
		if request.IsActive == nil {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		plant, err := service.UpdatePlant(r.Context(), principal, r.PathValue("plantId"), core.UpdatePlantInput{
			Code: request.Code, Name: request.Name, Timezone: request.Timezone,
			Latitude: request.Latitude, Longitude: request.Longitude,
			InstalledDcKW: request.InstalledDcKW, InstalledAcKW: request.InstalledAcKW, LifecycleStatus: request.LifecycleStatus, IsActive: *request.IsActive,
			AlarmEmailEnabled: request.AlarmEmailEnabled, AlarmNotifyRoleID: request.AlarmNotifyRoleID,
		}, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "plant") {
			return
		}
		writeJSON(w, http.StatusOK, plant)
	}
}
