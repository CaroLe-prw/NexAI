ALTER TABLE listing_probes
    DROP CONSTRAINT listing_probes_error_kind_check,
    ADD CONSTRAINT listing_probes_error_kind_check CHECK (error_kind IN (
        'timeout', 'connect', 'auth', 'rate_limited', 'http', 'stream', 'invalid_url', 'model_unsupported'
    ));

COMMENT ON COLUMN listing_probes.error_kind IS '失败分类：timeout 超时 / connect 连接失败 / auth 鉴权失败 / rate_limited 被限流 / http 其他 HTTP 错误 / stream 流解析或中断 / invalid_url 地址不合法 / model_unsupported 上游不支持该模型（连续多轮会自动下架）';
