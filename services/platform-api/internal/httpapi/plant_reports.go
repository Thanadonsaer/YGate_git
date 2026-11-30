package httpapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"time"

	"ygate/platform-api/internal/auth"
	"ygate/platform-api/internal/core"
)

// The JasperReports engine (services/report-service) listens on loopback only;
// platform-api authorizes, computes every number, and forwards the layout job.
func reportServiceURL() string {
	if url := os.Getenv("PLATFORM_REPORT_SERVICE_URL"); url != "" {
		return url
	}
	return "http://127.0.0.1:44443"
}

var reportClient = &http.Client{Timeout: 90 * time.Second}

func writePlantReportError(w http.ResponseWriter, err error) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, core.ErrInvalid):
		http.Error(w, "invalid month, timezone or tariff", http.StatusBadRequest)
	case errors.Is(err, core.ErrNotFound), errors.Is(err, core.ErrForbidden):
		http.Error(w, "plant not found", http.StatusNotFound)
	default:
		log.Printf("plant report failed: %v", err)
		http.Error(w, "internal server error", http.StatusInternalServerError)
	}
	return true
}

func getTariffHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		tariff, err := service.PlantTariff(r.Context(), principal, r.PathValue("plantId"))
		if !writePlantReportError(w, err) {
			writeJSON(w, http.StatusOK, tariff)
		}
	}
}

func updateTariffHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		var input core.Tariff
		if !decodeJSON(w, r, &input, 8<<10) {
			return
		}
		tariff, err := service.UpdatePlantTariff(r.Context(), principal, r.PathValue("plantId"), input, remoteIP(r.RemoteAddr))
		if !writePlantReportError(w, err) {
			writeJSON(w, http.StatusOK, tariff)
		}
	}
}

func monthlyReportHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		report, err := service.PlantMonthlyReport(r.Context(), principal, r.PathValue("plantId"), r.URL.Query().Get("month"), portfolioTimezone(r), time.Now())
		if !writePlantReportError(w, err) {
			writeJSON(w, http.StatusOK, report)
		}
	}
}

// GET .../monthly-report/{kind}?month=YYYY-MM&format=pdf|xlsx, kind = billing | production.
func renderMonthlyReportHandler(service *core.Service) func(http.ResponseWriter, *http.Request, auth.Principal) {
	contentTypes := map[string]string{
		"pdf":  "application/pdf",
		"xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	}
	return func(w http.ResponseWriter, r *http.Request, principal auth.Principal) {
		kind, format := r.PathValue("kind"), r.URL.Query().Get("format")
		if (kind != "billing" && kind != "production") || contentTypes[format] == "" {
			http.Error(w, "kind must be billing or production, format pdf or xlsx", http.StatusBadRequest)
			return
		}
		report, err := service.PlantMonthlyReport(r.Context(), principal, r.PathValue("plantId"), r.URL.Query().Get("month"), portfolioTimezone(r), time.Now())
		if writePlantReportError(w, err) {
			return
		}
		body, _ := json.Marshal(map[string]any{"parameters": reportParameters(kind, report), "rows": report.Days})
		request, err := http.NewRequestWithContext(r.Context(), http.MethodPost, fmt.Sprintf("%s/render?template=%s&format=%s", reportServiceURL(), kind, format), bytes.NewReader(body))
		if err != nil {
			writePlantReportError(w, err)
			return
		}
		request.Header.Set("Content-Type", "application/json")
		response, err := reportClient.Do(request)
		if err != nil {
			log.Printf("report service unreachable: %v", err)
			http.Error(w, "report engine is not running", http.StatusServiceUnavailable)
			return
		}
		defer response.Body.Close()
		if response.StatusCode != http.StatusOK {
			detail, _ := io.ReadAll(io.LimitReader(response.Body, 2048))
			log.Printf("report service %d: %s", response.StatusCode, detail)
			http.Error(w, "report engine failed to render", http.StatusBadGateway)
			return
		}
		w.Header().Set("Content-Type", contentTypes[format])
		w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="ygate-%s-%s-%s.%s"`, kind, safeFilePart(report.PlantCode), report.Month, format))
		_, _ = io.Copy(w, response.Body)
	}
}

func safeFilePart(value string) string {
	out := []rune{}
	for _, r := range value {
		if r < 128 && (r == '-' || r == '_' || r >= '0' && r <= '9' || r >= 'A' && r <= 'Z' || r >= 'a' && r <= 'z') {
			out = append(out, r)
		}
	}
	if len(out) == 0 {
		return "plant"
	}
	return string(out)
}

// reportParameters flattens the report into the $P{...} names the .jrxml files use.
func reportParameters(kind string, report core.MonthlyReport) map[string]any {
	t := report.Tariff
	period, _ := time.Parse("2006-01", report.Month)
	params := map[string]any{
		"PlantName": report.PlantName, "PlantCode": report.PlantCode, "Period": period.Format("January 2006"), "Month": report.Month,
		"CapacityKw": report.CapacityKW, "TotalKwh": report.TotalKWh, "GeneratedAt": report.GeneratedAt.In(time.FixedZone("ICT", 7*3600)).Format("2006-01-02 15:04"),
		"Timezone": report.Timezone,
	}
	if kind == "billing" {
		tariffName := "Flat rate"
		if t.TOU {
			tariffName = "TOU (Mon-Fri 09:00-22:00 peak)"
		}
		for key, value := range map[string]any{
			"SellerName": t.SellerName, "BuyerName": t.BuyerName, "BuyerAddress": t.BuyerAddress, "ContractNo": t.ContractNo,
			"InvoiceNo": fmt.Sprintf("INV-%s-%s", safeFilePart(report.PlantCode), period.Format("200601")), "Currency": t.Currency, "TariffName": tariffName,
			"Tou": t.TOU, "RatePeak": t.RatePeak, "RateOffPeak": t.RateOffPeak, "FtRate": t.FtRate, "DiscountPct": t.DiscountPct, "VatPct": t.VatPct,
			"TotalPeak": report.PeakKWh, "TotalOffPeak": report.OffPeakKWh,
			"AmountPeak": report.AmountPeak, "AmountOffPeak": report.AmountOffPeak, "AmountFt": report.AmountFt, "Subtotal": report.Subtotal,
			"DiscountAmount": report.DiscountAmount, "NetAmount": report.NetAmount, "VatAmount": report.VatAmount, "GrandTotal": report.GrandTotal,
		} {
			params[key] = value
		}
		return params
	}
	var best core.BillingDay
	for _, day := range report.Days {
		if day.TotalKWh > best.TotalKWh {
			best = day
		}
	}
	params["MaxKw"] = report.MaxKW
	params["DaysWithData"] = report.DaysWithData
	params["DaysInMonth"] = len(report.Days)
	params["BestDay"] = best.Date
	params["BestDayKwh"] = best.TotalKWh
	if report.DaysWithData > 0 {
		params["AvgDailyKwh"] = report.TotalKWh / float64(report.DaysWithData)
	}
	if report.CapacityKW != nil && *report.CapacityKW > 0 {
		params["SpecificYield"] = report.TotalKWh / *report.CapacityKW
	}
	return params
}
