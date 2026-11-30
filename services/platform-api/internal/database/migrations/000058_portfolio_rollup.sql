-- Portfolio rollups (spec 2026-11-30-monitoring-summary-redesign-design.md, A).
--
-- Register keys are vendor addresses, so nothing said which reading is "AC
-- power" or "energy yield"; the web client guessed from units. A role on the
-- profile address names it once per profile, and every model sharing the
-- profile inherits it.

-- 1. Register roles.
ALTER TABLE plant.register_profile_address
    ADD COLUMN role text,
    ADD CONSTRAINT register_profile_address_role_check CHECK (
        role IN ('AC_POWER', 'DAILY_YIELD', 'TOTAL_YIELD', 'RATED_POWER', 'DEVICE_STATUS', 'FAULT_CODE')
    );

CREATE UNIQUE INDEX register_profile_address_role_unique
    ON plant.register_profile_address (organization_id, profile_id, role)
    WHERE role IS NOT NULL;

-- Huawei SUN2000 Modbus interface definitions (every Huawei model in the
-- field shares one profile). Other vendors are set from the Device Models UI.
UPDATE plant.register_profile_address address
SET role = seed.role
FROM plant.register_profile profile,
     (VALUES ('reg32080', 'AC_POWER'), ('reg32114', 'DAILY_YIELD'), ('reg32106', 'TOTAL_YIELD'),
             ('reg30075', 'RATED_POWER'), ('reg32089', 'DEVICE_STATUS'), ('reg32090', 'FAULT_CODE')
     ) AS seed(address_key, role)
WHERE profile.organization_id = address.organization_id
  AND profile.id = address.profile_id
  AND (profile.manufacturer ILIKE 'huawei%' OR profile.name ILIKE 'huawei%')
  AND address.address_key = seed.address_key;

-- 2. Value helpers. role_value mirrors mapped_data_items' key rule (raw key
--    or 'reg' + raw key) and returns NULL for non-numeric payloads instead of
--    failing the whole rollup.
CREATE FUNCTION telemetry.kilo_factor(p_unit text) RETURNS double precision
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT (CASE btrim(p_unit)
        WHEN 'W' THEN 0.001 WHEN 'Wh' THEN 0.001
        WHEN 'MW' THEN 1000 WHEN 'MWh' THEN 1000
        ELSE 1 END)::double precision
$$;

CREATE FUNCTION telemetry.role_value(
    p_map jsonb, p_address_key text, p_scale double precision, p_offset double precision, p_unit text
) RETURNS double precision
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT (raw.v::double precision * p_scale + p_offset) * telemetry.kilo_factor(p_unit)
    FROM (SELECT COALESCE(p_map ->> p_address_key, p_map ->> regexp_replace(p_address_key, '^reg', '')) AS v) raw
    WHERE raw.v ~ '^-?[0-9]+(\.[0-9]+)?([eE][-+]?[0-9]+)?$'
$$;

-- ponytail: per-device overrides (plant.device_register_metadata) are ignored
-- here -- 0 rows in production. Join them in if a site starts using them.
CREATE VIEW telemetry.device_role_key AS
SELECT device.organization_id, device.plant_id, device.id AS device_id, address.role,
       address.address_key, address.scale, address.value_offset, address.unit
FROM plant.device device
JOIN plant.device_model model
  ON model.organization_id = device.organization_id AND model.id = device.device_model_id
JOIN plant.register_profile_address address
  ON address.organization_id = model.organization_id AND address.profile_id = model.register_profile_id
WHERE address.role IS NOT NULL AND address.is_enabled;

-- 3. Hourly rollup, kept far longer than raw telemetry (PLATFORM_ROLLUP_RETENTION).
CREATE TABLE telemetry.device_hourly (
    device_id       uuid NOT NULL REFERENCES plant.device (id) ON DELETE CASCADE,
    hour_start      timestamptz NOT NULL,
    organization_id uuid NOT NULL,
    plant_id        uuid NOT NULL,
    energy_kwh      double precision NOT NULL DEFAULT 0,
    power_avg_kw    double precision,
    power_max_kw    double precision,
    samples         integer NOT NULL,
    fault_samples   integer NOT NULL DEFAULT 0,
    PRIMARY KEY (device_id, hour_start)
);

