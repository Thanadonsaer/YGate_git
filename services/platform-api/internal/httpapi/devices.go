package httpapi

import (
	"errors"
	"net/http"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type updateDeviceRequest struct {
	Name          string `json:"name"`
	DeviceModelID string `json:"deviceModelId"`
	ModbusHost    string `json:"modbusHost"`
	ModbusPort    *int32 `json:"modbusPort"`
	ModbusUnitID  int32  `json:"modbusUnitId"`
	IsActive      *bool  `json:"isActive"`
}

type createDeviceRequest struct {
	ExternalID    string `json:"externalId"`
	Name          string `json:"name"`
	DeviceModelID string `json:"deviceModelId"`
	ModbusHost    string `json:"modbusHost"`
	ModbusPort    *int32 `json:"modbusPort"`
	ModbusUnitID  int32  `json:"modbusUnitId"`
	IsActive      *bool  `json:"isActive"`
}

type deviceModelRequest struct {
	OrganizationID string `json:"organizationId"`
	Manufacturer   string `json:"manufacturer"`
	Model          string `json:"model"`
	DeviceType     string `json:"deviceType"`
	SourceTypeID   *int32 `json:"sourceTypeId"`
	IsActive       *bool  `json:"isActive"`
}

type updateRegisterMetadataRequest struct {
	AddressKey  string  `json:"addressKey"`
	DisplayName string  `json:"displayName"`
	Unit        string  `json:"unit"`
	DataType    string  `json:"dataType"`
	Scale       float64 `json:"scale"`
	Offset      float64 `json:"offset"`
	Decimals    int32   `json:"decimals"`
	IsEnabled   *bool   `json:"isEnabled"`
	Notes       string  `json:"notes"`
}

type updateModelRegisterMetadataRequest struct {
	updateRegisterMetadataRequest
	ModbusFunctionCode *int32                      `json:"modbusFunctionCode"`
	ModbusRegister     *int32                      `json:"modbusRegister"`
	ModbusWordOrder    string                      `json:"modbusWordOrder"`
	ModbusDataType     string                      `json:"modbusDataType"`
	IsAlarm            bool                        `json:"isAlarm"`
	MappingMode        string                      `json:"mappingMode"`
	BitInterpretation  string                      `json:"bitInterpretation"`
	Mappings           []core.RegisterValueMapping `json:"mappings"`
}

func listDevicesHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		devices, err := service.Devices(r.Context(), principal, r.PathValue("plantId"))
		if writeCoreError(w, err, "plant") {
			return
		}
		writeJSON(w, http.StatusOK, devices)
	}
}

func createDeviceHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request createDeviceRequest
		if !decodeJSON(w, r, &request, 16<<10) {
			return
		}
		isActive := request.IsActive == nil || *request.IsActive
		device, err := service.CreateDevice(r.Context(), principal, r.PathValue("plantId"), core.CreateDeviceInput{
			ExternalID: request.ExternalID, Name: request.Name, DeviceModelID: request.DeviceModelID,
			ModbusHost: request.ModbusHost, ModbusPort: request.ModbusPort,
			ModbusUnitID: request.ModbusUnitID, IsActive: isActive,
		}, remoteIP(r.RemoteAddr))
		if errors.Is(err, core.ErrForbidden) {
			err = core.ErrNotFound // a plant outside the caller's scope reads as missing
		}
		if writeCoreError(w, err, "device") {
			return
		}
		writeJSON(w, http.StatusCreated, device)
	}
}

func listDeviceModelsHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		models, err := service.DeviceModels(r.Context(), principal)
		if writeCoreError(w, err, "device model") {
			return
		}
		writeJSON(w, http.StatusOK, models)
	}
}

func createDeviceModelHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request deviceModelRequest
		if !decodeJSON(w, r, &request, 16<<10) {
			return
		}
		isActive := true
		if request.IsActive != nil {
			isActive = *request.IsActive
		}
		model, err := service.CreateDeviceModel(r.Context(), principal, core.DeviceModelInput{
			OrganizationID: request.OrganizationID,
			Manufacturer:   request.Manufacturer,
			Model:          request.Model,
			DeviceType:     request.DeviceType,
			SourceTypeID:   request.SourceTypeID,
			IsActive:       isActive,
		}, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "device model") {
			return
		}
		writeJSON(w, http.StatusCreated, model)
	}
}

func updateDeviceModelHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request deviceModelRequest
		if !decodeJSON(w, r, &request, 16<<10) {
			return
		}
		if request.IsActive == nil {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		model, err := service.UpdateDeviceModel(r.Context(), principal, r.PathValue("modelId"), core.DeviceModelInput{
			Manufacturer: request.Manufacturer,
			Model:        request.Model,
			DeviceType:   request.DeviceType,
			SourceTypeID: request.SourceTypeID,
			IsActive:     *request.IsActive,
		}, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "device model") {
			return
		}
		writeJSON(w, http.StatusOK, model)
	}
}

func listModelRegisterMetadataHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		items, err := service.DeviceModelRegisterMetadata(r.Context(), principal, r.PathValue("modelId"))
		if writeCoreError(w, err, "device model") {
			return
		}
		writeJSON(w, http.StatusOK, items)
	}
}

func updateModelRegisterMetadataHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request updateModelRegisterMetadataRequest
		if !decodeJSON(w, r, &request, 16<<10) {
			return
		}
		if request.IsEnabled == nil {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		item, err := service.SetDeviceModelRegisterMetadata(r.Context(), principal, r.PathValue("modelId"), core.UpdateDeviceModelRegisterMetadataInput{
			UpdateDeviceRegisterMetadataInput: core.UpdateDeviceRegisterMetadataInput{
				AddressKey: request.AddressKey, DisplayName: request.DisplayName, Unit: request.Unit, DataType: request.DataType,
				Scale: request.Scale, Offset: request.Offset, Decimals: request.Decimals, IsEnabled: *request.IsEnabled, Notes: request.Notes,
			},
			ModbusFunctionCode: request.ModbusFunctionCode, ModbusRegister: request.ModbusRegister,
			ModbusWordOrder: request.ModbusWordOrder, ModbusDataType: request.ModbusDataType,
			IsAlarm: request.IsAlarm, MappingMode: request.MappingMode, BitInterpretation: request.BitInterpretation, Mappings: request.Mappings,
		}, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "device model") {
			return
		}
		writeJSON(w, http.StatusOK, item)
	}
}

func deleteModelRegisterMetadataHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		err := service.DeleteDeviceModelRegisterMetadata(r.Context(), principal, r.PathValue("modelId"), r.PathValue("addressKey"), remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "register metadata") {
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}
}

func updateDeviceHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request updateDeviceRequest
		if !decodeJSON(w, r, &request, 16<<10) {
			return
		}
		if request.IsActive == nil {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		device, err := service.UpdateDevice(r.Context(), principal, r.PathValue("plantId"), r.PathValue("deviceId"), core.UpdateDeviceInput{
			Name: request.Name, DeviceModelID: request.DeviceModelID, ModbusHost: request.ModbusHost,
			ModbusPort: request.ModbusPort, ModbusUnitID: request.ModbusUnitID, IsActive: *request.IsActive,
		}, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "device") {
			return
		}
		writeJSON(w, http.StatusOK, device)
	}
}

func listRegisterMetadataHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		items, err := service.DeviceRegisterMetadata(r.Context(), principal, r.PathValue("plantId"), r.PathValue("deviceId"))
		if writeCoreError(w, err, "device") {
			return
		}
		writeJSON(w, http.StatusOK, items)
	}
}

func updateRegisterMetadataHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var request updateRegisterMetadataRequest
		if !decodeJSON(w, r, &request, 16<<10) {
			return
		}
		if request.IsEnabled == nil {
			http.Error(w, "invalid request", http.StatusBadRequest)
			return
		}
		item, err := service.SetDeviceRegisterMetadata(r.Context(), principal, r.PathValue("plantId"), r.PathValue("deviceId"), core.UpdateDeviceRegisterMetadataInput{
			AddressKey: request.AddressKey, DisplayName: request.DisplayName, Unit: request.Unit, DataType: request.DataType,
			Scale: request.Scale, Offset: request.Offset, Decimals: request.Decimals, IsEnabled: *request.IsEnabled, Notes: request.Notes,
		}, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "device") {
			return
		}
		writeJSON(w, http.StatusOK, item)
	}
}

// deviceCommandHandler relays a live connect-test/read-now command to
// whichever Middleware currently serves deviceId's Plant. See
// core.Service.RunMiddlewareCommand for how the Middleware is resolved.
func deviceCommandHandler(service *core.Service, kind string) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		result, err := service.RunMiddlewareCommand(r.Context(), principal, r.PathValue("plantId"), r.PathValue("deviceId"), kind)
		if errors.Is(err, core.ErrMiddlewareCommandNAK) { // the shared NAK body describes a patch stage, not a device command
			http.Error(w, "middleware gateway did not respond in time", http.StatusGatewayTimeout)
			return
		}
		if writeCoreError(w, err, "device") {
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write(result)
	}
}
