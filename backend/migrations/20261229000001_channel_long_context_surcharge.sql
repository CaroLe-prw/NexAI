ALTER TABLE channels
    ADD COLUMN long_context_surcharge BOOLEAN NOT NULL DEFAULT TRUE,
    ADD CONSTRAINT channels_long_context_surcharge_check
        CHECK (long_context_surcharge OR protocol = 'openai');

COMMENT ON COLUMN channels.long_context_surcharge IS '是否收取长上下文加价：TRUE 按标准模型的阈值与倍数加价，FALSE 始终按原价计费；仅 OpenAI 协议渠道可关闭';
