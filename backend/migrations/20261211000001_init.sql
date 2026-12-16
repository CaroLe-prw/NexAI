-- =====================================================================
-- NexAI 初始化表结构
--
-- 金额约定：所有金额都用 BIGINT 存「微美元」(micros, 1 USD = 1,000,000)，
--           不用浮点数，避免精度误差，也方便在 Redis 里用 INCRBY 原子扣减。
-- 价格约定：模型价格 = 每 100 万 tokens 的价格，单位同样是 micros。
--           例：$3.00 / 1M tokens  =>  3000000
-- 倍率约定：用基点 (bps) 存整数，10000 = 1.00x，8500 = 0.85x。
--           平台抽成同理，500 = 5%。
-- 计价公式：最终单价 = 基准价 × 长上下文倍数 × 分时倍数 × 商户倍率
-- =====================================================================

-- 自动维护 updated_at
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;


-- =====================================================================
-- users 用户
-- =====================================================================
CREATE TABLE users (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email             TEXT        NOT NULL,
    password_hash     TEXT,
    display_name      TEXT,
    role              TEXT        NOT NULL DEFAULT 'user'
                      CHECK (role IN ('user', 'admin')),
    status            TEXT        NOT NULL DEFAULT 'active'
                      CHECK (status IN ('active', 'disabled')),
    email_verified_at TIMESTAMPTZ,
    last_login_at     TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_lower_key ON users (lower(email));
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  users                   IS '用户账号。一个用户既可以作为开发者调用 API，也可以申请成为商户';
COMMENT ON COLUMN users.id                IS '用户 ID';
COMMENT ON COLUMN users.email             IS '登录邮箱，不区分大小写唯一';
COMMENT ON COLUMN users.password_hash     IS '密码哈希（Argon2）；仅通过第三方登录的用户为空';
COMMENT ON COLUMN users.display_name      IS '显示名称';
COMMENT ON COLUMN users.role              IS '平台角色：user 普通用户 / admin 平台管理员';
COMMENT ON COLUMN users.status            IS '账号状态：active 正常 / disabled 已禁用';
COMMENT ON COLUMN users.email_verified_at IS '邮箱验证时间，为空表示未验证';
COMMENT ON COLUMN users.last_login_at     IS '最后登录时间';
COMMENT ON COLUMN users.created_at        IS '创建时间';
COMMENT ON COLUMN users.updated_at        IS '更新时间（触发器自动维护）';


-- =====================================================================
-- oauth_accounts 第三方登录
-- =====================================================================
CREATE TABLE oauth_accounts (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id          UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    provider         TEXT        NOT NULL CHECK (provider IN ('github', 'google')),
    provider_user_id TEXT        NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (provider, provider_user_id)
);
CREATE INDEX oauth_accounts_user_id_idx ON oauth_accounts (user_id);

COMMENT ON TABLE  oauth_accounts                  IS '第三方登录绑定（GitHub / Google）';
COMMENT ON COLUMN oauth_accounts.id               IS '绑定记录 ID';
COMMENT ON COLUMN oauth_accounts.user_id          IS '所属用户 ID';
COMMENT ON COLUMN oauth_accounts.provider         IS '登录提供方：github / google';
COMMENT ON COLUMN oauth_accounts.provider_user_id IS '提供方返回的用户唯一 ID';
COMMENT ON COLUMN oauth_accounts.created_at       IS '绑定时间';


-- =====================================================================
-- merchants 商户
-- =====================================================================
CREATE TABLE merchants (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_user_id UUID        NOT NULL UNIQUE REFERENCES users (id) ON DELETE RESTRICT,
    slug          TEXT        NOT NULL UNIQUE
                  CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,30}[a-z0-9]$'),
    name          TEXT        NOT NULL,
    description   TEXT,
    contact_email TEXT,
    status        TEXT        NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'approved', 'rejected', 'suspended')),
    fee_bps       INTEGER     NOT NULL DEFAULT 500 CHECK (fee_bps BETWEEN 0 AND 10000),
    reviewed_by   UUID        REFERENCES users (id),
    reviewed_at   TIMESTAMPTZ,
    reject_reason TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX merchants_status_idx ON merchants (status);
CREATE TRIGGER merchants_updated_at BEFORE UPDATE ON merchants
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  merchants               IS '商户（算力供应商）。每个用户最多开通一个商户';
COMMENT ON COLUMN merchants.id            IS '商户 ID';
COMMENT ON COLUMN merchants.owner_user_id IS '商户所属用户 ID';
COMMENT ON COLUMN merchants.slug          IS '商户标识，小写字母数字和连字符，用作调用前缀，如 fast-cloud/claude-3-7-sonnet';
COMMENT ON COLUMN merchants.name          IS '商户显示名称，如 极速云节点';
COMMENT ON COLUMN merchants.description   IS '商户简介';
COMMENT ON COLUMN merchants.contact_email IS '商户联系邮箱';
COMMENT ON COLUMN merchants.status        IS '审核状态：pending 待审核 / approved 已通过 / rejected 已驳回 / suspended 已封禁';
COMMENT ON COLUMN merchants.fee_bps       IS '平台抽成比例（基点），默认 500 = 5%，可按商户单独设置';
COMMENT ON COLUMN merchants.reviewed_by   IS '审核人（管理员用户 ID）';
COMMENT ON COLUMN merchants.reviewed_at   IS '审核时间';
COMMENT ON COLUMN merchants.reject_reason IS '驳回原因';
COMMENT ON COLUMN merchants.created_at    IS '申请时间';
COMMENT ON COLUMN merchants.updated_at    IS '更新时间（触发器自动维护）';


