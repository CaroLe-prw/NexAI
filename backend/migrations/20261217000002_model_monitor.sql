CREATE TABLE listing_probes (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    listing_id        UUID        NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
    channel_id        UUID        NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    base_model_id     TEXT        NOT NULL,
    upstream_model    TEXT        NOT NULL,
    ok                BOOLEAN     NOT NULL,
    error_kind        TEXT        CHECK (error_kind IN ('timeout', 'connect', 'auth', 'rate_limited', 'http', 'stream', 'invalid_url')),
    status_code       INTEGER,
    error_message     TEXT,
    ttft_ms           INTEGER,
    latency_ms        INTEGER,
    completion_tokens INTEGER,
    tokens_estimated  BOOLEAN     NOT NULL DEFAULT false,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ok = (error_kind IS NULL))
);
CREATE INDEX listing_probes_listing_time_idx ON listing_probes (listing_id, created_at DESC);
CREATE INDEX listing_probes_created_at_idx ON listing_probes (created_at);

COMMENT ON TABLE  listing_probes                   IS '模型探测记录，monitor 进程定时对每个在售模型发一次流式请求，每次一行';
COMMENT ON COLUMN listing_probes.id                IS '探测记录 ID（自增）';
COMMENT ON COLUMN listing_probes.listing_id        IS '被探测的上架记录 ID';
COMMENT ON COLUMN listing_probes.channel_id        IS '上架记录所属渠道 ID';
COMMENT ON COLUMN listing_probes.base_model_id     IS '标准模型 ID（快照）';
COMMENT ON COLUMN listing_probes.upstream_model    IS '实际请求上游使用的模型名（快照）';
COMMENT ON COLUMN listing_probes.ok                IS '是否成功：HTTP 2xx 且流式响应正常结束';
COMMENT ON COLUMN listing_probes.error_kind        IS '失败分类：timeout 超时 / connect 连接失败 / auth 鉴权失败 / rate_limited 被限流 / http 其他 HTTP 错误 / stream 流解析或中断 / invalid_url 地址不合法';
COMMENT ON COLUMN listing_probes.status_code       IS '上游 HTTP 状态码，未拿到响应时为空';
COMMENT ON COLUMN listing_probes.error_message     IS '失败详情（截断）';
COMMENT ON COLUMN listing_probes.ttft_ms           IS '首字延迟（毫秒）：发出请求到收到第一个输出片段';
COMMENT ON COLUMN listing_probes.latency_ms        IS '请求总耗时（毫秒）';
COMMENT ON COLUMN listing_probes.completion_tokens IS '输出 tokens，用于计算 TPS';
COMMENT ON COLUMN listing_probes.tokens_estimated  IS '上游流式响应未返回 usage 时为 true，此时 completion_tokens 按输出片段数估算';
COMMENT ON COLUMN listing_probes.created_at        IS '探测时间';

CREATE TABLE listing_metrics (
    listing_id         UUID PRIMARY KEY REFERENCES listings (id) ON DELETE CASCADE,
    probe_total        INTEGER     NOT NULL DEFAULT 0,
    probe_ok           INTEGER     NOT NULL DEFAULT 0,
    request_total      INTEGER     NOT NULL DEFAULT 0,
    request_ok         INTEGER     NOT NULL DEFAULT 0,
    avg_ttft_ms        INTEGER,
    ttft_samples       INTEGER     NOT NULL DEFAULT 0,
    tps                DOUBLE PRECISION,
    cache_hit_bps      INTEGER,
    timeline_24h       TEXT[]      NOT NULL DEFAULT '{}',
    last_probe_ok      BOOLEAN,
    last_probe_at      TIMESTAMPTZ,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE  listing_metrics               IS '模型近 24 小时质量指标汇总，monitor 进程每轮探测后重算，供接口直接读取';
COMMENT ON COLUMN listing_metrics.listing_id    IS '上架记录 ID';
COMMENT ON COLUMN listing_metrics.probe_total   IS '近 24 小时探测次数';
COMMENT ON COLUMN listing_metrics.probe_ok      IS '近 24 小时探测成功次数，可用度 = probe_ok / probe_total';
COMMENT ON COLUMN listing_metrics.request_total IS '近 24 小时真实请求数（usage_logs）';
COMMENT ON COLUMN listing_metrics.request_ok    IS '近 24 小时真实请求成功数（HTTP 2xx）';
COMMENT ON COLUMN listing_metrics.avg_ttft_ms   IS '近 24 小时平均首字延迟（毫秒），合并真实请求与探测的成功样本；无样本为空';
COMMENT ON COLUMN listing_metrics.ttft_samples  IS '参与首字统计的样本数';
COMMENT ON COLUMN listing_metrics.tps           IS '近 24 小时输出速度（tokens/秒），仅来自探测：总输出 tokens / 总生成耗时（总耗时 - 首字）；无样本为空';
COMMENT ON COLUMN listing_metrics.cache_hit_bps IS '近 24 小时缓存命中率（基点，10000 = 100%），仅来自真实请求：缓存读取 tokens / 总输入 tokens；用户没有使用缓存时为空';
COMMENT ON COLUMN listing_metrics.timeline_24h  IS '近 24 小时每小时探测状态，按时间从早到晚 24 项：ok 全部成功 / warn 部分失败 / err 全部失败 / none 无探测';
COMMENT ON COLUMN listing_metrics.last_probe_ok IS '最近一次探测是否成功';
COMMENT ON COLUMN listing_metrics.last_probe_at IS '最近一次探测时间';
COMMENT ON COLUMN listing_metrics.updated_at    IS '汇总时间';
