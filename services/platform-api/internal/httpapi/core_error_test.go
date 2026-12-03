package httpapi

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"ygate/platform-api/internal/core"
)

func TestWriteCoreErrorMapsEveryCoreErrorOnce(t *testing.T) {
	cases := []struct {
		err    error
		status int
	}{
		{core.ErrForbidden, http.StatusForbidden},
		{core.ErrScadaNotFound, http.StatusNotFound},
		{core.ErrAlarmRuleInvalid, http.StatusBadRequest},
		// The update-device handler used to have no conflict case: a duplicate came back 500.
		{fmt.Errorf("update device: %w", core.ErrConflict), http.StatusConflict},
		{core.ErrDashboardVersionConflict, http.StatusConflict},
		{core.ErrMiddlewareOffline, http.StatusServiceUnavailable},
		{core.ErrMiddlewareCommandNAK, http.StatusGatewayTimeout},
		{errors.New("boom"), http.StatusInternalServerError},
	}
	for _, tc := range cases {
		recorder := httptest.NewRecorder()
		if !writeCoreError(recorder, tc.err, "device") {
			t.Fatalf("%v: wrote nothing", tc.err)
		}
		if recorder.Code != tc.status {
			t.Errorf("%v: status %d, want %d", tc.err, recorder.Code, tc.status)
		}
	}
	if writeCoreError(httptest.NewRecorder(), nil, "device") {
		t.Fatal("nil error must not write a response")
	}
}
