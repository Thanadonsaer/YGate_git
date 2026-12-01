-- Huawei SUN2000 inverter alarm bits (Solar Inverter Modbus Interface
-- Definitions, Issue 02, section 5.1): Alarm 1/2/3 are U16 bitfields at
-- 32008/32009/32010, each bit an independent alarm.
--
-- Applies to every Register Profile used by a Huawei SUN2000 Device Model:
--   1. add reg32008..reg32010 where the profile lacks them (so they are polled);
--   2. turn them into INDEPENDENT_FLAGS bitmask alarm addresses, unless an
--      admin already gave the address EXACT value mappings;
--   3. add the 46 bit mappings; a bit the admin already mapped is kept.
-- Severity: Huawei Major -> critical, Minor -> warning, Warning -> info.

CREATE TEMP TABLE huawei_alarm_bit (register integer, bit integer, display_value text, severity text) ON COMMIT DROP;
INSERT INTO huawei_alarm_bit VALUES
    (32008,  0, 'High String Input Voltage (2001)', 'critical'),
    (32008,  1, 'DC Arc Fault (2002)', 'critical'),
    (32008,  2, 'String Reverse Connection (2011)', 'critical'),
    (32008,  3, 'String Current Backfeed (2012)', 'info'),
    (32008,  4, 'Abnormal String Power (2013)', 'info'),
    (32008,  5, 'AFCI Self-Check Fail. (2021)', 'critical'),
    (32008,  6, 'Phase Wire Short-Circuited to PE (2031)', 'critical'),
    (32008,  7, 'Grid Loss (2032)', 'critical'),
    (32008,  8, 'Grid Undervoltage (2033)', 'critical'),
    (32008,  9, 'Grid Overvoltage (2034)', 'critical'),
    (32008, 10, 'Grid Volt. Imbalance (2035)', 'critical'),
    (32008, 11, 'Grid Overfrequency (2036)', 'critical'),
    (32008, 12, 'Grid Underfrequency (2037)', 'critical'),
    (32008, 13, 'Unstable Grid Frequency (2038)', 'critical'),
    (32008, 14, 'Output Overcurrent (2039)', 'critical'),
    (32008, 15, 'Output DC Component Overhigh (2040)', 'critical'),
    (32009,  0, 'Abnormal Residual Current (2051)', 'critical'),
    (32009,  1, 'Abnormal Grounding (2061)', 'critical'),
    (32009,  2, 'Low Insulation Resistance (2062)', 'critical'),
    (32009,  3, 'Overtemperature (2063)', 'warning'),
    (32009,  4, 'Device Fault (2064)', 'critical'),
    (32009,  5, 'Upgrade Failed or Version Mismatch (2065)', 'warning'),
    (32009,  6, 'License Expired (2066)', 'info'),
    (32009,  7, 'Faulty Monitoring Unit (61440)', 'warning'),
    (32009,  8, 'Faulty Power Collector (2067)', 'critical'),
    (32009,  9, 'Battery Abnormal (2068)', 'warning'),
    (32009, 10, 'Active Islanding (2070)', 'critical'),
    (32009, 11, 'Passive Islanding (2071)', 'critical'),
    (32009, 12, 'Transient AC Overvoltage (2072)', 'critical'),
    (32009, 13, 'Peripheral Port Short Circuit (2075)', 'info'),
    (32009, 14, 'Churn Output Overload (2077)', 'critical'),
    (32009, 15, 'Abnormal PV Module Configuration (2080)', 'critical'),
    (32010,  0, 'Optimizer Fault (2081)', 'info'),
    (32010,  1, 'Built-in PID Operation Abnormal (2085)', 'warning'),
    (32010,  2, 'High Input String Voltage to Ground (2014)', 'critical'),
    (32010,  3, 'External Fan Abnormal (2086)', 'critical'),
    (32010,  4, 'Battery Reverse Connection (2069)', 'critical'),
    (32010,  5, 'On-grid/Off-grid Controller Abnormal (2082)', 'critical'),
    (32010,  6, 'PV String Loss (2015)', 'info'),
    (32010,  7, 'Internal Fan Abnormal (2087)', 'critical'),
    (32010,  8, 'DC Protection Unit Abnormal (2088)', 'critical'),
    (32010,  9, 'EL Unit Abnormal (2089)', 'warning'),
    (32010, 10, 'Active Adjustment Instruction Abnormal (2090)', 'critical'),
    (32010, 11, 'Reactive Adjustment Instruction Abnormal (2091)', 'critical'),
    (32010, 12, 'CT Wiring Abnormal (2092)', 'critical'),
    (32010, 13, 'DC Arc Fault, Clear Manually (2003)', 'critical');

CREATE TEMP TABLE huawei_alarm_profile ON COMMIT DROP AS
SELECT DISTINCT model.organization_id, model.register_profile_id AS profile_id
FROM plant.device_model model
WHERE model.manufacturer ILIKE 'huawei%' AND model.model ILIKE 'SUN2000%';

INSERT INTO plant.register_profile_address (
    id, organization_id, profile_id, address_key, display_name, unit, data_type,
    scale, value_offset, decimals, notes, modbus_function_code, modbus_register,
    modbus_data_type, is_alarm, mapping_mode, bit_interpretation
)
SELECT gen_random_uuid(), profile.organization_id, profile.profile_id,
       'reg' || reg.register, 'Alarm ' || (reg.register - 32007), '', 'number',
       1, 0, 0, 'Huawei alarm bitfield, Modbus Interface Definitions 5.1', 3, reg.register,
       'U16', true, 'BITMASK', 'INDEPENDENT_FLAGS'
FROM huawei_alarm_profile profile
CROSS JOIN (VALUES (32008), (32009), (32010)) reg(register)
ON CONFLICT (organization_id, profile_id, address_key) DO NOTHING;

UPDATE plant.register_profile_address address
SET is_alarm = true, mapping_mode = 'BITMASK', bit_interpretation = 'INDEPENDENT_FLAGS',
    scale = 1, value_offset = 0, updated_at = now()
FROM huawei_alarm_profile profile
WHERE address.organization_id = profile.organization_id
  AND address.profile_id = profile.profile_id
  AND address.address_key IN ('reg32008', 'reg32009', 'reg32010')
  AND NOT EXISTS (
      SELECT 1 FROM plant.register_value_mapping mapping
      WHERE mapping.organization_id = address.organization_id
        AND mapping.profile_address_id = address.id
        AND mapping.match_value IS NOT NULL
  );

INSERT INTO plant.register_value_mapping (
    id, organization_id, profile_address_id, bit_index, display_value, severity, sort_order
)
SELECT gen_random_uuid(), address.organization_id, address.id, bit.bit, bit.display_value, bit.severity, bit.bit
FROM huawei_alarm_profile profile
JOIN plant.register_profile_address address
  ON address.organization_id = profile.organization_id AND address.profile_id = profile.profile_id
JOIN huawei_alarm_bit bit ON address.address_key = 'reg' || bit.register
WHERE address.mapping_mode = 'BITMASK'
ON CONFLICT (organization_id, profile_address_id, bit_index) WHERE bit_index IS NOT NULL DO NOTHING;
