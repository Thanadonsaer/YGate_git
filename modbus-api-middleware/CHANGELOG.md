# Changelog

## v0.2.8

- Fixed online patch update failing on ARMv7 Linux Gateways: the release zip declared arch `armv7` while the running binary reports GOARCH `arm`, so every stage was rejected with `manifest target mismatch`.
- Accepted the release arch labels (`armv7`/`armv7l`/`armhf`, `aarch64`, `x86_64`, `mipsel`) as their GOARCH equivalents when validating a patch manifest.
- Stamped GOARCH `arm` into the ARMv7 patch manifest in `build-all.bat`, so a freshly built zip also stages on Gateways still running the old middleware.
- Made the Linux apply script record its outcome in `updates/run/last-result.txt` like the Windows one already did -- a failed `install` (read-only `/opt`, disk full, wrong owner) previously left the service back up on its old binary with the error nowhere.
- Fell back to `setsid` when `systemd-run` fails instead of reporting a successful Apply that never ran.
- Fixed Gateways going Offline for long stretches on slow or unstable internet:
  - Every realtime write now times out after 2 minutes, so a link that dies mid-write reconnects instead of hanging until TCP gives up (~15 min).
  - Reconnect backoff is capped at 32s (was up to 256s) and the dial allows 30s for TCP+TLS on a slow link.
  - `telemetry.drain` honours a `maxBytes` cap from the Platform and reports `more`, so a backlog moves in frames the uplink can finish instead of one oversized batch that times out and is re-sent forever. Older Platforms send no cap and get the old behaviour.
- A pushed config now applies its topology and gateway settings (send interval, API polling, idle heartbeat) together, in one SQLite transaction / one file-store save: a push is applied whole or acked `FAILED`, never half.
- RUT906/MIPS: a pushed config that fails validation is now acked `FAILED`. The file store recorded the failure but returned success, so the Platform marked a rejected push as applied while the old config stayed in place.
- The MIPS file store now builds and is tested on every arch: one contract test suite runs against both the SQLite and the file store in a normal `go test`, so the RUT906 build can no longer drift silently.
- RUT906/MIPS: gateway settings get the same caps and trimming as SQLite; the state file keeps only the last 200 delivered rows and poll logs and the last 20 pushed configs, and is written compact, instead of rewriting 30 days of history on every poll.
- SQLite: a telemetry ack marks all its rows in one transaction instead of one commit per row.

## v0.2.7

- Fixed RUT906/MIPS build silently failing to read Inverter data over Modbus TCP after a central config push, showing an empty API Send Log.
- Root cause: the MIPS file-store's `ApplyConfigSnapshot` skipped the normalize/validate steps the SQLite build always runs on a pushed config, so a Connection sent with only the legacy `slaveId` field kept `unitId` at 0 -- the Modbus broadcast address, which a real device never answers a read on.
- Made the MIPS store normalize and validate a pushed snapshot the same way SQLite does, and reject it atomically (leaving the last good config in place) on any invalid entry, instead of storing it as-is.

## v0.2.6

- Restored the required Device Model selector in the add/edit Device dialog.
- Kept Device Model creation in Register Metadata instead of nesting it in the Device dialog.
- Added an embedded-page regression test for active dialog fields hidden by HTML comments.
- Preserved runtime `middleware.db` and `license.json` files during release builds.

## v0.2.5

- Opened an interactive Windows Service Manager when launching the EXE without arguments.
- Added menu actions for install/update, status, start, stop, restart and uninstall.
- Added menu actions for opening the Web UI, showing the machine ID and activating a license.
- Kept port 8081 closed until the user installs/starts the Service or explicitly uses `-run`.

## v0.2.4

- Added `-service install|status|start|stop|restart|uninstall` to the Middleware EXE.
- Prevented no-argument console launches from opening SQLite or port 8081.
- Required explicit `-run` or `-gui` for console web-server mode.
- Kept Windows Service startup unchanged after a completed installation.

## v0.2.3

- Removed Windows Service lifecycle controls and license activation from the web UI.
- Returned `404` for the retired `/service` and `/api/service/*` routes.
- Kept service installation, control, and license activation in the Terminal.

## v0.2.2

- Guarded optional UI elements before updating their HTML.
- Kept patch uploads in staged state when Middleware is not running as a service.
- Applied and restarted automatically only when service mode is available.

## v0.2.1

- Fixed Windows Service patch apply by waiting for the service to stop before replacing the binary.
- Made the web patch upload confirm once, then apply and restart automatically without a UAC prompt.
- Added an updater result file and automatic service restart attempt when an update fails.

## v0.2.0

- Replaced Middleware canonical `dataItemMap` output with raw `registerAddressMap`.
- Added schema version `2.0` delivery to `/api/v2/ingestion/register-readings`.
- Removed canonical-key and unit normalization from the polling path.
- Kept legacy Address Configuration columns only for SQLite/config import compatibility.

## v0.1.1

- Added web `Update Patch` menu for staged feature update ZIP upload.
- Added update manifest validation for app, version, OS/arch and SHA256.
- Added patch upload/apply/rollback endpoints; update actions are gated by service/systemd mode and license activation.
- Added update patch ZIP artifacts in `build\release` without `middleware.db`.
- Added Plant delete cascade for devices/connections, API log clear/export, and Live Monitor session log export from prior feature patch work.