-- =====================================================================
-- base_models 平台标准模型
-- =====================================================================
CREATE TABLE base_models (
    id                                 TEXT PRIMARY KEY,
    display_name                       TEXT        NOT NULL,
    vendor                             TEXT        NOT NULL,
    description                        TEXT,
    context_length                     INTEGER,
    input_price_micros                 BIGINT      NOT NULL CHECK (input_price_micros >= 0),
    output_price_micros                BIGINT      NOT NULL CHECK (output_price_micros >= 0),
    cache_read_price_micros            BIGINT      CHECK (cache_read_price_micros >= 0),
    cache_write_5m_price_micros        BIGINT      CHECK (cache_write_5m_price_micros >= 0),
    cache_write_1h_price_micros        BIGINT      CHECK (cache_write_1h_price_micros >= 0),
    long_context_enabled              BOOLEAN     NOT NULL DEFAULT false,
    long_context_threshold             INTEGER     CHECK (long_context_threshold > 0),
    long_context_input_multiplier_bps  INTEGER     NOT NULL DEFAULT 20000
                                       CHECK (long_context_input_multiplier_bps >= 10000),
    long_context_output_multiplier_bps INTEGER     NOT NULL DEFAULT 20000
                                       CHECK (long_context_output_multiplier_bps >= 10000),
    is_active                          BOOLEAN     NOT NULL DEFAULT true,
    created_at                         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                         TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- 开启长上下文加价时必须填阈值
    CONSTRAINT base_models_long_context_threshold_required
        CHECK (NOT long_context_enabled OR long_context_threshold IS NOT NULL)
);
CREATE TRIGGER base_models_updated_at BEFORE UPDATE ON base_models
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  base_models                                    IS '平台标准模型目录，由管理员维护；商户只能从这里选择模型上架';
COMMENT ON COLUMN base_models.id                                 IS '标准模型 ID，开发者调用时使用，如 claude-3-7-sonnet';
COMMENT ON COLUMN base_models.display_name                       IS '展示名称，如 Claude 3.7 Sonnet';
COMMENT ON COLUMN base_models.vendor                             IS '模型厂商，如 Anthropic / OpenAI / Google';
COMMENT ON COLUMN base_models.description                        IS '模型简介';
COMMENT ON COLUMN base_models.context_length                     IS '上下文长度（tokens）';
COMMENT ON COLUMN base_models.input_price_micros                 IS '基准输入价，micros / 100 万 tokens。例：3000000 = $3.00';
COMMENT ON COLUMN base_models.output_price_micros                IS '基准输出价，micros / 100 万 tokens';
COMMENT ON COLUMN base_models.cache_read_price_micros            IS '基准缓存读取价（命中缓存的输入），micros / 100 万 tokens；为空表示该模型不支持缓存';
COMMENT ON COLUMN base_models.cache_write_5m_price_micros        IS '基准 5 分钟缓存写入价（Anthropic 官方为输入价 1.25 倍），micros / 100 万 tokens；为空表示无单独写入价，按输入价计';
COMMENT ON COLUMN base_models.cache_write_1h_price_micros        IS '基准 1 小时缓存写入价（Anthropic 官方为输入价 2 倍），micros / 100 万 tokens；为空表示不支持 1 小时缓存，若上游仍返回该用量则按输入价计';
COMMENT ON COLUMN base_models.long_context_enabled               IS '是否开启长上下文加价。开启后，单次请求输入 tokens（含缓存读写）超过阈值时，整次请求按加价价格计费';
COMMENT ON COLUMN base_models.long_context_threshold             IS '长上下文加价阈值（输入 tokens），如 200000 表示超过 200K 开始加价；开启加价时必填';
COMMENT ON COLUMN base_models.long_context_input_multiplier_bps  IS '超过阈值后输入价的加价倍数（基点），默认 20000 = 2 倍，最低 10000 = 1 倍';
COMMENT ON COLUMN base_models.long_context_output_multiplier_bps IS '超过阈值后输出价的加价倍数（基点），默认 20000 = 2 倍，最低 10000 = 1 倍';
COMMENT ON COLUMN base_models.is_active                          IS '是否开放上架和调用';
COMMENT ON COLUMN base_models.created_at                         IS '创建时间';
COMMENT ON COLUMN base_models.updated_at                         IS '更新时间（触发器自动维护）';


-- =====================================================================
-- tags 能力标签字典 / base_model_tags 模型与标签的多对多关联
-- 标签统一在字典表里维护，避免 Vision / vision / 视觉 这种写法不一致，
-- 也方便前端做筛选按钮（显示名、分类、排序）
-- =====================================================================
CREATE TABLE tags (
    id         TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]*$'),
    name       TEXT        NOT NULL,
    category   TEXT        NOT NULL DEFAULT 'capability'
               CHECK (category IN ('capability', 'modality', 'feature')),
    sort_order INTEGER     NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE  tags            IS '模型能力标签字典，用于模型广场的标签筛选和搜索';
COMMENT ON COLUMN tags.id         IS '标签标识，小写字母数字和连字符，如 vision、tools、long-context';
COMMENT ON COLUMN tags.name       IS '标签显示名称，如 视觉理解、工具调用';
COMMENT ON COLUMN tags.category   IS '标签分类：capability 能力 / modality 模态 / feature 特性，前端可按分类分组展示';
COMMENT ON COLUMN tags.sort_order IS '排序值，越小越靠前';
COMMENT ON COLUMN tags.created_at IS '创建时间';

