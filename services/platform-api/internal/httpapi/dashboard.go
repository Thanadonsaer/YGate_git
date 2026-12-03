package httpapi

import (
	"context"
	"net/http"
	"net/netip"
	"strconv"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

type dashboardReader interface {
	DashboardOverview(context.Context, auth.Principal, time.Duration, time.Time) (core.DashboardOverview, error)
}

type dashboardLayoutService interface {
	DashboardLayout(context.Context, auth.Principal) (core.DashboardLayout, error)
	PublishedDashboardLayout(context.Context, auth.Principal) (core.PublishedDashboardLayout, error)
	SaveDashboardLayout(context.Context, auth.Principal, core.UpdateDashboardLayoutInput, *netip.Addr) (core.DashboardLayout, error)
	PublishDashboardLayout(context.Context, auth.Principal, core.PublishDashboardLayoutInput, *netip.Addr) (core.PublishedDashboardLayout, error)
}

func dashboardOverviewHandler(service dashboardReader) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		// A device counts as stale once this long has passed since the platform last
		// received data for it from the Middleware (received_at, not the device's own
		// collectTime). A plant with some devices past it reads DEGRADED; a plant with
		// nothing inside the window at all reads OFFLINE. Overview and Site map both
		// rely on this default so they agree.
		seconds := 600
		var err error
		if value := r.URL.Query().Get("staleAfterSeconds"); value != "" {
			seconds, err = strconv.Atoi(value)
		}
		if err != nil {
			http.Error(w, "invalid stale threshold", http.StatusBadRequest)
			return
		}
		overview, err := service.DashboardOverview(r.Context(), principal, time.Duration(seconds)*time.Second, time.Now())
		if writeCoreError(w, err, "stale threshold") {
			return
		}
		writeJSON(w, http.StatusOK, overview)
	}
}

func publishedDashboardLayoutHandler(service dashboardLayoutService) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		layout, err := service.PublishedDashboardLayout(r.Context(), principal)
		if writeCoreError(w, err, "dashboard layout") {
			return
		}
		writeJSON(w, http.StatusOK, layout)
	}
}

func dashboardLayoutHandler(service dashboardLayoutService) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		layout, err := service.DashboardLayout(r.Context(), principal)
		if writeCoreError(w, err, "dashboard layout") {
			return
		}
		writeJSON(w, http.StatusOK, layout)
	}
}

func publishDashboardLayoutHandler(service dashboardLayoutService) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var input core.PublishDashboardLayoutInput
		if !decodeJSON(w, r, &input, 16<<10) {
			return
		}
		layout, err := service.PublishDashboardLayout(r.Context(), principal, input, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "dashboard publish request") {
			return
		}
		writeJSON(w, http.StatusOK, layout)
	}
}

func updateDashboardLayoutHandler(service dashboardLayoutService) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var input core.UpdateDashboardLayoutInput
		if !decodeJSON(w, r, &input, 64<<10) {
			return
		}
		layout, err := service.SaveDashboardLayout(r.Context(), principal, input, remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "dashboard layout") {
			return
		}
		writeJSON(w, http.StatusOK, layout)
	}
}
