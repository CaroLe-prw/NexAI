ALTER TABLE usage_logs
    ADD COLUMN input_price_micros          BIGINT,
    ADD COLUMN output_price_micros         BIGINT,
    ADD COLUMN cache_read_price_micros     BIGINT,
    ADD COLUMN cache_write_5m_price_micros BIGINT,
    ADD COLUMN cache_write_1h_price_micros BIGINT,
    ADD COLUMN long_context_input_bps      INTEGER,
    ADD COLUMN long_context_output_bps     INTEGER,
    ADD COLUMN time_input_bps              INTEGER,
    ADD COLUMN time_output_bps             INTEGER;

COMMENT ON COLUMN usage_logs.input_price_micros          IS '计费快照：输入基准单价（micros / 1M tokens）';
COMMENT ON COLUMN usage_logs.output_price_micros         IS '计费快照：输出基准单价（micros / 1M tokens）';
COMMENT ON COLUMN usage_logs.cache_read_price_micros     IS '计费快照：缓存读实际生效单价，模型未配置时为输入价';
COMMENT ON COLUMN usage_logs.cache_write_5m_price_micros IS '计费快照：5 分钟缓存写实际生效单价，模型未配置时为输入价';
COMMENT ON COLUMN usage_logs.cache_write_1h_price_micros IS '计费快照：1 小时缓存写实际生效单价，模型未配置时为输入价';
COMMENT ON COLUMN usage_logs.long_context_input_bps      IS '计费快照：输入侧长上下文倍数，未触发记 10000';
COMMENT ON COLUMN usage_logs.long_context_output_bps     IS '计费快照：输出侧长上下文倍数，未触发记 10000';
COMMENT ON COLUMN usage_logs.time_input_bps              IS '计费快照：输入侧分时倍数，未命中记 10000';
COMMENT ON COLUMN usage_logs.time_output_bps             IS '计费快照：输出侧分时倍数，未命中记 10000';
