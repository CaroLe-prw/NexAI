ALTER TABLE channels
    ADD COLUMN breaker_tripped_at TIMESTAMPTZ,
    ADD COLUMN breaker_reason     TEXT;

COMMENT ON COLUMN channels.breaker_tripped_at IS '自动熔断时间：探测成功率低于阈值时渠道被自动停用（status = disabled）并记录此时间；为空表示非熔断停用。商户重新启用后清空';
COMMENT ON COLUMN channels.breaker_reason     IS '自动熔断原因（首个失败详情，截断），商户重新启用后清空';
