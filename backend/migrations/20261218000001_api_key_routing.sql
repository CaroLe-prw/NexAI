ALTER TABLE api_keys
    ADD COLUMN allow_balance_query BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN api_keys.allow_balance_query IS '是否允许使用该 Key 调用余额查询接口';

CREATE TABLE api_key_routing (
    api_key_id                    UUID PRIMARY KEY REFERENCES api_keys (id) ON DELETE CASCADE,
    mode                          TEXT        NOT NULL CHECK (mode IN ('smart', 'channels')),
    smart_preset                  TEXT        NOT NULL DEFAULT 'recommended'
                                  CHECK (smart_preset IN ('recommended', 'cheapest', 'cache', 'fastest', 'custom')),
    smart_min_multiplier_bps      INTEGER     CHECK (smart_min_multiplier_bps BETWEEN 10 AND 50000),
    smart_max_multiplier_bps      INTEGER     CHECK (smart_max_multiplier_bps BETWEEN 10 AND 50000),
    smart_min_cache_hit_bps       INTEGER     CHECK (smart_min_cache_hit_bps BETWEEN 0 AND 10000),
    smart_min_success_rate_bps    INTEGER     CHECK (smart_min_success_rate_bps BETWEEN 0 AND 10000),
    smart_max_ttft_ms             INTEGER     CHECK (smart_max_ttft_ms BETWEEN 1 AND 600000),
    smart_session_cache_margin_bps   INTEGER  CHECK (smart_session_cache_margin_bps BETWEEN 0 AND 10000),
    smart_session_success_margin_bps INTEGER  CHECK (smart_session_success_margin_bps BETWEEN 0 AND 10000),
    dispatch_strategy             TEXT        NOT NULL DEFAULT 'session_first'
                                  CHECK (dispatch_strategy IN ('session_first', 'load_balance')),
    max_acceptable_multiplier_bps INTEGER     CHECK (max_acceptable_multiplier_bps BETWEEN 10 AND 50000),
    auto_fallback                 BOOLEAN     NOT NULL DEFAULT false,
    fallback_min_multiplier_bps   INTEGER     CHECK (fallback_min_multiplier_bps BETWEEN 10 AND 50000),
    updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (smart_min_multiplier_bps IS NULL OR smart_max_multiplier_bps IS NULL
           OR smart_min_multiplier_bps <= smart_max_multiplier_bps),
    CHECK (fallback_min_multiplier_bps IS NULL OR max_acceptable_multiplier_bps IS NULL
           OR fallback_min_multiplier_bps <= max_acceptable_multiplier_bps)
);
CREATE TRIGGER api_key_routing_updated_at BEFORE UPDATE ON api_key_routing
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  api_key_routing                                  IS 'API Key 路由策略，每个 Key 一行；mode 决定网关按智能路由还是按绑定线路选择上游';
COMMENT ON COLUMN api_key_routing.api_key_id                       IS '所属 API Key ID';
COMMENT ON COLUMN api_key_routing.mode                             IS '路由模式：smart 智能路由（按条件在全部在售线路中自动选择）/ channels 指定线路（按 api_key_bindings 选择）';
COMMENT ON COLUMN api_key_routing.smart_preset                     IS '智能路由预设：recommended 平台推荐 / cheapest 价格优先 / cache 缓存命中优先 / fastest 低延迟优先 / custom 自定义';
COMMENT ON COLUMN api_key_routing.smart_min_multiplier_bps         IS '智能路由：可选线路的最低倍率（基点，10000 = 1.0x），为空不限';
COMMENT ON COLUMN api_key_routing.smart_max_multiplier_bps         IS '智能路由：可选线路的最高倍率（基点），为空不限';
COMMENT ON COLUMN api_key_routing.smart_min_cache_hit_bps          IS '智能路由：缓存命中率下限（基点，10000 = 100%），为空不限';
COMMENT ON COLUMN api_key_routing.smart_min_success_rate_bps       IS '智能路由：成功率下限（基点），为空不限';
COMMENT ON COLUMN api_key_routing.smart_max_ttft_ms                IS '智能路由：首字延迟上限（毫秒），为空不限';
COMMENT ON COLUMN api_key_routing.smart_session_cache_margin_bps   IS '智能路由：已有会话的缓存命中率容差（百分点 × 100），避免会话因指标抖动频繁切换线路';
COMMENT ON COLUMN api_key_routing.smart_session_success_margin_bps IS '智能路由：已有会话的成功率容差（百分点 × 100）';
COMMENT ON COLUMN api_key_routing.dispatch_strategy                IS '指定线路：分发方式，session_first 会话优先（按顺序）/ load_balance 负载均衡（按权重）';
COMMENT ON COLUMN api_key_routing.max_acceptable_multiplier_bps    IS '指定线路：最高可接受倍率（基点），绑定线路调价超过时不再路由，为空不限';
COMMENT ON COLUMN api_key_routing.auto_fallback                    IS '指定线路：绑定线路都不可用时，是否自动改用其他线路';
COMMENT ON COLUMN api_key_routing.fallback_min_multiplier_bps      IS '指定线路：自动兜底时可选线路的最低倍率（基点），为空不限';
COMMENT ON COLUMN api_key_routing.updated_at                       IS '更新时间（触发器自动维护）';

CREATE TABLE api_key_bindings (
    api_key_id UUID    NOT NULL REFERENCES api_keys (id) ON DELETE CASCADE,
    channel_id UUID    NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    position   INTEGER NOT NULL CHECK (position >= 0),
    weight     INTEGER NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 1000),
    PRIMARY KEY (api_key_id, channel_id)
);
CREATE INDEX api_key_bindings_channel_idx ON api_key_bindings (channel_id);

COMMENT ON TABLE  api_key_bindings            IS 'API Key 在「指定线路」模式下绑定的线路（渠道）';
COMMENT ON COLUMN api_key_bindings.api_key_id IS '所属 API Key ID';
COMMENT ON COLUMN api_key_bindings.channel_id IS '绑定的线路（渠道）ID';
COMMENT ON COLUMN api_key_bindings.position   IS '优先级顺序，从 0 开始，越小越优先（会话优先模式按此顺序选择）';
COMMENT ON COLUMN api_key_bindings.weight     IS '负载均衡权重，1-1000';