CREATE INDEX device_hourly_plant_hour ON telemetry.device_hourly (organization_id, plant_id, hour_start DESC);

-- Recomputes every whole hour touching [p_from, p_to) and upserts it, so a
-- rerun over the same window is a no-op. Energy per sample, first match wins:
--   TOTAL_YIELD delta (a counter reset clamps to 0)
--   DAILY_YIELD delta (a midnight reset counts the new value)
--   AC_POWER x dt when the gap is <= 15 min
-- One hour before p_from is read only to give the first sample a predecessor.
CREATE FUNCTION telemetry.rollup_hours(p_from timestamptz, p_to timestamptz) RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
    v_from timestamptz := date_trunc('hour', p_from);
    v_rows integer;
BEGIN
    WITH samples AS (
        SELECT raw.organization_id, raw.plant_id, raw.device_id, raw.observed_at,
               max(telemetry.role_value(raw.register_address_map, key.address_key, key.scale, key.value_offset, key.unit))
                   FILTER (WHERE key.role = 'AC_POWER') AS power_kw,
               max(telemetry.role_value(raw.register_address_map, key.address_key, key.scale, key.value_offset, key.unit))
                   FILTER (WHERE key.role = 'DAILY_YIELD') AS daily_kwh,
               max(telemetry.role_value(raw.register_address_map, key.address_key, key.scale, key.value_offset, key.unit))
                   FILTER (WHERE key.role = 'TOTAL_YIELD') AS total_kwh,
               max(telemetry.role_value(raw.register_address_map, key.address_key, key.scale, key.value_offset, key.unit))
                   FILTER (WHERE key.role = 'FAULT_CODE') AS fault
        FROM telemetry.raw_register_reading raw
        JOIN telemetry.device_role_key key
          ON key.organization_id = raw.organization_id AND key.device_id = raw.device_id
        WHERE raw.observed_at >= v_from - interval '1 hour'
          AND raw.observed_at < p_to
        GROUP BY raw.organization_id, raw.plant_id, raw.device_id, raw.observed_at
    ), deltas AS (
        SELECT samples.*,
               lag(observed_at) OVER w AS prev_at,
               lag(total_kwh) OVER w AS prev_total,
               lag(daily_kwh) OVER w AS prev_daily
        FROM samples
        WINDOW w AS (PARTITION BY device_id ORDER BY observed_at)
    ), energy AS (
        SELECT deltas.*,
               date_trunc('hour', observed_at) AS hour_start,
               CASE
                   WHEN total_kwh IS NOT NULL AND prev_total IS NOT NULL
                       THEN greatest(total_kwh - prev_total, 0)
                   WHEN daily_kwh IS NOT NULL AND prev_daily IS NOT NULL
                       THEN CASE WHEN daily_kwh >= prev_daily THEN daily_kwh - prev_daily ELSE daily_kwh END
                   WHEN power_kw IS NOT NULL AND prev_at IS NOT NULL AND observed_at - prev_at <= interval '15 minutes'
                       THEN greatest(power_kw, 0) * extract(epoch FROM observed_at - prev_at) / 3600
                   ELSE 0
               END AS energy_kwh
        FROM deltas
    )
    INSERT INTO telemetry.device_hourly AS hourly (
        device_id, hour_start, organization_id, plant_id,
        energy_kwh, power_avg_kw, power_max_kw, samples, fault_samples
    )
    SELECT device_id, hour_start, organization_id, plant_id,
           sum(energy_kwh), avg(power_kw), max(power_kw), count(*)::integer,
           (count(*) FILTER (WHERE fault IS NOT NULL AND fault <> 0))::integer
    FROM energy
    WHERE observed_at >= v_from
    GROUP BY device_id, hour_start, organization_id, plant_id
    ON CONFLICT (device_id, hour_start) DO UPDATE SET
        organization_id = EXCLUDED.organization_id,
        plant_id        = EXCLUDED.plant_id,
        energy_kwh      = EXCLUDED.energy_kwh,
        power_avg_kw    = EXCLUDED.power_avg_kw,
        power_max_kw    = EXCLUDED.power_max_kw,
        samples         = EXCLUDED.samples,
        fault_samples   = EXCLUDED.fault_samples;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN v_rows;
END
$$;
