# report-service

JasperReports 6.21 render engine for YGATE monthly reports (billing invoice and
production report, PDF or XLSX). platform-api authorizes the user, computes all
numbers (`internal/core/billing.go`) and POSTs them here; this service only lays
them out with the templates in `src/main/resources/reports/*.jrxml`.

- Build: `mvn -B package` (JDK 17+). Output: `target/report-service.jar` + `target/lib/`.
- Run: `java -jar target/report-service.jar` — listens on `REPORT_HTTP_ADDR` (default `127.0.0.1:44443`).
- platform-api finds it at `PLATFORM_REPORT_SERVICE_URL` (default `http://127.0.0.1:44443`).
- Health: `GET /healthz`. Render: `POST /render?template=billing|production&format=pdf|xlsx`
  with `{"parameters": {...}, "rows": [...]}`.
- Thai text uses Tahoma from `C:/Windows/Fonts` (see `src/main/resources/fonts/fonts.xml`);
  on Linux point it at any Thai TTF such as Sarabun.
- Edit templates in Jaspersoft Studio (6.x format) or by hand; they are compiled at startup.

`deploy/manual/build-release.ps1` builds and ships it when Maven and a JDK are on
the build machine, and pm2 starts it as `ygate-report-service`.