CREATE TABLE base_model_tags (
    base_model_id TEXT NOT NULL REFERENCES base_models (id) ON DELETE CASCADE,
    tag_id        TEXT NOT NULL REFERENCES tags (id) ON DELETE CASCADE,
    PRIMARY KEY (base_model_id, tag_id)
);
-- 按标签反查模型（主键已覆盖按模型查标签）
CREATE INDEX base_model_tags_tag_id_idx ON base_model_tags (tag_id, base_model_id);

COMMENT ON TABLE  base_model_tags               IS '模型与标签的多对多关联，一个模型可以有多个标签';
COMMENT ON COLUMN base_model_tags.base_model_id IS '标准模型 ID';
COMMENT ON COLUMN base_model_tags.tag_id        IS '标签 ID';


-- =====================================================================
-- base_model_time_prices 分时定价（峰谷价 / 闲时优惠）
-- =====================================================================
CREATE TABLE base_model_time_prices (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    base_model_id         TEXT        NOT NULL REFERENCES base_models (id) ON DELETE CASCADE,
    name                  TEXT        NOT NULL,
    start_time            TIME        NOT NULL,
    end_time              TIME        NOT NULL,
    timezone              TEXT        NOT NULL DEFAULT 'Asia/Shanghai',
    input_multiplier_bps  INTEGER     NOT NULL CHECK (input_multiplier_bps > 0),
    output_multiplier_bps INTEGER     NOT NULL CHECK (output_multiplier_bps > 0),
    is_active             BOOLEAN     NOT NULL DEFAULT true,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (start_time <> end_time)
);
CREATE INDEX base_model_time_prices_model_idx
    ON base_model_time_prices (base_model_id) WHERE is_active;
CREATE TRIGGER base_model_time_prices_updated_at BEFORE UPDATE ON base_model_time_prices
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  base_model_time_prices                       IS '模型分时定价（峰谷价 / 闲时优惠）。一个模型可配多个时段，同一模型的时段不能重叠（管理后台保存时校验）；不在任何时段内按原价';
COMMENT ON COLUMN base_model_time_prices.id                    IS '时段 ID';
COMMENT ON COLUMN base_model_time_prices.base_model_id         IS '对应的平台标准模型 ID';
COMMENT ON COLUMN base_model_time_prices.name                  IS '时段名称，如 夜间闲时优惠、高峰时段';
COMMENT ON COLUMN base_model_time_prices.start_time            IS '开始时间（含），按 timezone 时区解释；以网关收到请求的时间判断';
COMMENT ON COLUMN base_model_time_prices.end_time              IS '结束时间（不含）。小于 start_time 表示跨零点，如 22:00 ~ 06:00';
COMMENT ON COLUMN base_model_time_prices.timezone              IS '时段所用时区（IANA 名称），默认 Asia/Shanghai';
COMMENT ON COLUMN base_model_time_prices.input_multiplier_bps  IS '该时段输入价倍数（基点）：5000 = 5 折，10000 = 原价，15000 = 1.5 倍';
COMMENT ON COLUMN base_model_time_prices.output_multiplier_bps IS '该时段输出价倍数（基点）';
COMMENT ON COLUMN base_model_time_prices.is_active             IS '是否启用';
COMMENT ON COLUMN base_model_time_prices.created_at            IS '创建时间';
COMMENT ON COLUMN base_model_time_prices.updated_at            IS '更新时间（触发器自动维护）';


-- =====================================================================
-- channels 上游渠道
-- =====================================================================
CREATE TABLE channels (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_id        UUID        NOT NULL REFERENCES merchants (id) ON DELETE CASCADE,
    name               TEXT        NOT NULL,
    protocol           TEXT        NOT NULL CHECK (protocol IN ('openai', 'anthropic', 'gemini')),
    base_url           TEXT        NOT NULL,
    api_key_ciphertext BYTEA       NOT NULL,
    api_key_nonce      BYTEA       NOT NULL,
    api_key_hint       TEXT        NOT NULL,
    rpm_limit          INTEGER     CHECK (rpm_limit > 0),
    status             TEXT        NOT NULL DEFAULT 'active'
                       CHECK (status IN ('active', 'disabled', 'unhealthy')),
    last_latency_ms    INTEGER,
    last_checked_at    TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (merchant_id, name)
);
CREATE TRIGGER channels_updated_at BEFORE UPDATE ON channels
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  channels                    IS '商户的上游渠道（官方 Key、Azure、Vertex、自建集群等）';
COMMENT ON COLUMN channels.id                 IS '渠道 ID';
COMMENT ON COLUMN channels.merchant_id        IS '所属商户 ID';
COMMENT ON COLUMN channels.name               IS '渠道名称，同一商户内唯一，如 US-East-Anthropic-01';
COMMENT ON COLUMN channels.protocol           IS '上游协议：openai / anthropic / gemini';
COMMENT ON COLUMN channels.base_url           IS '上游接口地址，如 https://api.anthropic.com/v1';
COMMENT ON COLUMN channels.api_key_ciphertext IS '上游 API Key 密文（AES-256-GCM），明文不落库';
COMMENT ON COLUMN channels.api_key_nonce      IS 'AES-GCM 加密用的随机 nonce（12 字节）';
COMMENT ON COLUMN channels.api_key_hint       IS '脱敏后的 Key，仅用于展示，如 sk-ant-***9f2a';
COMMENT ON COLUMN channels.rpm_limit          IS '渠道每分钟请求上限，为空表示不限';
COMMENT ON COLUMN channels.status             IS '渠道状态：active 正常 / disabled 已停用 / unhealthy 健康检查失败（自动熔断）';
COMMENT ON COLUMN channels.last_latency_ms    IS '最近一次测速延迟（毫秒）';
COMMENT ON COLUMN channels.last_checked_at    IS '最近一次健康检查时间';
COMMENT ON COLUMN channels.created_at         IS '创建时间';
COMMENT ON COLUMN channels.updated_at         IS '更新时间（触发器自动维护）';


