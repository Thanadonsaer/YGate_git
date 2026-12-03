package httpapi

import (
	"net/http"
	"strconv"
	"strings"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

func auditEventsHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		limit, err := auditLimit(r.URL.Query().Get("limit"))
		if err != nil {
			http.Error(w, "invalid limit", http.StatusBadRequest)
			return
		}
		events, err := service.AuditEvents(r.Context(), principal, limit)
		if writeCoreError(w, err, "audit event") {
			return
		}
		writeJSON(w, http.StatusOK, events)
	}
}

func clearAuditEventsHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		result, err := service.ClearAuditEvents(r.Context(), principal, r.Header.Get("X-Hard-Delete-Confirm"), remoteIP(r.RemoteAddr))
		if writeCoreError(w, err, "confirmation") {
			return
		}
		writeJSON(w, http.StatusOK, result)
	}
}

func auditLimit(value string) (int, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return 100, nil
	}
	limit, err := strconv.Atoi(value)
	if err != nil || limit < 1 || limit > 200 {
		return 0, strconv.ErrSyntax
	}
	return limit, nil
}
