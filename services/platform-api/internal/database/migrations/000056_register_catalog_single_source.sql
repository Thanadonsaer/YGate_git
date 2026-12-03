-- Model-level register metadata has one home: plant.register_profile_address,
-- reached through device_model.register_profile_id.
--
-- Before this, scale/offset/enabled were read from the legacy
-- plant.device_model_register_metadata (mapped_data_items) while labels,
-- register alarms and the Middleware config push read the profile -- so a
-- scale edited on the Register Profile page never changed the values shown,
-- and a model assigned another profile kept decoding with its old rows.
-- Every Go read and write moves to the profile in the same release; the
-- legacy table stays (unread, unwritten) so a rollback still finds it.

-- 1. Carry over legacy rows the model's profile never received (the old
--    dual write committed the legacy row first, then the profile row in a
--    second transaction). Where both exist the profile wins: it is what the
--    Register Metadata page has been showing and editing.
INSERT INTO plant.register_profile_address (
    id, organization_id, profile_id, address_key, display_name, unit, data_type,
    scale, value_offset, decimals, is_enabled, notes, modbus_function_code,
    modbus_register, modbus_word_order, modbus_data_type
)
SELECT (md5(random()::text || clock_timestamp()::text || legacy.id::text))::uuid,
       legacy.organization_id, model.register_profile_id, legacy.address_key,
       legacy.display_name, legacy.unit, legacy.data_type, legacy.scale,
       legacy.value_offset, legacy.decimals, legacy.is_enabled, legacy.notes,
       legacy.modbus_function_code, legacy.modbus_register,
       legacy.modbus_word_order, legacy.modbus_data_type
FROM plant.device_model_register_metadata legacy
JOIN plant.device_model model
  ON model.organization_id = legacy.organization_id AND model.id = legacy.device_model_id
ON CONFLICT (organization_id, profile_id, address_key) DO NOTHING;

COMMENT ON TABLE plant.device_model_register_metadata IS
    'Deprecated by 000056: neither read nor written. Model register metadata lives in plant.register_profile_address.';

-- 2. Decode scale/offset/enabled from the model's profile. A per-device
--    override (plant.device_register_metadata) still wins.
CREATE OR REPLACE FUNCTION telemetry.mapped_data_items(
    p_organization_id uuid,
    p_plant_id uuid,
    p_device_id uuid,
    p_device_model_id uuid,
    p_register_address_map jsonb
) RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    SELECT COALESCE(
        jsonb_object_agg(
            item.key,
            item.value::double precision * COALESCE(metadata.scale, 1) + COALESCE(metadata.value_offset, 0)
        ) FILTER (WHERE COALESCE(metadata.is_enabled, true)),
        '{}'::jsonb
    )
    FROM jsonb_each_text(p_register_address_map) item
    LEFT JOIN LATERAL (
        SELECT scale, value_offset, is_enabled
        FROM (
            SELECT scale, value_offset, is_enabled, 2 AS priority
            FROM plant.device_register_metadata
            WHERE organization_id = p_organization_id
              AND plant_id = p_plant_id
              AND device_id = p_device_id
              AND (address_key = item.key OR address_key = concat('reg', item.key))
            UNION ALL
            SELECT address.scale, address.value_offset, address.is_enabled, 1 AS priority
            FROM plant.device_model model
            JOIN plant.register_profile_address address
              ON address.organization_id = model.organization_id
             AND address.profile_id = model.register_profile_id
            WHERE model.organization_id = p_organization_id
              AND model.id = p_device_model_id
              AND (address.address_key = item.key OR address.address_key = concat('reg', item.key))
        ) configured
        ORDER BY priority DESC
        LIMIT 1
    ) metadata ON true
$$;

-- 3. Labels: same rule as core.ResolveRegister (pinned by
--    register_resolver_integration_test.go). ONE_HOT bitmasks are a single
--    status, so only the lowest set bit with a mapping is shown;
--    INDEPENDENT_FLAGS lists every set bit.
CREATE OR REPLACE FUNCTION telemetry.display_data_items(
    p_organization_id uuid,
    p_device_model_id uuid,
    p_register_address_map jsonb
) RETURNS jsonb
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
    SELECT COALESCE(jsonb_object_agg(item.key, labels.display_value) FILTER (WHERE labels.display_value IS NOT NULL), '{}'::jsonb)
    FROM jsonb_each_text(p_register_address_map) item
    LEFT JOIN plant.device_model dm ON dm.organization_id = p_organization_id AND dm.id = p_device_model_id
    LEFT JOIN plant.register_profile_address address
      ON address.organization_id = p_organization_id
     AND address.profile_id = dm.register_profile_id
     AND (address.address_key = item.key OR address.address_key = concat('reg', item.key))
    LEFT JOIN LATERAL (
        SELECT CASE
            WHEN address.mapping_mode = 'EXACT' THEN (
                SELECT NULLIF(btrim(mapping.display_value), '')
                FROM plant.register_value_mapping mapping
                WHERE mapping.organization_id = address.organization_id
                  AND mapping.profile_address_id = address.id
                  AND mapping.match_value = round(item.value::numeric)::bigint
                ORDER BY mapping.sort_order, mapping.id
                LIMIT 1
            )
            WHEN address.mapping_mode = 'BITMASK' THEN (
                SELECT NULLIF(string_agg(set_bits.display_value, ', ' ORDER BY set_bits.bit_index), '')
                FROM (
                    SELECT mapping.display_value, mapping.bit_index
                    FROM plant.register_value_mapping mapping
                    WHERE mapping.organization_id = address.organization_id
                      AND mapping.profile_address_id = address.id
                      AND mapping.bit_index IS NOT NULL
                      AND item.value::numeric >= 0
                      AND round(item.value::numeric)::bigint & (1::bigint << mapping.bit_index) <> 0
                    ORDER BY mapping.bit_index
                    LIMIT CASE WHEN address.bit_interpretation = 'ONE_HOT' THEN 1 END
                ) set_bits
            )
        END AS display_value
    ) labels ON true
$$;