-- =====================================================================
-- listings 商户上架的模型
-- =====================================================================
CREATE TABLE listings (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_id    UUID        NOT NULL REFERENCES merchants (id) ON DELETE CASCADE,
    base_model_id  TEXT        NOT NULL REFERENCES base_models (id),
    channel_id     UUID        NOT NULL REFERENCES channels (id) ON DELETE RESTRICT,
    upstream_model TEXT        NOT NULL,
    multiplier_bps INTEGER     NOT NULL DEFAULT 10000
                   CHECK (multiplier_bps BETWEEN 5000 AND 50000),
    weight         INTEGER     NOT NULL DEFAULT 100 CHECK (weight BETWEEN 0 AND 1000),
    rpm_limit      INTEGER     CHECK (rpm_limit > 0),
    status         TEXT        NOT NULL DEFAULT 'active'
                   CHECK (status IN ('active', 'paused', 'banned')),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (merchant_id, base_model_id)
);
-- 网关路由：按模型找出所有在售报价
CREATE INDEX listings_routing_idx ON listings (base_model_id, multiplier_bps)
    WHERE status = 'active';
CREATE INDEX listings_channel_id_idx ON listings (channel_id);
CREATE TRIGGER listings_updated_at BEFORE UPDATE ON listings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  listings                IS '商户上架的模型报价。同一商户同一模型只能上架一次';
COMMENT ON COLUMN listings.id             IS '上架记录 ID';
COMMENT ON COLUMN listings.merchant_id    IS '所属商户 ID';
COMMENT ON COLUMN listings.base_model_id  IS '对应的平台标准模型 ID';
COMMENT ON COLUMN listings.channel_id     IS '绑定的上游渠道 ID';
COMMENT ON COLUMN listings.upstream_model IS '请求上游时使用的真实模型名，如 claude-3-7-sonnet-20250219';
COMMENT ON COLUMN listings.multiplier_bps IS '价格倍率（基点），范围 5000~50000 即 0.50x~5.00x。用户实付 = 基准价 × 倍率';
COMMENT ON COLUMN listings.weight         IS '路由权重（0~1000），同等条件下权重越高被选中概率越大';
COMMENT ON COLUMN listings.rpm_limit      IS '该报价每分钟请求上限，为空表示不限';
COMMENT ON COLUMN listings.status         IS '上架状态：active 在售 / paused 商户暂停 / banned 平台下架';
COMMENT ON COLUMN listings.created_at     IS '上架时间';
COMMENT ON COLUMN listings.updated_at     IS '更新时间（触发器自动维护）';


-- =====================================================================
-- api_keys 开发者 API Key
-- =====================================================================
CREATE TABLE api_keys (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id              UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name                 TEXT        NOT NULL,
    key_prefix           TEXT        NOT NULL,
    key_hash             BYTEA       NOT NULL UNIQUE,
    monthly_limit_micros BIGINT      CHECK (monthly_limit_micros > 0),
    allowed_models       TEXT[],
    status               TEXT        NOT NULL DEFAULT 'active'
                         CHECK (status IN ('active', 'disabled', 'revoked')),
    last_used_at         TIMESTAMPTZ,
    expires_at           TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX api_keys_user_id_idx ON api_keys (user_id);
CREATE TRIGGER api_keys_updated_at BEFORE UPDATE ON api_keys
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  api_keys                      IS '开发者 API Key。完整 Key 只在创建时显示一次，库里只存哈希';
COMMENT ON COLUMN api_keys.id                   IS 'Key ID';
COMMENT ON COLUMN api_keys.user_id              IS '所属用户 ID';
COMMENT ON COLUMN api_keys.name                 IS 'Key 名称，如 生产环境主力 Key';
COMMENT ON COLUMN api_keys.key_prefix           IS 'Key 前缀，用于列表展示和辨认，如 nx-live-8a9f';
COMMENT ON COLUMN api_keys.key_hash             IS '完整 Key 的 SHA-256 哈希，网关鉴权时比对';
COMMENT ON COLUMN api_keys.monthly_limit_micros IS '月度消费上限（micros），为空表示不限';
COMMENT ON COLUMN api_keys.allowed_models       IS '允许调用的标准模型 ID 白名单，为空表示不限';
COMMENT ON COLUMN api_keys.status               IS 'Key 状态：active 启用 / disabled 已禁用 / revoked 已吊销（不可恢复）';
COMMENT ON COLUMN api_keys.last_used_at         IS '最后使用时间';
COMMENT ON COLUMN api_keys.expires_at           IS '过期时间，为空表示永不过期';
COMMENT ON COLUMN api_keys.created_at           IS '创建时间';
COMMENT ON COLUMN api_keys.updated_at           IS '更新时间（触发器自动维护）';


-- =====================================================================
-- wallets 钱包
-- =====================================================================
CREATE TABLE wallets (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID        NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    kind           TEXT        NOT NULL CHECK (kind IN ('consumer', 'merchant')),
    balance_micros BIGINT      NOT NULL DEFAULT 0,
    frozen_micros  BIGINT      NOT NULL DEFAULT 0 CHECK (frozen_micros >= 0),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, kind)
);
CREATE TRIGGER wallets_updated_at BEFORE UPDATE ON wallets
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  wallets                IS '钱包。每个用户一个消费钱包，开通商户后再有一个收益钱包';
COMMENT ON COLUMN wallets.id             IS '钱包 ID';
COMMENT ON COLUMN wallets.user_id        IS '所属用户 ID';
COMMENT ON COLUMN wallets.kind           IS '钱包类型：consumer 消费钱包（充值、扣费）/ merchant 商户收益钱包（分账、提现）';
COMMENT ON COLUMN wallets.balance_micros IS '可用余额（micros）。消费钱包在流式请求结算时可能短暂为负';
COMMENT ON COLUMN wallets.frozen_micros  IS '冻结金额（micros），如提现审核中的金额';
COMMENT ON COLUMN wallets.created_at     IS '创建时间';
COMMENT ON COLUMN wallets.updated_at     IS '更新时间（触发器自动维护）';


