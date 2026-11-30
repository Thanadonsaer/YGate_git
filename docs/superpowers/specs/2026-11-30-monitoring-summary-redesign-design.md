# Monitoring & Assets/Config Redesign — Portfolio Summary, Shared Scope, Rollups

Date: 2026-11-30 · Branch: `feat/genesis-redesign` · Visual reference: `apps/web/prototypes/portfolio-summary.prototype.html` (v3, approved)

## Goal

General users open the app and understand portfolio output and problems without picking anything. Deep analysis stays in Analytics. Every Monitoring page shares one plant scope with consistent defaults. Assets & Config follows setup order and shows what is still missing.

## Findings from live data (192.168.1.172, 2026-11-30)

- 18 plants, 10 reporting; 144 devices, 116 reporting; all PV inverters (Huawei 128, ABB 17, SMA 5, SolarEdge 4).
- `telemetry.raw_register_reading`: one jsonb row per device per ~5 min (~25k rows/day), 7-day retention.
- Useful registers exist: active power, daily yield, total yield, Pmax (rated kW), device status, fault code, alarm bits. ABB profiles have no enabled power/energy registers.
- `installed_dc_kw` / `installed_ac_kw` are null for every plant. `alarm_rule` and `alarm_event` are empty. Energy flow is configured for 2 plants.
- No server-side aggregates. Every KPI is computed in the browser from raw rows. Nothing identifies which register means "power" or "yield"; the client guesses by unit.
- Example result: yesterday 32.8 MWh, today 39.5 MWh. SURETEX specific yield is 52% of the portfolio median, which raw MWh does not reveal.

## Decisions

| # | Decision |
|---|---|
| Audience | Both: production KPIs (executives) plus problem signals (O&M) |
| Scope default | Last-used plant (URL `?plant=` + localStorage). With none: portfolio pages use All plants; single-plant pages use the plant with the highest yield today. Users with one plant get it auto-selected and the selector hidden |
| Other defaults | Device = All inverters (aggregate); metric = AC power for trends, daily yield for bars; range = Today on live pages, 7 days in Analytics |
| History | Hourly/daily rollups kept 2 years; raw stays 7 days |
| Rollup approach | SQL function + Go ticker (not TimescaleDB, not ingest-time counters) |
| Home layout | Layout A + map; ALARM moved to a topbar bell |

## Sub-projects (build order A → B, C in parallel, then D, E)

### A. Data foundation (platform-api)

1. **Register roles.** Migration adds `role text NULL` to `plant.register_profile_address` only (the single source since 000056), with CHECK on `AC_POWER | DAILY_YIELD | TOTAL_YIELD | RATED_POWER | DEVICE_STATUS | FAULT_CODE`, unique per (profile, role). A seed sets the Huawei SUN2000 roles (32080/32114/32106/30075/32089/32090). Other vendors get roles through the Device Models UI in D. Per-device overrides (`plant.device_register_metadata`, 0 rows today) are ignored by rollups.
2. **Rollup table.** `telemetry.device_hourly(device_id, plant_id, organization_id, hour_start, energy_kwh, power_avg_kw, power_max_kw, samples, fault_samples)`, PK (device_id, hour_start). Daily and plant totals are `GROUP BY` over this table at read time (~1M rows/year), so there is no plant_daily table.
3. **Energy per hour.** Use the per-sample delta of TOTAL_YIELD. If that is missing or the counter resets, use the delta of DAILY_YIELD within the day. If both are missing, integrate AC_POWER × dt. Negative deltas clamp to 0. Values are scaled with the profile's scale and offset and normalised to kW/kWh using the unit (W, Wh, MW, MWh).
4. **Capacity.** Use `installed_ac_kw` when set, otherwise the sum of the latest RATED_POWER per device. The response carries a `capacitySource: "installed" | "rated_power"` field.
5. **Job.** `telemetry.rollup_hours(from, to)` upserts idempotently. A Go ticker runs every 5 min (`PLATFORM_ROLLUP_INTERVAL`) next to the retention job. Each tick restarts from `max(hour_start) - 2h`, or from now − 8 days when the table is empty. That gives a backfill on the first deploy and a catch-up after downtime. Rollup retention is 2 years (`PLATFORM_ROLLUP_RETENTION`, default 730d).
6. **Endpoints** (RBAC: plant:read, org-scoped):
   - `GET /api/v1/portfolio/summary?tz=Asia/Bangkok` returns the KPIs (energy today/yesterday, live kW, peak kW plus time, specific yield, 7-day energy, plants/devices online), hourly power today vs yesterday, 7-day daily energy per plant, per-plant rows (devices, capacity, energy today, specific yield, 7-day series, status, lat/lng), and health signals.
   - `GET /api/v1/health-signals` returns bell items across every permitted plant. The bell component and the portfolio summary share this one source.

