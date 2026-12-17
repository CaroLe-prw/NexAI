ALTER TABLE listings
    ADD COLUMN ban_reason TEXT,
    ADD COLUMN banned_by  UUID REFERENCES users (id),
    ADD COLUMN banned_at  TIMESTAMPTZ;

COMMENT ON COLUMN listings.ban_reason IS '平台强制下架原因，status = banned 时有值，解除后清空';
COMMENT ON COLUMN listings.banned_by  IS '执行强制下架的管理员 ID';
COMMENT ON COLUMN listings.banned_at  IS '强制下架时间';

CREATE INDEX usage_logs_listing_time_idx ON usage_logs (listing_id, created_at DESC);