-- =====================================================================
-- ledger_entries 资金流水
-- =====================================================================
CREATE TABLE ledger_entries (
    id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    wallet_id            UUID        NOT NULL REFERENCES wallets (id) ON DELETE RESTRICT,
    kind                 TEXT        NOT NULL CHECK (kind IN (
                             'recharge', 'usage', 'earning',
                             'withdraw_freeze', 'withdraw_release', 'withdraw_paid',
                             'refund', 'adjustment'
                         )),
    amount_micros        BIGINT      NOT NULL,
    balance_after_micros BIGINT      NOT NULL,
    ref_type             TEXT,
    ref_id               TEXT,
    memo                 TEXT,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_entries_wallet_time_idx ON ledger_entries (wallet_id, created_at DESC);
-- 幂等：同一笔业务不会重复记账（比如支付回调重复推送）
CREATE UNIQUE INDEX ledger_entries_idempotency_key
    ON ledger_entries (wallet_id, kind, ref_type, ref_id)
    WHERE ref_id IS NOT NULL;

COMMENT ON TABLE  ledger_entries                      IS '资金流水账本，只插入不修改不删除。余额的每一次变动都必须对应一条流水';
COMMENT ON COLUMN ledger_entries.id                   IS '流水 ID（自增）';
COMMENT ON COLUMN ledger_entries.wallet_id            IS '钱包 ID';
COMMENT ON COLUMN ledger_entries.kind                 IS '流水类型：recharge 充值 / usage 调用扣费 / earning 商户收益入账 / withdraw_freeze 提现冻结 / withdraw_release 提现解冻 / withdraw_paid 提现完成 / refund 退款 / adjustment 人工调账';
COMMENT ON COLUMN ledger_entries.amount_micros        IS '变动金额（micros），正数入账，负数出账';
COMMENT ON COLUMN ledger_entries.balance_after_micros IS '变动后的钱包余额（micros），用于对账';
COMMENT ON COLUMN ledger_entries.ref_type             IS '关联业务类型，如 usage_log / recharge_order / withdrawal';
COMMENT ON COLUMN ledger_entries.ref_id               IS '关联业务 ID。与 wallet_id、kind、ref_type 组合唯一，防止重复记账';
COMMENT ON COLUMN ledger_entries.memo                 IS '备注';
COMMENT ON COLUMN ledger_entries.created_at           IS '记账时间';


-- =====================================================================
-- usage_logs 调用日志（量大以后可迁到 ClickHouse）
-- =====================================================================
CREATE TABLE usage_logs (
    id                      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id              TEXT        NOT NULL UNIQUE,
    user_id                 UUID        NOT NULL REFERENCES users (id),
    api_key_id              UUID        REFERENCES api_keys (id) ON DELETE SET NULL,
    merchant_id             UUID        REFERENCES merchants (id),
    listing_id              UUID        REFERENCES listings (id) ON DELETE SET NULL,
    base_model_id           TEXT        NOT NULL,
    protocol                TEXT        NOT NULL,
    stream                  BOOLEAN     NOT NULL DEFAULT false,
    prompt_tokens           INTEGER     NOT NULL DEFAULT 0,
    completion_tokens       INTEGER     NOT NULL DEFAULT 0,
    cache_read_tokens       INTEGER     NOT NULL DEFAULT 0,
    cache_write_5m_tokens   INTEGER     NOT NULL DEFAULT 0,
    cache_write_1h_tokens   INTEGER     NOT NULL DEFAULT 0,
    multiplier_bps         INTEGER     NOT NULL,
    long_context            BOOLEAN     NOT NULL DEFAULT false,
    time_price_id           UUID        REFERENCES base_model_time_prices (id) ON DELETE SET NULL,
    cost_micros             BIGINT      NOT NULL DEFAULT 0,
    merchant_earning_micros BIGINT      NOT NULL DEFAULT 0,
    platform_fee_micros     BIGINT      NOT NULL DEFAULT 0,
    status_code             INTEGER     NOT NULL,
    error_message           TEXT,
    ttft_ms                 INTEGER,
    latency_ms              INTEGER,
    client_ip               INET,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX usage_logs_user_time_idx     ON usage_logs (user_id, created_at DESC);
CREATE INDEX usage_logs_merchant_time_idx ON usage_logs (merchant_id, created_at DESC);
CREATE INDEX usage_logs_api_key_time_idx  ON usage_logs (api_key_id, created_at DESC);

COMMENT ON TABLE  usage_logs                         IS 'API 调用日志，每次请求一行，同时记录计费和分账结果';
COMMENT ON COLUMN usage_logs.id                      IS '日志 ID（自增）';
COMMENT ON COLUMN usage_logs.request_id              IS '请求 ID，全局唯一，返回给调用方便于排查';
COMMENT ON COLUMN usage_logs.user_id                 IS '调用方用户 ID';
COMMENT ON COLUMN usage_logs.api_key_id              IS '使用的 API Key ID';
COMMENT ON COLUMN usage_logs.merchant_id             IS '实际承接请求的商户 ID';
COMMENT ON COLUMN usage_logs.listing_id              IS '实际命中的上架记录 ID';
COMMENT ON COLUMN usage_logs.base_model_id           IS '调用的标准模型 ID';
COMMENT ON COLUMN usage_logs.protocol                IS '调用方使用的协议：openai / anthropic / gemini';
COMMENT ON COLUMN usage_logs.stream                  IS '是否流式请求';
COMMENT ON COLUMN usage_logs.prompt_tokens           IS '未命中缓存的输入 tokens（不含 cache_read_tokens / cache_write_5m_tokens / cache_write_1h_tokens）。OpenAI / Gemini 上游返回的总输入由网关扣除缓存部分后写入';
COMMENT ON COLUMN usage_logs.completion_tokens       IS '输出 tokens';
COMMENT ON COLUMN usage_logs.cache_read_tokens       IS '命中缓存的输入 tokens，按 cache_read_price_micros 计费';
COMMENT ON COLUMN usage_logs.cache_write_5m_tokens   IS '写入 5 分钟缓存的输入 tokens（Anthropic usage.cache_creation.ephemeral_5m_input_tokens），按 cache_write_5m_price_micros 计费；上游只返回总数 cache_creation_input_tokens 时全部记入此列；OpenAI / Gemini 恒为 0';
COMMENT ON COLUMN usage_logs.cache_write_1h_tokens   IS '写入 1 小时缓存的输入 tokens（Anthropic usage.cache_creation.ephemeral_1h_input_tokens），按 cache_write_1h_price_micros 计费；OpenAI / Gemini 恒为 0';
COMMENT ON COLUMN usage_logs.multiplier_bps          IS '调用时的商户倍率快照（基点），商户之后调价不影响历史账单';
COMMENT ON COLUMN usage_logs.long_context            IS '本次请求是否触发长上下文加价（输入 tokens 超过模型阈值）';
COMMENT ON COLUMN usage_logs.time_price_id           IS '本次请求命中的分时定价时段 ID；为空表示不在任何时段内（按原价）';
COMMENT ON COLUMN usage_logs.cost_micros             IS '开发者实付金额（micros），计算规则见 docs/billing.md';
COMMENT ON COLUMN usage_logs.merchant_earning_micros IS '商户净收益（micros）= 实付 - 平台抽成';
COMMENT ON COLUMN usage_logs.platform_fee_micros     IS '平台抽成（micros）';
COMMENT ON COLUMN usage_logs.status_code             IS '返回给调用方的 HTTP 状态码';
COMMENT ON COLUMN usage_logs.error_message           IS '失败时的错误信息';
COMMENT ON COLUMN usage_logs.ttft_ms                 IS '首字延迟 TTFT（毫秒）';
COMMENT ON COLUMN usage_logs.latency_ms              IS '请求总耗时（毫秒）';
COMMENT ON COLUMN usage_logs.client_ip               IS '调用方 IP';
COMMENT ON COLUMN usage_logs.created_at              IS '请求时间';


-- =====================================================================
-- payment_methods 充值方式
-- =====================================================================
CREATE TABLE payment_methods (
    code                 TEXT PRIMARY KEY,
    name                 TEXT        NOT NULL,
    description          TEXT,
    pay_currency         TEXT        NOT NULL DEFAULT 'USD',
    exchange_rate_micros BIGINT      NOT NULL DEFAULT 1000000 CHECK (exchange_rate_micros > 0),
    fee_bps              INTEGER     NOT NULL DEFAULT 0 CHECK (fee_bps BETWEEN 0 AND 10000),
    fee_fixed_micros     BIGINT      NOT NULL DEFAULT 0 CHECK (fee_fixed_micros >= 0),
    min_amount_micros    BIGINT      CHECK (min_amount_micros > 0),
    max_amount_micros    BIGINT      CHECK (max_amount_micros > 0),
    is_active            BOOLEAN     NOT NULL DEFAULT true,
    sort_order           INTEGER     NOT NULL DEFAULT 0,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (max_amount_micros IS NULL OR min_amount_micros IS NULL OR max_amount_micros >= min_amount_micros)
);
CREATE TRIGGER payment_methods_updated_at BEFORE UPDATE ON payment_methods
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  payment_methods                      IS '充值方式，由管理员配置。下线请停用（is_active = false），已有订单的方式不能删除';
COMMENT ON COLUMN payment_methods.code                 IS '方式编码，如 alipay / wechat / stripe，创建后不可修改';
COMMENT ON COLUMN payment_methods.name                 IS '展示名称，如 支付宝';
COMMENT ON COLUMN payment_methods.description          IS '说明，如到账时间、注意事项';
COMMENT ON COLUMN payment_methods.pay_currency         IS '用户实际支付的币种，如 CNY / USD';
COMMENT ON COLUMN payment_methods.exchange_rate_micros IS '汇率：1 USD 折合多少支付币种，×1,000,000 存整数。例：7200000 = 1 USD 付 7.20 CNY；1000000 = 1:1';
COMMENT ON COLUMN payment_methods.fee_bps              IS '充值手续费比例（基点），按到账金额计，由用户额外支付；500 = 5%';
COMMENT ON COLUMN payment_methods.fee_fixed_micros     IS '每笔固定手续费（micros，USD），与比例手续费叠加';
COMMENT ON COLUMN payment_methods.min_amount_micros    IS '单笔最低到账金额（micros），为空表示不限';
COMMENT ON COLUMN payment_methods.max_amount_micros    IS '单笔最高到账金额（micros），为空表示不限';
COMMENT ON COLUMN payment_methods.is_active            IS '是否启用';
COMMENT ON COLUMN payment_methods.sort_order           IS '展示顺序，越小越靠前';
COMMENT ON COLUMN payment_methods.created_at           IS '创建时间';
COMMENT ON COLUMN payment_methods.updated_at           IS '更新时间（触发器自动维护）';


-- =====================================================================
-- recharge_orders 充值订单
-- =====================================================================
CREATE TABLE recharge_orders (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id              UUID        NOT NULL REFERENCES users (id),
    amount_micros        BIGINT      NOT NULL CHECK (amount_micros > 0),
    pay_method           TEXT        NOT NULL REFERENCES payment_methods (code) ON DELETE RESTRICT,
    pay_currency         TEXT        NOT NULL,
    exchange_rate_micros BIGINT      NOT NULL CHECK (exchange_rate_micros > 0),
    fee_micros           BIGINT      NOT NULL CHECK (fee_micros >= 0),
    pay_amount_micros    BIGINT      NOT NULL CHECK (pay_amount_micros > 0),
    status               TEXT        NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'paid', 'failed', 'closed', 'refunded')),
    provider_trade_no    TEXT        UNIQUE,
    paid_at              TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX recharge_orders_user_time_idx ON recharge_orders (user_id, created_at DESC);
CREATE TRIGGER recharge_orders_updated_at BEFORE UPDATE ON recharge_orders
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  recharge_orders                   IS '充值订单';
COMMENT ON COLUMN recharge_orders.id                IS '订单 ID';
COMMENT ON COLUMN recharge_orders.user_id           IS '充值用户 ID';
COMMENT ON COLUMN recharge_orders.amount_micros     IS '到账金额（micros，USD），支付成功后计入钱包';
COMMENT ON COLUMN recharge_orders.pay_method        IS '充值方式编码，关联 payment_methods.code';
COMMENT ON COLUMN recharge_orders.pay_currency      IS '下单时的支付币种快照';
COMMENT ON COLUMN recharge_orders.exchange_rate_micros IS '下单时的汇率快照（1 USD 折合多少支付币种，×1,000,000），之后改汇率不影响本单';
COMMENT ON COLUMN recharge_orders.fee_micros        IS '下单时计算的手续费（micros，USD）= round(amount × fee_bps / 10000) + fee_fixed_micros';
COMMENT ON COLUMN recharge_orders.pay_amount_micros IS '用户应付金额（支付币种 micros）= round((amount_micros + fee_micros) × exchange_rate_micros / 1,000,000)';
COMMENT ON COLUMN recharge_orders.status            IS '订单状态：pending 待支付 / paid 已支付 / failed 失败 / closed 已关闭 / refunded 已退款';
COMMENT ON COLUMN recharge_orders.provider_trade_no IS '支付渠道交易号，唯一，用于回调去重和对账';
COMMENT ON COLUMN recharge_orders.paid_at           IS '支付成功时间';
COMMENT ON COLUMN recharge_orders.created_at        IS '下单时间';
COMMENT ON COLUMN recharge_orders.updated_at        IS '更新时间（触发器自动维护）';


-- =====================================================================
-- withdrawal_methods 提现方式
-- =====================================================================
CREATE TABLE withdrawal_methods (
    code                 TEXT PRIMARY KEY,
    name                 TEXT        NOT NULL,
    description          TEXT,
    account_fields       JSONB       NOT NULL DEFAULT '[]'
                         CHECK (jsonb_typeof(account_fields) = 'array'),
    payout_currency      TEXT        NOT NULL DEFAULT 'USD',
    exchange_rate_micros BIGINT      NOT NULL DEFAULT 1000000 CHECK (exchange_rate_micros > 0),
    fee_bps              INTEGER     NOT NULL DEFAULT 0 CHECK (fee_bps BETWEEN 0 AND 10000),
    fee_fixed_micros     BIGINT      NOT NULL DEFAULT 0 CHECK (fee_fixed_micros >= 0),
    min_amount_micros    BIGINT      CHECK (min_amount_micros > 0),
    max_amount_micros    BIGINT      CHECK (max_amount_micros > 0),
    is_active            BOOLEAN     NOT NULL DEFAULT true,
    sort_order           INTEGER     NOT NULL DEFAULT 0,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (max_amount_micros IS NULL OR min_amount_micros IS NULL OR max_amount_micros >= min_amount_micros)
);
CREATE TRIGGER withdrawal_methods_updated_at BEFORE UPDATE ON withdrawal_methods
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  withdrawal_methods                      IS '提现方式，由管理员配置。下线请停用（is_active = false），已有提现记录的方式不能删除';
COMMENT ON COLUMN withdrawal_methods.code                 IS '方式编码，如 alipay / bank / usdt_trc20，创建后不可修改';
COMMENT ON COLUMN withdrawal_methods.name                 IS '展示名称，如 USDT（TRC20）';
COMMENT ON COLUMN withdrawal_methods.description          IS '说明，如到账时间、注意事项';
COMMENT ON COLUMN withdrawal_methods.account_fields       IS '商户需填写的收款信息字段定义（JSON 数组），前端据此渲染表单、后端据此校验 account_info。例：[{"key":"address","label":"钱包地址","required":true}]';
COMMENT ON COLUMN withdrawal_methods.payout_currency      IS '实际打款币种，如 USD / CNY / USDT';
COMMENT ON COLUMN withdrawal_methods.exchange_rate_micros IS '汇率：1 USD 折合多少打款币种，×1,000,000 存整数。例：7200000 = 1 USD 打 7.20 CNY；998000 = 1 USD 打 0.998 USDT';
COMMENT ON COLUMN withdrawal_methods.fee_bps              IS '提现手续费比例（基点），按提现金额计，从提现金额中扣除；500 = 5%';
COMMENT ON COLUMN withdrawal_methods.fee_fixed_micros     IS '每笔固定手续费（micros，USD），与比例手续费叠加';
COMMENT ON COLUMN withdrawal_methods.min_amount_micros    IS '单笔最低提现金额（micros），为空表示不限';
COMMENT ON COLUMN withdrawal_methods.max_amount_micros    IS '单笔最高提现金额（micros），为空表示不限';
COMMENT ON COLUMN withdrawal_methods.is_active            IS '是否启用';
COMMENT ON COLUMN withdrawal_methods.sort_order           IS '展示顺序，越小越靠前';
COMMENT ON COLUMN withdrawal_methods.created_at           IS '创建时间';
COMMENT ON COLUMN withdrawal_methods.updated_at           IS '更新时间（触发器自动维护）';


-- =====================================================================
-- withdrawals 商户提现
-- =====================================================================
CREATE TABLE withdrawals (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    merchant_id          UUID        NOT NULL REFERENCES merchants (id),
    amount_micros        BIGINT      NOT NULL CHECK (amount_micros > 0),
    method               TEXT        NOT NULL REFERENCES withdrawal_methods (code) ON DELETE RESTRICT,
    account_info         JSONB       NOT NULL,
    fee_micros           BIGINT      NOT NULL CHECK (fee_micros >= 0),
    payout_currency      TEXT        NOT NULL,
    exchange_rate_micros BIGINT      NOT NULL CHECK (exchange_rate_micros > 0),
    payout_amount_micros BIGINT      NOT NULL CHECK (payout_amount_micros > 0),
    status               TEXT        NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'approved', 'rejected', 'paid')),
    reviewed_by          UUID        REFERENCES users (id),
    reviewed_at          TIMESTAMPTZ,
    reject_reason        TEXT,
    paid_at              TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (fee_micros < amount_micros)
);
CREATE INDEX withdrawals_merchant_time_idx ON withdrawals (merchant_id, created_at DESC);
CREATE INDEX withdrawals_pending_idx ON withdrawals (created_at) WHERE status = 'pending';
CREATE TRIGGER withdrawals_updated_at BEFORE UPDATE ON withdrawals
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  withdrawals               IS '商户提现申请。申请时冻结金额，打款后核销，驳回则解冻';
COMMENT ON COLUMN withdrawals.id            IS '提现申请 ID';
COMMENT ON COLUMN withdrawals.merchant_id   IS '申请商户 ID';
COMMENT ON COLUMN withdrawals.amount_micros IS '提现金额（micros，USD），申请时从钱包冻结，含手续费';
COMMENT ON COLUMN withdrawals.method        IS '提现方式编码，关联 withdrawal_methods.code';
COMMENT ON COLUMN withdrawals.account_info  IS '收款账户信息（JSON），按 withdrawal_methods.account_fields 填写，申请时快照';
COMMENT ON COLUMN withdrawals.fee_micros    IS '申请时计算的手续费（micros，USD）= round(amount × fee_bps / 10000) + fee_fixed_micros，必须小于提现金额';
COMMENT ON COLUMN withdrawals.payout_currency IS '申请时的打款币种快照';
COMMENT ON COLUMN withdrawals.exchange_rate_micros IS '申请时的汇率快照（1 USD 折合多少打款币种，×1,000,000），之后改汇率不影响本单';
COMMENT ON COLUMN withdrawals.payout_amount_micros IS '实际打款金额（打款币种 micros）= round((amount_micros - fee_micros) × exchange_rate_micros / 1,000,000)';
COMMENT ON COLUMN withdrawals.status        IS '提现状态：pending 待审核 / approved 已通过待打款 / rejected 已驳回 / paid 已打款';
COMMENT ON COLUMN withdrawals.reviewed_by   IS '审核人（管理员用户 ID）';
COMMENT ON COLUMN withdrawals.reviewed_at   IS '审核时间';
COMMENT ON COLUMN withdrawals.reject_reason IS '驳回原因';
COMMENT ON COLUMN withdrawals.paid_at       IS '打款完成时间';
COMMENT ON COLUMN withdrawals.created_at    IS '申请时间';
COMMENT ON COLUMN withdrawals.updated_at    IS '更新时间（触发器自动维护）';
