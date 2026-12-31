ALTER TABLE channels
    ADD COLUMN pending_multiplier_bps INTEGER,
    ADD COLUMN multiplier_effective_at TIMESTAMPTZ,
    ADD CONSTRAINT channels_pending_multiplier_check
        CHECK (pending_multiplier_bps BETWEEN 10 AND 50000),
    ADD CONSTRAINT channels_pending_multiplier_pair
        CHECK ((pending_multiplier_bps IS NULL) = (multiplier_effective_at IS NULL));

COMMENT ON COLUMN channels.pending_multiplier_bps IS '商户提交的新倍率（基点），到 multiplier_effective_at 后对渠道下全部报价生效；为空表示没有调价';
COMMENT ON COLUMN channels.multiplier_effective_at IS '新倍率的生效时间；早于当前时间表示已生效，下次编辑渠道时写回 listings.multiplier_bps 并清空';

CREATE FUNCTION effective_multiplier_bps(listing_bps INTEGER, pending_bps INTEGER, effective_at TIMESTAMPTZ)
RETURNS INTEGER
LANGUAGE sql STABLE
AS $$ SELECT CASE WHEN effective_at <= now() THEN pending_bps ELSE listing_bps END $$;

COMMENT ON FUNCTION effective_multiplier_bps(INTEGER, INTEGER, TIMESTAMPTZ) IS '报价当前实际生效的倍率：渠道调价到点后取新倍率，否则取报价自身倍率';
