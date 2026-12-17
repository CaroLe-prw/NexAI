ALTER TABLE listings DROP CONSTRAINT IF EXISTS listings_multiplier_bps_check;
ALTER TABLE listings ADD CONSTRAINT listings_multiplier_bps_check CHECK (multiplier_bps BETWEEN 10 AND 50000);

COMMENT ON COLUMN listings.multiplier_bps IS '价格倍率（基点），范围 10~50000 即 0.001x~5.00x。用户实付 = 基准价 × 倍率';
