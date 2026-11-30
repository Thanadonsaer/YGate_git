-- Per-plant electricity tariff for billing reports (JasperReports export).
-- Amounts are computed in platform-api from telemetry.device_hourly; the
-- report service only lays them out. Flat tariff: tou = false and rate_peak
-- is the single rate. TOU: Mon-Fri 09:00-22:00 local is peak, the rest
-- off-peak (Thai PEA/MEA TOU).
CREATE TABLE plant.tariff (
    plant_id        uuid PRIMARY KEY REFERENCES plant.plant (id) ON DELETE CASCADE,
    organization_id uuid NOT NULL,
    currency        text NOT NULL DEFAULT 'THB' CHECK (currency ~ '^[A-Z]{3}$'),
    tou             boolean NOT NULL DEFAULT false,
    rate_peak       numeric(12, 4) NOT NULL DEFAULT 0 CHECK (rate_peak >= 0),
    rate_offpeak    numeric(12, 4) NOT NULL DEFAULT 0 CHECK (rate_offpeak >= 0),
    ft_rate         numeric(12, 4) NOT NULL DEFAULT 0,
    discount_pct    numeric(5, 2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
    vat_pct         numeric(5, 2) NOT NULL DEFAULT 7 CHECK (vat_pct BETWEEN 0 AND 100),
    seller_name     text NOT NULL DEFAULT '',
    buyer_name      text NOT NULL DEFAULT '',
    buyer_address   text NOT NULL DEFAULT '',
    contract_no     text NOT NULL DEFAULT '',
    updated_by      uuid,
    updated_at      timestamptz NOT NULL DEFAULT now()
);
