package httpapi

import (
	"errors"
	"log"
	"net/http"

	"ygate/platform-api/internal/core"
)

// writeCoreError is the one mapping from core errors to HTTP responses. It
// writes the response for a non-nil err and reports whether it did, so a
// handler reads: call core, `if writeCoreError(w, err, "device") { return }`,
// write the success body. resource names the thing in 404/400/409 text; the
// web client keys its wording off the status, so the text is a fallback.
//
// Every handler used to hand-roll this switch, and they drifted: a duplicate
// device came back 500 because its update handler had no ErrConflict case,
// and several device handlers turned ErrForbidden into a 500.
func writeCoreError(w http.ResponseWriter, err error, resource string) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, core.ErrForbidden):
		http.Error(w, "permission denied", http.StatusForbidden)
	case isAny(err, core.ErrNotFound, core.ErrAlarmRuleNotFound, core.ErrAlarmEventNotFound,
		core.ErrMiddlewareNotFound, core.ErrMiddlewarePatchNotFound, core.ErrScadaNotFound):
		http.Error(w, resource+" not found", http.StatusNotFound)
	case errors.Is(err, core.ErrMiddlewareInvalid):
		http.Error(w, err.Error(), http.StatusBadRequest) // carries the validation detail the admin UI shows
	case isAny(err, core.ErrInvalid, core.ErrAlarmRuleInvalid, core.ErrEventLogbookInvalid, core.ErrReportInvalid):
		http.Error(w, "invalid "+resource, http.StatusBadRequest)
	case isAny(err, core.ErrDashboardVersionConflict, core.ErrScadaVersionConflict):
		http.Error(w, resource+" changed; reload and try again", http.StatusConflict)
	case isAny(err, core.ErrConflict, core.ErrMiddlewareConflict, core.ErrScadaConflict):
		http.Error(w, resource+" already exists", http.StatusConflict)
	case errors.Is(err, core.ErrMiddlewareOffline):
		http.Error(w, "middleware gateway is offline", http.StatusServiceUnavailable)
	case errors.Is(err, core.ErrMiddlewareCommandNAK):
		writeJSON(w, http.StatusGatewayTimeout, map[string]any{
			"code": "MIDDLEWARE_COMMAND_FAILED", "phase": "stage", "retryable": true,
			"message": "Middleware ไม่สามารถทำคำสั่ง update ได้", "detail": err.Error(),
		})
	default:
		log.Printf("%s request failed: %v", resource, err)
		http.Error(w, "internal server error", http.StatusInternalServerError)
	}
	return true
}

func isAny(err error, targets ...error) bool {
	for _, target := range targets {
		if errors.Is(err, target) {
			return true
		}
	}
	return false
}