### Health signals (feed the 🔔 bell)

Signals are computed on read and not persisted in v1, so they cannot be acknowledged. Persisted `alarm_event` rows still appear and still support ack.

| Signal | Rule | Severity |
|---|---|---|
| Communication lost | No device of the plant received data in the last 30 min (danger). Some devices silent for more than 30 min (warning, grouped per plant) | danger / warning |
| Low performance | Plant specific yield today is below 60% of the portfolio median (danger) or below 80% (warning). Only evaluated after 10:00 local time, for plants with capacity | danger / warning |
| Inverter fault | Latest FAULT_CODE ≠ 0 | danger |
| Open alarm events | Count of uncleared `alarm_event` rows per plant | warning |

The badge shows the danger and warning count. Setup gaps are not alarms: they go to the D checklist.

### B. Portfolio Summary (`/`, replaces the current KPI and widget grid)

Rows: header with scope chips → 5 KPI cards → [power curve today vs yesterday 2fr | daily MWh 7 days stacked by top 4 plants + others 1fr] → [Leaflet map, bubble size = MWh today and colour = status 1fr | plant ranking by specific yield with 7-day sparkline 1.35fr]. Clicking a plant row or map bubble opens `/sites/{id}` and sets the scope. Each chart has a "วิเคราะห์ต่อ →" link to Analytics with the scope pre-filled. Live kW at night shows 0 plus today's peak. A KPI with no source shows "—" and is never estimated. The page polls every 60 s. The existing editable dashboard grid moves out of `/` (it stays reachable only if still needed; confirm during planning).

### C. Shared scope and defaults (web)

- One `useScope()` hook backed by URL search params (`plant`, `device`, `metric`, `range`), falling back to localStorage `ygate.scope`. It is a single module, and pages stop holding their own plant `useState`.
- A topbar plant selector is shown on Monitoring pages.
- Applies to Site Dashboard, Analytics, Alarms, SCADA, Reports, and GIS.
- The Analytics 30d preset is removed while raw retention is 7d. Ranges longer than 7d read from the rollups.

### D. Navigation and Assets & Config

- **Monitoring:** Portfolio Monitoring, Site Dashboard (new menu item that opens the last scope), Analytics, SCADA, Alarms & Event Logbook, Reports, GIS Asset Map.
- **Assets & Config (setup order):** Plant & Asset Manager (moved from Monitoring), Middleware Gateways, Device Models (with a Register roles tab), SCADA Builder.
- **Setup checklist** per plant, shown as % in the Plant Manager list and in a plant detail panel: gateway assigned · every device has a model · model has AC_POWER and a yield role · kWp filled · energy flow configured · at least 1 alarm rule. Each item deep-links to the page that fixes it.
- Menu labels stay as the English TOR names; all new UI text goes through `t()` with an EN entry.

### E. Page refinements (after A + C)

- **Site Dashboard:** new `GET /api/v1/plants/{id}/summary` (per-inverter rows from `device_hourly`), power curve, 7-day energy, and an inverter ranking by kWh/kW (Pmax), which flags underperforming inverters.
- **Analytics:** opens with scope plus defaults and never shows an empty "pick plant" state.
- **Reports:** an on-screen daily energy table preview (from rollups) before CSV export.

## Error handling

- A plant without capacity has `capacitySource: ""`. It is excluded from specific-yield ranking and the UI shows "kWp missing".
- A device whose model has no AC_POWER role contributes 0 kW and 0 kWh. The D checklist surfaces it.
- A rollup job failure is logged and retried on the next tick. Idempotent upserts make reruns safe.
- In the UI, each card has its own empty state and error state.

## Testing

- **Go:** unit tests for the energy calculation (counter delta, reset, fallbacks, clamping) and for the signal rules. An integration test runs a rollup over seeded raw rows and checks idempotency on a second run.
- **Web:** `useScope` default resolution tests (URL > localStorage > rules; single-plant user); i18n test coverage for new keys.
- **Manual:** compare `/portfolio/summary` against the SQL numbers captured in this spec for 2026-11-30.

## Out of scope

Persisted or acknowledgeable health signals, CO₂ and revenue KPIs, an irradiance-based performance ratio (no irradiance sensor data), TimescaleDB, and mobile-specific layouts beyond the responsive grid.
