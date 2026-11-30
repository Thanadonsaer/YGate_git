-- Energy flow topology for the Site Dashboard.
--
-- Telemetry points are generic register keys, so nothing in the device
-- registry says which reading is "PV output" or "grid import". Rather than
-- guess from device types (genesis-DESIGN.md: never infer a connection), each
-- plant stores an explicit binding: which device/point feeds which node and
-- which sign convention that meter uses. No row = flow not configured yet;
-- the dashboard says so instead of drawing a made-up diagram.
CREATE TABLE plant.energy_flow (
    plant_id   uuid PRIMARY KEY REFERENCES plant.plant (id) ON DELETE CASCADE,
    config     jsonb NOT NULL,
    updated_by uuid,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT energy_flow_config_object CHECK (jsonb_typeof(config) = 'object')
);
