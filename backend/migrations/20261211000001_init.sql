CREATE FUNCTION set_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$;

CREATE TABLE api_key_bindings (
    api_key_id uuid NOT NULL,
    channel_id uuid NOT NULL,
    "position" integer NOT NULL,
    weight integer DEFAULT 1 NOT NULL,
    CONSTRAINT api_key_bindings_position_check CHECK (("position" >= 0)),
    CONSTRAINT api_key_bindings_weight_check CHECK (((weight >= 1) AND (weight <= 1000)))
);

COMMENT ON TABLE api_key_bindings IS 'API Key 在「指定线路」模式下绑定的线路（渠道）';
COMMENT ON COLUMN api_key_bindings.api_key_id IS '所属 API Key ID';
COMMENT ON COLUMN api_key_bindings.channel_id IS '绑定的线路（渠道）ID';
COMMENT ON COLUMN api_key_bindings."position" IS '优先级顺序，从 0 开始，越小越优先（会话优先模式按此顺序选择）';
COMMENT ON COLUMN api_key_bindings.weight IS '负载均衡权重，1-1000';

CREATE TABLE api_key_routing (
    api_key_id uuid NOT NULL,
    mode text NOT NULL,
    smart_preset text DEFAULT 'recommended'::text NOT NULL,
    smart_min_multiplier_bps integer,
    smart_max_multiplier_bps integer,
    smart_min_cache_hit_bps integer,
    smart_min_success_rate_bps integer,
    smart_max_ttft_ms integer,
    smart_session_cache_margin_bps integer,
    smart_session_success_margin_bps integer,
    dispatch_strategy text DEFAULT 'session_first'::text NOT NULL,
    max_acceptable_multiplier_bps integer,
    auto_fallback boolean DEFAULT false NOT NULL,
    fallback_min_multiplier_bps integer,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT api_key_routing_check CHECK (((smart_min_multiplier_bps IS NULL) OR (smart_max_multiplier_bps IS NULL) OR (smart_min_multiplier_bps <= smart_max_multiplier_bps))),
    CONSTRAINT api_key_routing_check1 CHECK (((fallback_min_multiplier_bps IS NULL) OR (max_acceptable_multiplier_bps IS NULL) OR (fallback_min_multiplier_bps <= max_acceptable_multiplier_bps))),
    CONSTRAINT api_key_routing_dispatch_strategy_check CHECK ((dispatch_strategy = ANY (ARRAY['session_first'::text, 'load_balance'::text]))),
    CONSTRAINT api_key_routing_fallback_min_multiplier_bps_check CHECK (((fallback_min_multiplier_bps >= 10) AND (fallback_min_multiplier_bps <= 50000))),
    CONSTRAINT api_key_routing_max_acceptable_multiplier_bps_check CHECK (((max_acceptable_multiplier_bps >= 10) AND (max_acceptable_multiplier_bps <= 50000))),
    CONSTRAINT api_key_routing_mode_check CHECK ((mode = ANY (ARRAY['smart'::text, 'channels'::text]))),
    CONSTRAINT api_key_routing_smart_max_multiplier_bps_check CHECK (((smart_max_multiplier_bps >= 10) AND (smart_max_multiplier_bps <= 50000))),
    CONSTRAINT api_key_routing_smart_max_ttft_ms_check CHECK (((smart_max_ttft_ms >= 1) AND (smart_max_ttft_ms <= 600000))),
    CONSTRAINT api_key_routing_smart_min_cache_hit_bps_check CHECK (((smart_min_cache_hit_bps >= 0) AND (smart_min_cache_hit_bps <= 10000))),
    CONSTRAINT api_key_routing_smart_min_multiplier_bps_check CHECK (((smart_min_multiplier_bps >= 10) AND (smart_min_multiplier_bps <= 50000))),
    CONSTRAINT api_key_routing_smart_min_success_rate_bps_check CHECK (((smart_min_success_rate_bps >= 0) AND (smart_min_success_rate_bps <= 10000))),
    CONSTRAINT api_key_routing_smart_preset_check CHECK ((smart_preset = ANY (ARRAY['recommended'::text, 'cheapest'::text, 'cache'::text, 'fastest'::text, 'custom'::text]))),
    CONSTRAINT api_key_routing_smart_session_cache_margin_bps_check CHECK (((smart_session_cache_margin_bps >= 0) AND (smart_session_cache_margin_bps <= 10000))),
    CONSTRAINT api_key_routing_smart_session_success_margin_bps_check CHECK (((smart_session_success_margin_bps >= 0) AND (smart_session_success_margin_bps <= 10000)))
);

COMMENT ON TABLE api_key_routing IS 'API Key 路由策略，每个 Key 一行；mode 决定网关按智能路由还是按绑定线路选择上游';
COMMENT ON COLUMN api_key_routing.api_key_id IS '所属 API Key ID';
COMMENT ON COLUMN api_key_routing.mode IS '路由模式：smart 智能路由（按条件在全部在售线路中自动选择）/ channels 指定线路（按 api_key_bindings 选择）';
COMMENT ON COLUMN api_key_routing.smart_preset IS '智能路由预设：recommended 平台推荐 / cheapest 价格优先 / cache 缓存命中优先 / fastest 低延迟优先 / custom 自定义';
COMMENT ON COLUMN api_key_routing.smart_min_multiplier_bps IS '智能路由：可选线路的最低倍率（基点，10000 = 1.0x），为空不限';
COMMENT ON COLUMN api_key_routing.smart_max_multiplier_bps IS '智能路由：可选线路的最高倍率（基点），为空不限';
COMMENT ON COLUMN api_key_routing.smart_min_cache_hit_bps IS '智能路由：缓存命中率下限（基点，10000 = 100%），为空不限';
COMMENT ON COLUMN api_key_routing.smart_min_success_rate_bps IS '智能路由：成功率下限（基点），为空不限';
COMMENT ON COLUMN api_key_routing.smart_max_ttft_ms IS '智能路由：首字延迟上限（毫秒），为空不限';
COMMENT ON COLUMN api_key_routing.smart_session_cache_margin_bps IS '智能路由：已有会话的缓存命中率容差（百分点 × 100），避免会话因指标抖动频繁切换线路';
COMMENT ON COLUMN api_key_routing.smart_session_success_margin_bps IS '智能路由：已有会话的成功率容差（百分点 × 100）';
COMMENT ON COLUMN api_key_routing.dispatch_strategy IS '指定线路：分发方式，session_first 会话优先（按顺序）/ load_balance 负载均衡（按权重）';
COMMENT ON COLUMN api_key_routing.max_acceptable_multiplier_bps IS '指定线路：最高可接受倍率（基点），绑定线路调价超过时不再路由，为空不限';
COMMENT ON COLUMN api_key_routing.auto_fallback IS '自动兜底。指定线路：绑定线路都不可用时改用其他线路；智能路由：没有可用的达标线路时放宽缓存命中率、成功率和首字延迟要求，倍率范围仍然生效';
COMMENT ON COLUMN api_key_routing.fallback_min_multiplier_bps IS '指定线路：自动兜底时可选线路的最低倍率（基点），为空不限';
COMMENT ON COLUMN api_key_routing.updated_at IS '更新时间（触发器自动维护）';

CREATE TABLE api_keys (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    name text NOT NULL,
    key_prefix text NOT NULL,
    key_hash bytea NOT NULL,
    monthly_limit_micros bigint,
    allowed_models text[],
    status text DEFAULT 'active'::text NOT NULL,
    last_used_at timestamp with time zone,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    allow_balance_query boolean DEFAULT true NOT NULL,
    ip_whitelist text[] DEFAULT '{}'::text[] NOT NULL,
    ip_blacklist text[] DEFAULT '{}'::text[] NOT NULL,
    key_ciphertext bytea,
    key_nonce bytea,
    CONSTRAINT api_keys_ciphertext_pair CHECK (((key_ciphertext IS NULL) = (key_nonce IS NULL))),
    CONSTRAINT api_keys_monthly_limit_micros_check CHECK ((monthly_limit_micros > 0)),
    CONSTRAINT api_keys_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text, 'revoked'::text])))
);

COMMENT ON TABLE api_keys IS '开发者 API Key。完整 Key 只在创建时显示一次，库里只存哈希';
COMMENT ON COLUMN api_keys.id IS 'Key ID';
COMMENT ON COLUMN api_keys.user_id IS '所属用户 ID';
COMMENT ON COLUMN api_keys.name IS 'Key 名称，如 生产环境主力 Key';
COMMENT ON COLUMN api_keys.key_prefix IS 'Key 前缀，用于列表展示和辨认，如 nx-live-8a9f';
COMMENT ON COLUMN api_keys.key_hash IS '完整 Key 的 SHA-256 哈希，网关鉴权时比对';
COMMENT ON COLUMN api_keys.monthly_limit_micros IS '月度消费上限（micros），为空表示不限';
COMMENT ON COLUMN api_keys.allowed_models IS '允许调用的标准模型 ID 白名单，为空表示不限';
COMMENT ON COLUMN api_keys.status IS 'Key 状态：active 启用 / disabled 已禁用 / revoked 已吊销（不可恢复）';
COMMENT ON COLUMN api_keys.last_used_at IS '最后使用时间';
COMMENT ON COLUMN api_keys.expires_at IS '过期时间，为空表示永不过期';
COMMENT ON COLUMN api_keys.created_at IS '创建时间';
COMMENT ON COLUMN api_keys.updated_at IS '更新时间（触发器自动维护）';
COMMENT ON COLUMN api_keys.allow_balance_query IS '是否允许使用该 Key 调用余额查询接口';
COMMENT ON COLUMN api_keys.ip_whitelist IS '允许调用的来源 IP / CIDR 白名单，为空表示不限制来源 IP';
COMMENT ON COLUMN api_keys.ip_blacklist IS '禁止调用的来源 IP / CIDR 黑名单（优先于白名单生效），为空表示不拦截';
COMMENT ON COLUMN api_keys.key_ciphertext IS '完整 Key 的 AES-256-GCM 密文，供用户随时复制；早期创建或已吊销的 Key 为空';
COMMENT ON COLUMN api_keys.key_nonce IS '加密 key_ciphertext 使用的随机 nonce';

CREATE TABLE base_model_tags (
    base_model_id text NOT NULL,
    tag_id text NOT NULL
);

COMMENT ON TABLE base_model_tags IS '模型与标签的多对多关联，一个模型可以有多个标签';
COMMENT ON COLUMN base_model_tags.base_model_id IS '标准模型 ID';
COMMENT ON COLUMN base_model_tags.tag_id IS '标签 ID';

CREATE TABLE base_model_time_prices (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    base_model_id text NOT NULL,
    name text NOT NULL,
    start_time time without time zone NOT NULL,
    end_time time without time zone NOT NULL,
    timezone text DEFAULT 'Asia/Shanghai'::text NOT NULL,
    input_multiplier_bps integer NOT NULL,
    output_multiplier_bps integer NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT base_model_time_prices_check CHECK ((start_time <> end_time)),
    CONSTRAINT base_model_time_prices_input_multiplier_bps_check CHECK ((input_multiplier_bps > 0)),
    CONSTRAINT base_model_time_prices_output_multiplier_bps_check CHECK ((output_multiplier_bps > 0))
);

COMMENT ON TABLE base_model_time_prices IS '模型分时定价（峰谷价 / 闲时优惠）。一个模型可配多个时段，同一模型的时段不能重叠（管理后台保存时校验）；不在任何时段内按原价';
COMMENT ON COLUMN base_model_time_prices.id IS '时段 ID';
COMMENT ON COLUMN base_model_time_prices.base_model_id IS '对应的平台标准模型 ID';
COMMENT ON COLUMN base_model_time_prices.name IS '时段名称，如 夜间闲时优惠、高峰时段';
COMMENT ON COLUMN base_model_time_prices.start_time IS '开始时间（含），按 timezone 时区解释；以网关收到请求的时间判断';
COMMENT ON COLUMN base_model_time_prices.end_time IS '结束时间（不含）。小于 start_time 表示跨零点，如 22:00 ~ 06:00';
COMMENT ON COLUMN base_model_time_prices.timezone IS '时段所用时区（IANA 名称），默认 Asia/Shanghai';
COMMENT ON COLUMN base_model_time_prices.input_multiplier_bps IS '该时段输入价倍数（基点）：5000 = 5 折，10000 = 原价，15000 = 1.5 倍';
COMMENT ON COLUMN base_model_time_prices.output_multiplier_bps IS '该时段输出价倍数（基点）';
COMMENT ON COLUMN base_model_time_prices.is_active IS '是否启用';
COMMENT ON COLUMN base_model_time_prices.created_at IS '创建时间';
COMMENT ON COLUMN base_model_time_prices.updated_at IS '更新时间（触发器自动维护）';

CREATE TABLE base_models (
    id text NOT NULL,
    display_name text NOT NULL,
    vendor text NOT NULL,
    description text,
    context_length integer,
    input_price_micros bigint NOT NULL,
    output_price_micros bigint NOT NULL,
    cache_read_price_micros bigint,
    cache_write_5m_price_micros bigint,
    cache_write_1h_price_micros bigint,
    long_context_enabled boolean DEFAULT false NOT NULL,
    long_context_threshold integer,
    long_context_input_multiplier_bps integer DEFAULT 20000 NOT NULL,
    long_context_output_multiplier_bps integer DEFAULT 20000 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    price_source_key text,
    CONSTRAINT base_models_cache_read_price_micros_check CHECK ((cache_read_price_micros >= 0)),
    CONSTRAINT base_models_cache_write_1h_price_micros_check CHECK ((cache_write_1h_price_micros >= 0)),
    CONSTRAINT base_models_cache_write_5m_price_micros_check CHECK ((cache_write_5m_price_micros >= 0)),
    CONSTRAINT base_models_input_price_micros_check CHECK ((input_price_micros >= 0)),
    CONSTRAINT base_models_long_context_input_multiplier_bps_check CHECK ((long_context_input_multiplier_bps >= 10000)),
    CONSTRAINT base_models_long_context_output_multiplier_bps_check CHECK ((long_context_output_multiplier_bps >= 10000)),
    CONSTRAINT base_models_long_context_threshold_check CHECK ((long_context_threshold > 0)),
    CONSTRAINT base_models_long_context_threshold_required CHECK (((NOT long_context_enabled) OR (long_context_threshold IS NOT NULL))),
    CONSTRAINT base_models_output_price_micros_check CHECK ((output_price_micros >= 0))
);

COMMENT ON TABLE base_models IS '平台标准模型目录，由管理员维护；商户只能从这里选择模型上架';
COMMENT ON COLUMN base_models.id IS '标准模型 ID，开发者调用时使用，如 claude-3-7-sonnet';
COMMENT ON COLUMN base_models.display_name IS '展示名称，如 Claude 3.7 Sonnet';
COMMENT ON COLUMN base_models.vendor IS '模型厂商，如 Anthropic / OpenAI / Google';
COMMENT ON COLUMN base_models.description IS '模型简介';
COMMENT ON COLUMN base_models.context_length IS '上下文长度（tokens）';
COMMENT ON COLUMN base_models.input_price_micros IS '基准输入价，micros / 100 万 tokens。例：3000000 = $3.00';
COMMENT ON COLUMN base_models.output_price_micros IS '基准输出价，micros / 100 万 tokens';
COMMENT ON COLUMN base_models.cache_read_price_micros IS '基准缓存读取价（命中缓存的输入），micros / 100 万 tokens；为空表示该模型不支持缓存';
COMMENT ON COLUMN base_models.cache_write_5m_price_micros IS '基准 5 分钟缓存写入价（Anthropic 官方为输入价 1.25 倍），micros / 100 万 tokens；为空表示无单独写入价，按输入价计';
COMMENT ON COLUMN base_models.cache_write_1h_price_micros IS '基准 1 小时缓存写入价（Anthropic 官方为输入价 2 倍），micros / 100 万 tokens；为空表示不支持 1 小时缓存，若上游仍返回该用量则按输入价计';
COMMENT ON COLUMN base_models.long_context_enabled IS '是否开启长上下文加价。开启后，单次请求输入 tokens（含缓存读写）超过阈值时，整次请求按加价价格计费';
COMMENT ON COLUMN base_models.long_context_threshold IS '长上下文加价阈值（输入 tokens），如 200000 表示超过 200K 开始加价；开启加价时必填';
COMMENT ON COLUMN base_models.long_context_input_multiplier_bps IS '超过阈值后输入价的加价倍数（基点），默认 20000 = 2 倍，最低 10000 = 1 倍';
COMMENT ON COLUMN base_models.long_context_output_multiplier_bps IS '超过阈值后输出价的加价倍数（基点），默认 20000 = 2 倍，最低 10000 = 1 倍';
COMMENT ON COLUMN base_models.is_active IS '是否开放上架和调用';
COMMENT ON COLUMN base_models.created_at IS '创建时间';
COMMENT ON COLUMN base_models.updated_at IS '更新时间（触发器自动维护）';

CREATE TABLE channel_tiers (
    id text NOT NULL,
    vendor text NOT NULL,
    name text NOT NULL,
    description text,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT channel_tiers_id_check CHECK ((id ~ '^[a-z0-9][a-z0-9-]{0,63}$'::text))
);

COMMENT ON TABLE channel_tiers IS '渠道类型字典，由平台配置（如 OpenAI 下的 Team / Plus / Pro / Key），商户接入渠道时只能从中选择';
COMMENT ON COLUMN channel_tiers.id IS '类型唯一标识，自动生成或指定，如 openai-pro';
COMMENT ON COLUMN channel_tiers.vendor IS '所属模型厂商，如 OpenAI / Anthropic / Google';
COMMENT ON COLUMN channel_tiers.name IS '类型显示名称，如 Pro';
COMMENT ON COLUMN channel_tiers.description IS '类型说明，展示给商户和用户';
COMMENT ON COLUMN channel_tiers.sort_order IS '排序值，越小越靠前';
COMMENT ON COLUMN channel_tiers.is_active IS '是否启用，停用后商户不能再选择，已接入的渠道不受影响';
COMMENT ON COLUMN channel_tiers.created_at IS '创建时间';
COMMENT ON COLUMN channel_tiers.updated_at IS '更新时间（触发器自动维护）';

CREATE TABLE channels (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    name text NOT NULL,
    protocol text NOT NULL,
    base_url text NOT NULL,
    api_key_ciphertext bytea NOT NULL,
    api_key_nonce bytea NOT NULL,
    api_key_hint text NOT NULL,
    rpm_limit integer,
    status text DEFAULT 'active'::text NOT NULL,
    last_latency_ms integer,
    last_checked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    last_error text,
    tier_id text,
    tier_seq integer,
    breaker_tripped_at timestamp with time zone,
    breaker_reason text,
    description text,
    CONSTRAINT channels_protocol_check CHECK ((protocol = ANY (ARRAY['openai'::text, 'anthropic'::text, 'gemini'::text]))),
    CONSTRAINT channels_rpm_limit_check CHECK ((rpm_limit > 0)),
    CONSTRAINT channels_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text, 'unhealthy'::text]))),
    CONSTRAINT channels_tier_pair CHECK (((tier_id IS NULL) = (tier_seq IS NULL))),
    CONSTRAINT channels_tier_seq_check CHECK ((tier_seq > 0))
);

COMMENT ON TABLE channels IS '商户的上游渠道（官方 Key、Azure、Vertex、自建集群等）';
COMMENT ON COLUMN channels.id IS '渠道 ID';
COMMENT ON COLUMN channels.merchant_id IS '所属商户 ID';
COMMENT ON COLUMN channels.name IS '历史渠道名称；绑定渠道类型后由系统按「商户前缀 - 类型」生成，同类型多条时为「商户前缀 - 类型-编号」';
COMMENT ON COLUMN channels.protocol IS '上游协议：openai / anthropic / gemini';
COMMENT ON COLUMN channels.base_url IS '上游接口地址，如 https://api.anthropic.com/v1';
COMMENT ON COLUMN channels.api_key_ciphertext IS '上游 API Key 密文（AES-256-GCM），明文不落库';
COMMENT ON COLUMN channels.api_key_nonce IS 'AES-GCM 加密用的随机 nonce（12 字节）';
COMMENT ON COLUMN channels.api_key_hint IS '脱敏后的 Key，仅用于展示，如 sk-ant-***9f2a';
COMMENT ON COLUMN channels.rpm_limit IS '渠道每分钟请求上限，为空表示不限';
COMMENT ON COLUMN channels.status IS '渠道状态：active 正常 / disabled 已停用 / unhealthy 健康检查失败（自动熔断）';
COMMENT ON COLUMN channels.last_latency_ms IS '最近一次测速延迟（毫秒）';
COMMENT ON COLUMN channels.last_checked_at IS '最近一次健康检查时间';
COMMENT ON COLUMN channels.created_at IS '创建时间';
COMMENT ON COLUMN channels.updated_at IS '更新时间（触发器自动维护）';
COMMENT ON COLUMN channels.last_error IS '最近一次测速失败的原因，成功后清空';
COMMENT ON COLUMN channels.tier_id IS '渠道类型 ID，商户从平台配置的渠道类型中选择；为空表示历史未分类渠道';
COMMENT ON COLUMN channels.tier_seq IS '同一商户同一类型下的自动编号，从 1 开始；仅 1 条时展示为「S001 - Pro」，多条时展示为「S001 - Pro-1」';
COMMENT ON COLUMN channels.breaker_tripped_at IS '自动熔断时间：探测成功率低于阈值时渠道被自动停用（status = disabled）并记录此时间；为空表示非熔断停用。商户重新启用后清空';
COMMENT ON COLUMN channels.breaker_reason IS '自动熔断原因（首个失败详情，截断），商户重新启用后清空';
COMMENT ON COLUMN channels.description IS '渠道描述（如上游稳定性、适用场景说明），展示在模型广场卡片';

CREATE TABLE email_settings (
    id boolean DEFAULT true NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    host text,
    port integer,
    tls_mode text DEFAULT 'tls'::text NOT NULL,
    username text,
    password_ciphertext bytea,
    password_nonce bytea,
    password_hint text,
    from_name text,
    from_address text,
    site_url text,
    code_ttl_minutes integer DEFAULT 10 NOT NULL,
    reset_ttl_minutes integer DEFAULT 30 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    code_subject text,
    code_body text,
    reset_subject text,
    reset_body text,
    CONSTRAINT email_settings_check CHECK (((password_ciphertext IS NULL) = (password_nonce IS NULL))),
    CONSTRAINT email_settings_check1 CHECK (((enabled = false) OR ((host IS NOT NULL) AND (port IS NOT NULL) AND (username IS NOT NULL) AND (password_ciphertext IS NOT NULL) AND (password_nonce IS NOT NULL) AND (from_address IS NOT NULL) AND (site_url IS NOT NULL)))),
    CONSTRAINT email_settings_code_ttl_minutes_check CHECK (((code_ttl_minutes >= 1) AND (code_ttl_minutes <= 1440))),
    CONSTRAINT email_settings_id_check CHECK (id),
    CONSTRAINT email_settings_port_check CHECK (((port IS NULL) OR ((port >= 1) AND (port <= 65535)))),
    CONSTRAINT email_settings_reset_ttl_minutes_check CHECK (((reset_ttl_minutes >= 1) AND (reset_ttl_minutes <= 1440))),
    CONSTRAINT email_settings_tls_mode_check CHECK ((tls_mode = ANY (ARRAY['tls'::text, 'starttls'::text, 'none'::text])))
);

COMMENT ON TABLE email_settings IS '邮箱发送配置，单行表（id 恒为 TRUE）；启用后同时开放邮箱验证码注册与忘记密码';
COMMENT ON COLUMN email_settings.id IS '单行主键，恒为 TRUE';
COMMENT ON COLUMN email_settings.enabled IS '是否启用邮件服务；启用时必须已填好 SMTP 与发件配置';
COMMENT ON COLUMN email_settings.host IS 'SMTP 服务器地址';
COMMENT ON COLUMN email_settings.port IS 'SMTP 服务器端口';
COMMENT ON COLUMN email_settings.tls_mode IS '加密方式：tls（SSL/TLS，如 465）/ starttls（如 587）/ none';
COMMENT ON COLUMN email_settings.username IS 'SMTP 登录用户名';
COMMENT ON COLUMN email_settings.password_ciphertext IS 'SMTP 密码的 AES-256-GCM 密文';
COMMENT ON COLUMN email_settings.password_nonce IS '加密 SMTP 密码使用的随机 nonce';
COMMENT ON COLUMN email_settings.password_hint IS 'SMTP 密码的脱敏提示，保存后不再明文返回';
COMMENT ON COLUMN email_settings.from_name IS '发件人显示名称';
COMMENT ON COLUMN email_settings.from_address IS '发件人邮箱地址';
COMMENT ON COLUMN email_settings.site_url IS '前端站点根地址，用于拼接重置密码链接';
COMMENT ON COLUMN email_settings.code_ttl_minutes IS '注册邮箱验证码有效期（分钟）';
COMMENT ON COLUMN email_settings.reset_ttl_minutes IS '重置密码链接有效期（分钟）';
COMMENT ON COLUMN email_settings.updated_by IS '最近修改人（管理员用户 ID）';
COMMENT ON COLUMN email_settings.updated_at IS '更新时间（触发器自动维护）';
COMMENT ON COLUMN email_settings.code_subject IS '注册验证码邮件标题模板，留空使用默认模板；支持 {{site_name}} {{code}} {{minutes}}';
COMMENT ON COLUMN email_settings.code_body IS '注册验证码邮件正文模板（HTML），留空使用默认模板；支持 {{site_name}} {{code}} {{minutes}}';
COMMENT ON COLUMN email_settings.reset_subject IS '重置密码邮件标题模板，留空使用默认模板；支持 {{site_name}} {{reset_link}} {{minutes}}';
COMMENT ON COLUMN email_settings.reset_body IS '重置密码邮件正文模板（HTML），留空使用默认模板；支持 {{site_name}} {{reset_link}} {{minutes}}';

CREATE TABLE ledger_entries (
    id bigint NOT NULL,
    wallet_id uuid NOT NULL,
    kind text NOT NULL,
    amount_micros bigint NOT NULL,
    balance_after_micros bigint NOT NULL,
    ref_type text,
    ref_id text,
    memo text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    operator_id uuid,
    CONSTRAINT ledger_entries_kind_check CHECK ((kind = ANY (ARRAY['recharge'::text, 'usage'::text, 'earning'::text, 'withdraw_freeze'::text, 'withdraw_release'::text, 'withdraw_paid'::text, 'refund'::text, 'adjustment'::text])))
);

COMMENT ON TABLE ledger_entries IS '资金流水账本，只插入不修改不删除。余额的每一次变动都必须对应一条流水';
COMMENT ON COLUMN ledger_entries.id IS '流水 ID（自增）';
COMMENT ON COLUMN ledger_entries.wallet_id IS '钱包 ID';
COMMENT ON COLUMN ledger_entries.kind IS '流水类型：recharge 充值 / usage 调用扣费 / earning 商户收益入账 / withdraw_freeze 提现冻结 / withdraw_release 提现解冻 / withdraw_paid 提现完成 / refund 退款 / adjustment 人工调账';
COMMENT ON COLUMN ledger_entries.amount_micros IS '变动金额（micros），正数入账，负数出账';
COMMENT ON COLUMN ledger_entries.balance_after_micros IS '变动后的钱包余额（micros），用于对账';
COMMENT ON COLUMN ledger_entries.ref_type IS '关联业务类型，如 usage_log / recharge_order / withdrawal';
COMMENT ON COLUMN ledger_entries.ref_id IS '关联业务 ID。与 wallet_id、kind、ref_type 组合唯一，防止重复记账';
COMMENT ON COLUMN ledger_entries.memo IS '备注';
COMMENT ON COLUMN ledger_entries.created_at IS '记账时间';
COMMENT ON COLUMN ledger_entries.operator_id IS '操作人（管理员）用户 ID，仅人工调账等后台操作写入；系统自动记账为空';

ALTER TABLE ledger_entries ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME ledger_entries_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE listing_metrics (
    listing_id uuid NOT NULL,
    probe_total integer DEFAULT 0 NOT NULL,
    probe_ok integer DEFAULT 0 NOT NULL,
    request_total integer DEFAULT 0 NOT NULL,
    request_ok integer DEFAULT 0 NOT NULL,
    avg_ttft_ms integer,
    ttft_samples integer DEFAULT 0 NOT NULL,
    tps double precision,
    cache_hit_bps integer,
    timeline_24h text[] DEFAULT '{}'::text[] NOT NULL,
    last_probe_ok boolean,
    last_probe_at timestamp with time zone,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);

COMMENT ON TABLE listing_metrics IS '模型近 24 小时质量指标汇总，monitor 进程每轮探测后重算，供接口直接读取';
COMMENT ON COLUMN listing_metrics.listing_id IS '上架记录 ID';
COMMENT ON COLUMN listing_metrics.probe_total IS '近 24 小时探测次数';
COMMENT ON COLUMN listing_metrics.probe_ok IS '近 24 小时探测成功次数，可用度 = probe_ok / probe_total';
COMMENT ON COLUMN listing_metrics.request_total IS '近 24 小时真实请求数（usage_logs）';
COMMENT ON COLUMN listing_metrics.request_ok IS '近 24 小时真实请求成功数（HTTP 2xx）';
COMMENT ON COLUMN listing_metrics.avg_ttft_ms IS '近 24 小时平均首字延迟（毫秒），合并真实请求与探测的成功样本；无样本为空';
COMMENT ON COLUMN listing_metrics.ttft_samples IS '参与首字统计的样本数';
COMMENT ON COLUMN listing_metrics.tps IS '近 24 小时输出速度（tokens/秒），仅来自探测：总输出 tokens / 总生成耗时（总耗时 - 首字）；无样本为空';
COMMENT ON COLUMN listing_metrics.cache_hit_bps IS '近 24 小时缓存命中率（基点，10000 = 100%），仅来自真实请求：缓存读取 tokens / 总输入 tokens；用户没有使用缓存时为空';
COMMENT ON COLUMN listing_metrics.timeline_24h IS '近 24 小时每小时探测状态，按时间从早到晚 24 项：ok 全部成功 / warn 部分失败 / err 全部失败 / none 无探测';
COMMENT ON COLUMN listing_metrics.last_probe_ok IS '最近一次探测是否成功';
COMMENT ON COLUMN listing_metrics.last_probe_at IS '最近一次探测时间';
COMMENT ON COLUMN listing_metrics.updated_at IS '汇总时间';

CREATE TABLE listing_probes (
    id bigint NOT NULL,
    listing_id uuid NOT NULL,
    channel_id uuid NOT NULL,
    base_model_id text NOT NULL,
    upstream_model text NOT NULL,
    ok boolean NOT NULL,
    error_kind text,
    status_code integer,
    error_message text,
    ttft_ms integer,
    latency_ms integer,
    completion_tokens integer,
    tokens_estimated boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT listing_probes_check CHECK ((ok = (error_kind IS NULL))),
    CONSTRAINT listing_probes_error_kind_check CHECK ((error_kind = ANY (ARRAY['timeout'::text, 'connect'::text, 'auth'::text, 'rate_limited'::text, 'http'::text, 'stream'::text, 'invalid_url'::text, 'model_unsupported'::text])))
);

COMMENT ON TABLE listing_probes IS '模型探测记录，monitor 进程定时对每个在售模型发一次流式请求，每次一行';
COMMENT ON COLUMN listing_probes.id IS '探测记录 ID（自增）';
COMMENT ON COLUMN listing_probes.listing_id IS '被探测的上架记录 ID';
COMMENT ON COLUMN listing_probes.channel_id IS '上架记录所属渠道 ID';
COMMENT ON COLUMN listing_probes.base_model_id IS '标准模型 ID（快照）';
COMMENT ON COLUMN listing_probes.upstream_model IS '实际请求上游使用的模型名（快照）';
COMMENT ON COLUMN listing_probes.ok IS '是否成功：HTTP 2xx 且流式响应正常结束';
COMMENT ON COLUMN listing_probes.error_kind IS '失败分类：timeout 超时 / connect 连接失败 / auth 鉴权失败 / rate_limited 被限流 / http 其他 HTTP 错误 / stream 流解析或中断 / invalid_url 地址不合法 / model_unsupported 上游不支持该模型（连续多轮会自动下架）';
COMMENT ON COLUMN listing_probes.status_code IS '上游 HTTP 状态码，未拿到响应时为空';
COMMENT ON COLUMN listing_probes.error_message IS '失败详情（截断）';
COMMENT ON COLUMN listing_probes.ttft_ms IS '首字延迟（毫秒）：发出请求到收到第一个输出片段';
COMMENT ON COLUMN listing_probes.latency_ms IS '请求总耗时（毫秒）';
COMMENT ON COLUMN listing_probes.completion_tokens IS '输出 tokens，用于计算 TPS';
COMMENT ON COLUMN listing_probes.tokens_estimated IS '上游流式响应未返回 usage 时为 true，此时 completion_tokens 按输出片段数估算';
COMMENT ON COLUMN listing_probes.created_at IS '探测时间';

ALTER TABLE listing_probes ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME listing_probes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE listing_quality_probes (
    id bigint NOT NULL,
    listing_id uuid NOT NULL,
    channel_id uuid NOT NULL,
    base_model_id text NOT NULL,
    upstream_model text NOT NULL,
    kind text NOT NULL,
    rule_id uuid,
    model_source text NOT NULL,
    reasoning_effort text,
    verdict text NOT NULL,
    reasons text[] DEFAULT '{}'::text[] NOT NULL,
    error_kind text,
    status_code integer,
    nonce text NOT NULL,
    scene text,
    expected_answer integer,
    answer integer,
    prompt text NOT NULL,
    output text,
    svg text,
    svg_elements integer,
    truncated boolean DEFAULT false NOT NULL,
    ttft_ms integer,
    latency_ms integer,
    completion_tokens integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT listing_quality_probes_kind_check CHECK ((kind = ANY (ARRAY['candy'::text, 'pelican'::text]))),
    CONSTRAINT listing_quality_probes_model_source_check CHECK ((model_source = ANY (ARRAY['primary'::text, 'fallback'::text, 'any'::text]))),
    CONSTRAINT listing_quality_probes_verdict_check CHECK ((verdict = ANY (ARRAY['passed'::text, 'failed'::text, 'error'::text])))
);

COMMENT ON TABLE listing_quality_probes IS '模型质量检测记录：monitor 定时对每个在售模型出糖果推理题和鹈鹕骑自行车 SVG 题，用于发现降智、掉包与缓存重放';
COMMENT ON COLUMN listing_quality_probes.id IS '记录 ID（自增）';
COMMENT ON COLUMN listing_quality_probes.listing_id IS '被检测的上架记录 ID';
COMMENT ON COLUMN listing_quality_probes.channel_id IS '上架记录所属渠道 ID';
COMMENT ON COLUMN listing_quality_probes.base_model_id IS '标准模型 ID（快照）';
COMMENT ON COLUMN listing_quality_probes.upstream_model IS '实际请求上游使用的模型名（快照）';
COMMENT ON COLUMN listing_quality_probes.kind IS '题型：candy 糖果推理题 / pelican 鹈鹕骑自行车 SVG';
COMMENT ON COLUMN listing_quality_probes.rule_id IS '命中的质量检测规则 ID';
COMMENT ON COLUMN listing_quality_probes.model_source IS '出题模型来源：primary 规则首选模型 / fallback 规则中的兜底模型 / any 规则模型均不在售时任选的在售模型';
COMMENT ON COLUMN listing_quality_probes.reasoning_effort IS '本次请求使用的思考程度';
COMMENT ON COLUMN listing_quality_probes.verdict IS '结果：passed 通过 / failed 回答不合格（疑似降智）/ error 请求失败未拿到完整回答';
COMMENT ON COLUMN listing_quality_probes.reasons IS '未通过的原因列表，如「答案 29，正确为 21」「SVG 缺少校验码」';
COMMENT ON COLUMN listing_quality_probes.error_kind IS 'verdict = error 时的请求失败分类，与 listing_probes.error_kind 一致';
COMMENT ON COLUMN listing_quality_probes.status_code IS '上游 HTTP 状态码';
COMMENT ON COLUMN listing_quality_probes.nonce IS '本次随机校验码，要求模型原样输出，用于识别缓存或预置答案';
COMMENT ON COLUMN listing_quality_probes.scene IS '鹈鹕题的随机场景';
COMMENT ON COLUMN listing_quality_probes.expected_answer IS '糖果题的正确答案（随机出题后由程序计算）';
COMMENT ON COLUMN listing_quality_probes.answer IS '糖果题中模型给出的最终答案';
COMMENT ON COLUMN listing_quality_probes.prompt IS '本次发送的完整题目';
COMMENT ON COLUMN listing_quality_probes.output IS '模型回答原文（不含思考过程，截断）';
COMMENT ON COLUMN listing_quality_probes.svg IS '鹈鹕题提取出的 SVG 原文（仅通过安全检查时保存，可直接用于展示）';
COMMENT ON COLUMN listing_quality_probes.svg_elements IS 'SVG 中的元素数量';
COMMENT ON COLUMN listing_quality_probes.truncated IS '回答是否因达到输出上限被截断';
COMMENT ON COLUMN listing_quality_probes.ttft_ms IS '首字延迟（毫秒）';
COMMENT ON COLUMN listing_quality_probes.latency_ms IS '请求总耗时（毫秒）';
COMMENT ON COLUMN listing_quality_probes.completion_tokens IS '输出 tokens';
COMMENT ON COLUMN listing_quality_probes.created_at IS '检测时间';

ALTER TABLE listing_quality_probes ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME listing_quality_probes_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE listings (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    base_model_id text NOT NULL,
    channel_id uuid NOT NULL,
    upstream_model text NOT NULL,
    multiplier_bps integer DEFAULT 10000 NOT NULL,
    rpm_limit integer,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    ban_reason text,
    banned_by uuid,
    banned_at timestamp with time zone,
    test_status text,
    test_error text,
    tested_at timestamp with time zone,
    test_claimed_at timestamp with time zone,
    CONSTRAINT listings_multiplier_bps_check CHECK (((multiplier_bps >= 10) AND (multiplier_bps <= 50000))),
    CONSTRAINT listings_rpm_limit_check CHECK ((rpm_limit > 0)),
    CONSTRAINT listings_status_check CHECK ((status = ANY (ARRAY['active'::text, 'paused'::text, 'banned'::text]))),
    CONSTRAINT listings_test_status_check CHECK ((test_status = ANY (ARRAY['pending'::text, 'passed'::text, 'failed'::text])))
);

COMMENT ON TABLE listings IS '商户上架的模型报价。同一渠道下同一模型只能上架一次，同一商户可在多个渠道上架同一模型并按权重分流';
COMMENT ON COLUMN listings.id IS '上架记录 ID';
COMMENT ON COLUMN listings.merchant_id IS '所属商户 ID';
COMMENT ON COLUMN listings.base_model_id IS '对应的平台标准模型 ID';
COMMENT ON COLUMN listings.channel_id IS '绑定的上游渠道 ID';
COMMENT ON COLUMN listings.upstream_model IS '请求上游时使用的真实模型名，如 claude-3-7-sonnet-20250219';
COMMENT ON COLUMN listings.multiplier_bps IS '价格倍率（基点），范围 10~50000 即 0.001x~5.00x。用户实付 = 基准价 × 倍率';
COMMENT ON COLUMN listings.rpm_limit IS '该报价每分钟请求上限，为空表示不限';
COMMENT ON COLUMN listings.status IS '上架状态：active 在售 / paused 商户暂停 / banned 平台下架';
COMMENT ON COLUMN listings.created_at IS '上架时间';
COMMENT ON COLUMN listings.updated_at IS '更新时间（触发器自动维护）';
COMMENT ON COLUMN listings.ban_reason IS '平台强制下架原因，status = banned 时有值，解除后清空';
COMMENT ON COLUMN listings.banned_by IS '执行强制下架的管理员 ID';
COMMENT ON COLUMN listings.banned_at IS '强制下架时间';
COMMENT ON COLUMN listings.test_status IS '上架检测状态：pending 检测中 / passed 通过 / failed 未通过；为空表示未检测（历史数据或从未申请上架）。上架前由 monitor 进程向上游发送一次 hi，通过后才会变为在售';
COMMENT ON COLUMN listings.test_error IS '最近一次上架检测失败的原因（截断）';
COMMENT ON COLUMN listings.tested_at IS '最近一次上架检测完成时间';
COMMENT ON COLUMN listings.test_claimed_at IS 'monitor 领取检测任务的时间，用于防止重复检测；超时未写回会被重新领取，重新申请检测时清空';

CREATE TABLE merchants (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    owner_user_id uuid NOT NULL,
    slug text,
    name text NOT NULL,
    description text,
    contact_email text,
    status text DEFAULT 'pending'::text NOT NULL,
    fee_bps integer DEFAULT 1000 NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    reject_reason text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT merchants_approved_slug_required_check CHECK (((status <> 'approved'::text) OR (slug IS NOT NULL))),
    CONSTRAINT merchants_fee_bps_check CHECK (((fee_bps >= 0) AND (fee_bps <= 10000))),
    CONSTRAINT merchants_slug_check CHECK (((slug IS NULL) OR (slug ~ '^[A-Za-z0-9][A-Za-z0-9-]{1,30}[A-Za-z0-9]$'::text))),
    CONSTRAINT merchants_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'suspended'::text])))
);

COMMENT ON TABLE merchants IS '商户（算力供应商）。每个用户最多开通一个商户';
COMMENT ON COLUMN merchants.id IS '商户 ID';
COMMENT ON COLUMN merchants.owner_user_id IS '商户所属用户 ID';
COMMENT ON COLUMN merchants.slug IS '商户标识，由平台在审核通过时分配（如自主申请商户分配 S001、S002）；字母数字和连字符，用作调用前缀，如 S001/claude-3-7-sonnet';
COMMENT ON COLUMN merchants.name IS '商户显示名称，如 极速云节点';
COMMENT ON COLUMN merchants.description IS '商户简介';
COMMENT ON COLUMN merchants.contact_email IS '商户联系邮箱';
COMMENT ON COLUMN merchants.status IS '审核状态：pending 待审核 / approved 已通过 / rejected 已驳回 / suspended 已封禁';
COMMENT ON COLUMN merchants.fee_bps IS '平台抽成比例（基点），新申请取 platform_settings.default_merchant_fee_bps；可按商户单独调整，修改平台抽成时会被统一覆盖';
COMMENT ON COLUMN merchants.reviewed_by IS '审核人（管理员用户 ID）';
COMMENT ON COLUMN merchants.reviewed_at IS '审核时间';
COMMENT ON COLUMN merchants.reject_reason IS '驳回原因';
COMMENT ON COLUMN merchants.created_at IS '申请时间';
COMMENT ON COLUMN merchants.updated_at IS '更新时间（触发器自动维护）';

CREATE TABLE model_price_catalog (
    model_key text NOT NULL,
    provider text NOT NULL,
    mode text NOT NULL,
    max_input_tokens integer,
    max_output_tokens integer,
    input_price_micros bigint NOT NULL,
    output_price_micros bigint NOT NULL,
    cache_read_price_micros bigint,
    cache_write_5m_price_micros bigint,
    cache_write_1h_price_micros bigint,
    long_context_threshold integer,
    long_context_input_price_micros bigint,
    long_context_output_price_micros bigint,
    features text[] DEFAULT '{}'::text[] NOT NULL,
    source text NOT NULL,
    synced_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT model_price_catalog_cache_read_price_micros_check CHECK ((cache_read_price_micros >= 0)),
    CONSTRAINT model_price_catalog_cache_write_1h_price_micros_check CHECK ((cache_write_1h_price_micros >= 0)),
    CONSTRAINT model_price_catalog_cache_write_5m_price_micros_check CHECK ((cache_write_5m_price_micros >= 0)),
    CONSTRAINT model_price_catalog_input_price_micros_check CHECK ((input_price_micros >= 0)),
    CONSTRAINT model_price_catalog_long_context_input_price_micros_check CHECK ((long_context_input_price_micros >= 0)),
    CONSTRAINT model_price_catalog_long_context_output_price_micros_check CHECK ((long_context_output_price_micros >= 0)),
    CONSTRAINT model_price_catalog_long_context_threshold_check CHECK ((long_context_threshold > 0)),
    CONSTRAINT model_price_catalog_output_price_micros_check CHECK ((output_price_micros >= 0))
);

CREATE TABLE model_price_sync_runs (
    id bigint NOT NULL,
    trigger text NOT NULL,
    status text NOT NULL,
    source_url text NOT NULL,
    content_hash text,
    total_count integer DEFAULT 0 NOT NULL,
    error text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    finished_at timestamp with time zone,
    CONSTRAINT model_price_sync_runs_status_check CHECK ((status = ANY (ARRAY['running'::text, 'success'::text, 'unchanged'::text, 'failed'::text]))),
    CONSTRAINT model_price_sync_runs_trigger_check CHECK ((trigger = ANY (ARRAY['schedule'::text, 'manual'::text])))
);

CREATE SEQUENCE model_price_sync_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;

ALTER SEQUENCE model_price_sync_runs_id_seq OWNED BY model_price_sync_runs.id;

CREATE TABLE oauth_accounts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    provider text NOT NULL,
    provider_user_id text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oauth_accounts_provider_check CHECK ((provider = ANY (ARRAY['github'::text, 'google'::text])))
);

COMMENT ON TABLE oauth_accounts IS '第三方登录绑定（GitHub / Google）';
COMMENT ON COLUMN oauth_accounts.id IS '绑定记录 ID';
COMMENT ON COLUMN oauth_accounts.user_id IS '所属用户 ID';
COMMENT ON COLUMN oauth_accounts.provider IS '登录提供方：github / google';
COMMENT ON COLUMN oauth_accounts.provider_user_id IS '提供方返回的用户唯一 ID';
COMMENT ON COLUMN oauth_accounts.created_at IS '绑定时间';

CREATE TABLE oauth_providers (
    provider text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    client_id text,
    secret_ciphertext bytea,
    secret_nonce bytea,
    secret_hint text,
    redirect_url text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT oauth_providers_check CHECK (((enabled = false) OR ((client_id IS NOT NULL) AND (secret_ciphertext IS NOT NULL) AND (secret_nonce IS NOT NULL) AND (redirect_url IS NOT NULL)))),
    CONSTRAINT oauth_providers_check1 CHECK (((secret_ciphertext IS NULL) = (secret_nonce IS NULL))),
    CONSTRAINT oauth_providers_provider_check CHECK ((provider = ANY (ARRAY['github'::text, 'google'::text])))
);

COMMENT ON TABLE oauth_providers IS '第三方登录方式的后台配置，接口地址由程序内置，管理员只填 Client ID、密钥和回调地址';
COMMENT ON COLUMN oauth_providers.provider IS '登录方式：github / google';
COMMENT ON COLUMN oauth_providers.enabled IS '是否在登录页显示该方式；启用时必须已填好 Client ID、密钥和回调地址';
COMMENT ON COLUMN oauth_providers.client_id IS '第三方平台分配给本站的 Client ID';
COMMENT ON COLUMN oauth_providers.secret_ciphertext IS 'Client Secret 的 AES-256-GCM 密文';
COMMENT ON COLUMN oauth_providers.secret_nonce IS '加密 Client Secret 使用的随机 nonce';
COMMENT ON COLUMN oauth_providers.secret_hint IS 'Client Secret 的脱敏提示，保存后不再明文返回';
COMMENT ON COLUMN oauth_providers.redirect_url IS '回调地址，须与第三方平台后台填写的一致';

CREATE TABLE payment_gateways (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    provider text DEFAULT 'epay'::text NOT NULL,
    api_base_url text NOT NULL,
    pid text NOT NULL,
    sign_type text NOT NULL,
    secret_ciphertext bytea NOT NULL,
    secret_nonce bytea NOT NULL,
    secret_hint text NOT NULL,
    platform_public_key text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    notify_url text,
    return_url text,
    variant text DEFAULT 'epay'::text NOT NULL,
    CONSTRAINT payment_gateways_check CHECK (((sign_type <> 'rsa'::text) OR (platform_public_key IS NOT NULL))),
    CONSTRAINT payment_gateways_epusdt_hmac CHECK (((variant = 'epusdt'::text) = (sign_type = 'hmac'::text))),
    CONSTRAINT payment_gateways_provider_check CHECK ((provider = 'epay'::text)),
    CONSTRAINT payment_gateways_sign_type_check CHECK ((sign_type = ANY (ARRAY['md5'::text, 'rsa'::text, 'hmac'::text]))),
    CONSTRAINT payment_gateways_variant_check CHECK ((variant = ANY (ARRAY['epay'::text, 'epusdt'::text])))
);

COMMENT ON TABLE payment_gateways IS '支付网关（第三方收款商户），由管理员配置，充值方式引用网关下单。已被充值方式或订单引用的网关不能删除';
COMMENT ON COLUMN payment_gateways.id IS '网关 ID';
COMMENT ON COLUMN payment_gateways.name IS '网关名称，仅后台展示，如 彩虹易支付主商户';
COMMENT ON COLUMN payment_gateways.provider IS '网关协议：epay 易支付';
COMMENT ON COLUMN payment_gateways.api_base_url IS '网关接口根地址：标准易支付如 https://pay.example.com（拼接 submit.php 等）；EPUSDT 填部署根地址，如 https://epusdt.example.com';
COMMENT ON COLUMN payment_gateways.pid IS '网关分配的商户 ID';
COMMENT ON COLUMN payment_gateways.sign_type IS '签名方式：md5 易支付 V1 / rsa 易支付 V2 / hmac EPUSDT 原生 GMPay（HMAC-SHA256）';
COMMENT ON COLUMN payment_gateways.secret_ciphertext IS '商户密钥密文（AES-256-GCM）：md5 为易支付商户密钥，rsa 为商户私钥 PEM，hmac 为 EPUSDT API Key 的 secret_key';
COMMENT ON COLUMN payment_gateways.secret_nonce IS '商户密钥加密 nonce';
COMMENT ON COLUMN payment_gateways.secret_hint IS '脱敏后的商户密钥，仅用于展示';
COMMENT ON COLUMN payment_gateways.platform_public_key IS '平台公钥 PEM，rsa 时必填，用于验证异步回调签名';
COMMENT ON COLUMN payment_gateways.is_active IS '是否启用，停用后引用该网关的充值方式不能下单，已下单的回调仍会正常入账';
COMMENT ON COLUMN payment_gateways.created_at IS '创建时间';
COMMENT ON COLUMN payment_gateways.updated_at IS '更新时间（触发器自动维护）';
COMMENT ON COLUMN payment_gateways.notify_url IS '异步通知地址（完整 URL，需公网可访问），下单时原样传给网关作为 notify_url，指向本系统 /api/payments/epay/notify；为空时该网关不能下单';
COMMENT ON COLUMN payment_gateways.return_url IS '同步跳转地址（完整 URL），支付完成后浏览器跳回此地址，下单时自动追加 tab=orders&order={订单ID} 参数；为空时该网关不能下单';
COMMENT ON COLUMN payment_gateways.variant IS '网关类型：epay 标准易支付（彩虹易支付等，跳转 submit.php 下单，主动查单走 api.php / api/pay/query）/ epusdt EPUSDT 原生 GMPay 接口（服务端调用 /payments/gmpay/v1/order/create-transaction 下单，HMAC-SHA256 签名，主动查单走 /pay/check-status）';

CREATE TABLE payment_methods (
    code text NOT NULL,
    name text NOT NULL,
    description text,
    pay_currency text DEFAULT 'USD'::text NOT NULL,
    exchange_rate_micros bigint DEFAULT 1000000 NOT NULL,
    fee_bps integer DEFAULT 0 NOT NULL,
    fee_fixed_micros bigint DEFAULT 0 NOT NULL,
    min_amount_micros bigint,
    max_amount_micros bigint,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    gateway_id uuid,
    gateway_channel text,
    CONSTRAINT payment_methods_check CHECK (((max_amount_micros IS NULL) OR (min_amount_micros IS NULL) OR (max_amount_micros >= min_amount_micros))),
    CONSTRAINT payment_methods_exchange_rate_micros_check CHECK ((exchange_rate_micros > 0)),
    CONSTRAINT payment_methods_fee_bps_check CHECK (((fee_bps >= 0) AND (fee_bps <= 10000))),
    CONSTRAINT payment_methods_fee_fixed_micros_check CHECK ((fee_fixed_micros >= 0)),
    CONSTRAINT payment_methods_gateway_channel_check CHECK ((gateway_channel ~ '^(alipay|wxpay|qqpay|auto|[a-z0-9]{2,16}\.[a-z0-9]{2,16})$'::text)),
    CONSTRAINT payment_methods_gateway_pair CHECK (((gateway_id IS NULL) = (gateway_channel IS NULL))),
    CONSTRAINT payment_methods_max_amount_micros_check CHECK ((max_amount_micros > 0)),
    CONSTRAINT payment_methods_min_amount_micros_check CHECK ((min_amount_micros > 0))
);

COMMENT ON TABLE payment_methods IS '充值方式，由管理员配置。下线请停用（is_active = false），已有订单的方式不能删除';
COMMENT ON COLUMN payment_methods.code IS '方式编码，如 alipay / wechat / stripe，创建后不可修改';
COMMENT ON COLUMN payment_methods.name IS '展示名称，如 支付宝';
COMMENT ON COLUMN payment_methods.description IS '说明，如到账时间、注意事项';
COMMENT ON COLUMN payment_methods.pay_currency IS '用户实际支付的币种，如 CNY / USD';
COMMENT ON COLUMN payment_methods.exchange_rate_micros IS '汇率：1 USD 折合多少支付币种，×1,000,000 存整数。例：7200000 = 1 USD 付 7.20 CNY；1000000 = 1:1';
COMMENT ON COLUMN payment_methods.fee_bps IS '充值手续费比例（基点），按到账金额计，由用户额外支付；500 = 5%';
COMMENT ON COLUMN payment_methods.fee_fixed_micros IS '每笔固定手续费（micros，USD），与比例手续费叠加';
COMMENT ON COLUMN payment_methods.min_amount_micros IS '单笔最低到账金额（micros），为空表示不限';
COMMENT ON COLUMN payment_methods.max_amount_micros IS '单笔最高到账金额（micros），为空表示不限';
COMMENT ON COLUMN payment_methods.is_active IS '是否启用';
COMMENT ON COLUMN payment_methods.sort_order IS '展示顺序，越小越靠前';
COMMENT ON COLUMN payment_methods.created_at IS '创建时间';
COMMENT ON COLUMN payment_methods.updated_at IS '更新时间（触发器自动维护）';
COMMENT ON COLUMN payment_methods.gateway_id IS '下单使用的支付网关 ID；为空表示未接入网关，开发者无法使用该方式下单';
COMMENT ON COLUMN payment_methods.gateway_channel IS '网关支付通道：标准易支付为 alipay / wxpay / qqpay；EPUSDT 为 币种.网络 选择器（如 usdt.tron）或 auto（由用户在 EPUSDT 收银台自选币种与网络）';

CREATE TABLE platform_settings (
    id boolean DEFAULT true NOT NULL,
    default_merchant_fee_bps integer DEFAULT 1000 NOT NULL,
    updated_by uuid,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT platform_settings_default_merchant_fee_bps_check CHECK (((default_merchant_fee_bps >= 0) AND (default_merchant_fee_bps <= 10000))),
    CONSTRAINT platform_settings_id_check CHECK (id)
);

COMMENT ON TABLE platform_settings IS '平台全局配置，单行表（id 恒为 TRUE）';
COMMENT ON COLUMN platform_settings.id IS '单行主键，恒为 TRUE';
COMMENT ON COLUMN platform_settings.default_merchant_fee_bps IS '平台抽成比例（基点），1000 = 10%；修改时同步覆盖所有商户的 fee_bps';
COMMENT ON COLUMN platform_settings.updated_by IS '最近修改人（管理员用户 ID）';
COMMENT ON COLUMN platform_settings.updated_at IS '更新时间（触发器自动维护）';

CREATE TABLE quality_probe_rules (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    kind text NOT NULL,
    tier_id text,
    model_ids text[] NOT NULL,
    fallback_any boolean DEFAULT false NOT NULL,
    reasoning_effort text,
    enabled boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    interval_secs integer DEFAULT 300 NOT NULL,
    last_run_at timestamp with time zone,
    CONSTRAINT quality_probe_rules_interval_secs_check CHECK (((interval_secs >= 60) AND (interval_secs <= 86400))),
    CONSTRAINT quality_probe_rules_kind_check CHECK ((kind = ANY (ARRAY['candy'::text, 'pelican'::text]))),
    CONSTRAINT quality_probe_rules_model_ids_check CHECK (((cardinality(model_ids) >= 1) AND (cardinality(model_ids) <= 20))),
    CONSTRAINT quality_probe_rules_reasoning_effort_check CHECK ((reasoning_effort = ANY (ARRAY['none'::text, 'minimal'::text, 'low'::text, 'medium'::text, 'high'::text, 'xhigh'::text])))
);

COMMENT ON TABLE quality_probe_rules IS '质量检测规则：每个题型可配置一条默认规则（tier_id 为空）和若干按渠道类型（分组）覆盖的规则';
COMMENT ON COLUMN quality_probe_rules.id IS '规则 ID';
COMMENT ON COLUMN quality_probe_rules.kind IS '题型：candy 糖果推理题 / pelican 鹈鹕骑自行车 SVG';
COMMENT ON COLUMN quality_probe_rules.tier_id IS '适用的渠道类型（分组）；为空表示默认规则，未单独配置的分组使用它';
COMMENT ON COLUMN quality_probe_rules.model_ids IS '按优先级排列的标准模型 ID：第一个为首选，后续为兜底；取渠道内第一个在售的模型出题';
COMMENT ON COLUMN quality_probe_rules.fallback_any IS '列表中的模型都不在售时，是否改用该渠道任意一个在售模型';
COMMENT ON COLUMN quality_probe_rules.reasoning_effort IS '思考程度，为空表示不指定；目前仅对 OpenAI 协议生效（reasoning_effort 参数）';
COMMENT ON COLUMN quality_probe_rules.enabled IS '是否启用';
COMMENT ON COLUMN quality_probe_rules.created_at IS '创建时间';
COMMENT ON COLUMN quality_probe_rules.updated_at IS '更新时间（触发器自动维护）';
COMMENT ON COLUMN quality_probe_rules.interval_secs IS '检查间隔（秒），60 ~ 86400；monitor 按此间隔对命中该规则的渠道出题检测';
COMMENT ON COLUMN quality_probe_rules.last_run_at IS '上次检查时间（monitor 每轮开始时写入）；为空表示尚未检查';

CREATE TABLE recharge_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    amount_micros bigint NOT NULL,
    pay_method text NOT NULL,
    pay_currency text NOT NULL,
    exchange_rate_micros bigint NOT NULL,
    fee_micros bigint NOT NULL,
    pay_amount_micros bigint NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    provider_trade_no text,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    gateway_id uuid,
    gateway_channel text,
    expires_at timestamp with time zone,
    refunded_at timestamp with time zone,
    refunded_by uuid,
    refund_reason text,
    CONSTRAINT recharge_orders_amount_micros_check CHECK ((amount_micros > 0)),
    CONSTRAINT recharge_orders_exchange_rate_micros_check CHECK ((exchange_rate_micros > 0)),
    CONSTRAINT recharge_orders_fee_micros_check CHECK ((fee_micros >= 0)),
    CONSTRAINT recharge_orders_pay_amount_micros_check CHECK ((pay_amount_micros > 0)),
    CONSTRAINT recharge_orders_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'paid'::text, 'failed'::text, 'closed'::text, 'refunded'::text])))
);

COMMENT ON TABLE recharge_orders IS '充值订单';
COMMENT ON COLUMN recharge_orders.id IS '订单 ID';
COMMENT ON COLUMN recharge_orders.user_id IS '充值用户 ID';
COMMENT ON COLUMN recharge_orders.amount_micros IS '到账金额（micros，USD），支付成功后计入钱包';
COMMENT ON COLUMN recharge_orders.pay_method IS '充值方式编码，关联 payment_methods.code';
COMMENT ON COLUMN recharge_orders.pay_currency IS '下单时的支付币种快照';
COMMENT ON COLUMN recharge_orders.exchange_rate_micros IS '下单时的汇率快照（1 USD 折合多少支付币种，×1,000,000），之后改汇率不影响本单';
COMMENT ON COLUMN recharge_orders.fee_micros IS '下单时计算的手续费（micros，USD）= round(amount × fee_bps / 10000) + fee_fixed_micros';
COMMENT ON COLUMN recharge_orders.pay_amount_micros IS '用户应付金额（支付币种 micros）= round((amount_micros + fee_micros) × exchange_rate_micros / 1,000,000)';
COMMENT ON COLUMN recharge_orders.status IS '订单状态：pending 待支付 / paid 已支付 / failed 失败 / closed 已关闭 / refunded 已退款';
COMMENT ON COLUMN recharge_orders.provider_trade_no IS '支付渠道交易号，唯一，用于回调去重和对账';
COMMENT ON COLUMN recharge_orders.paid_at IS '支付成功时间';
COMMENT ON COLUMN recharge_orders.created_at IS '下单时间';
COMMENT ON COLUMN recharge_orders.updated_at IS '更新时间（触发器自动维护）';
COMMENT ON COLUMN recharge_orders.gateway_id IS '下单时的支付网关快照，异步回调按此网关验签';
COMMENT ON COLUMN recharge_orders.gateway_channel IS '下单时的网关支付通道快照';
COMMENT ON COLUMN recharge_orders.expires_at IS '待支付截止时间，超时后订单自动关闭；关闭后仍收到支付成功回调会照常入账';
COMMENT ON COLUMN recharge_orders.refunded_at IS '后台标记退款时间';
COMMENT ON COLUMN recharge_orders.refunded_by IS '标记退款的管理员';
COMMENT ON COLUMN recharge_orders.refund_reason IS '退款原因';

CREATE TABLE tags (
    id text NOT NULL,
    name text NOT NULL,
    category text DEFAULT 'capability'::text NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT tags_category_check CHECK ((category = ANY (ARRAY['capability'::text, 'modality'::text, 'feature'::text]))),
    CONSTRAINT tags_id_check CHECK ((id ~ '^[a-z0-9][a-z0-9-]*$'::text))
);

COMMENT ON TABLE tags IS '模型能力标签字典，用于模型广场的标签筛选和搜索';
COMMENT ON COLUMN tags.id IS '标签标识，小写字母数字和连字符，如 vision、tools、long-context';
COMMENT ON COLUMN tags.name IS '标签显示名称，如 视觉理解、工具调用';
COMMENT ON COLUMN tags.category IS '标签分类：capability 能力 / modality 模态 / feature 特性，前端可按分类分组展示';
COMMENT ON COLUMN tags.sort_order IS '排序值，越小越靠前';
COMMENT ON COLUMN tags.created_at IS '创建时间';

CREATE TABLE usage_logs (
    id bigint NOT NULL,
    request_id text NOT NULL,
    user_id uuid NOT NULL,
    api_key_id uuid,
    merchant_id uuid,
    listing_id uuid,
    base_model_id text NOT NULL,
    protocol text NOT NULL,
    stream boolean DEFAULT false NOT NULL,
    prompt_tokens integer DEFAULT 0 NOT NULL,
    completion_tokens integer DEFAULT 0 NOT NULL,
    cache_read_tokens integer DEFAULT 0 NOT NULL,
    cache_write_5m_tokens integer DEFAULT 0 NOT NULL,
    cache_write_1h_tokens integer DEFAULT 0 NOT NULL,
    multiplier_bps integer NOT NULL,
    long_context boolean DEFAULT false NOT NULL,
    time_price_id uuid,
    cost_micros bigint DEFAULT 0 NOT NULL,
    merchant_earning_micros bigint DEFAULT 0 NOT NULL,
    platform_fee_micros bigint DEFAULT 0 NOT NULL,
    status_code integer NOT NULL,
    error_message text,
    ttft_ms integer,
    latency_ms integer,
    client_ip inet,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    input_price_micros bigint,
    output_price_micros bigint,
    cache_read_price_micros bigint,
    cache_write_5m_price_micros bigint,
    cache_write_1h_price_micros bigint,
    long_context_input_bps integer,
    long_context_output_bps integer,
    time_input_bps integer,
    time_output_bps integer
);

COMMENT ON TABLE usage_logs IS 'API 调用日志，每次请求一行，同时记录计费和分账结果';
COMMENT ON COLUMN usage_logs.id IS '日志 ID（自增）';
COMMENT ON COLUMN usage_logs.request_id IS '请求 ID，全局唯一，返回给调用方便于排查';
COMMENT ON COLUMN usage_logs.user_id IS '调用方用户 ID';
COMMENT ON COLUMN usage_logs.api_key_id IS '使用的 API Key ID';
COMMENT ON COLUMN usage_logs.merchant_id IS '实际承接请求的商户 ID';
COMMENT ON COLUMN usage_logs.listing_id IS '实际命中的上架记录 ID';
COMMENT ON COLUMN usage_logs.base_model_id IS '调用的标准模型 ID';
COMMENT ON COLUMN usage_logs.protocol IS '调用方使用的协议：openai / anthropic / gemini';
COMMENT ON COLUMN usage_logs.stream IS '是否流式请求';
COMMENT ON COLUMN usage_logs.prompt_tokens IS '未命中缓存的输入 tokens（不含 cache_read_tokens / cache_write_5m_tokens / cache_write_1h_tokens）。OpenAI / Gemini 上游返回的总输入由网关扣除缓存部分后写入';
COMMENT ON COLUMN usage_logs.completion_tokens IS '输出 tokens';
COMMENT ON COLUMN usage_logs.cache_read_tokens IS '命中缓存的输入 tokens，按 cache_read_price_micros 计费';
COMMENT ON COLUMN usage_logs.cache_write_5m_tokens IS '写入 5 分钟缓存的输入 tokens（Anthropic usage.cache_creation.ephemeral_5m_input_tokens），按 cache_write_5m_price_micros 计费；上游只返回总数 cache_creation_input_tokens 时全部记入此列；OpenAI / Gemini 恒为 0';
COMMENT ON COLUMN usage_logs.cache_write_1h_tokens IS '写入 1 小时缓存的输入 tokens（Anthropic usage.cache_creation.ephemeral_1h_input_tokens），按 cache_write_1h_price_micros 计费；OpenAI / Gemini 恒为 0';
COMMENT ON COLUMN usage_logs.multiplier_bps IS '调用时的商户倍率快照（基点），商户之后调价不影响历史账单';
COMMENT ON COLUMN usage_logs.long_context IS '本次请求是否触发长上下文加价（输入 tokens 超过模型阈值）';
COMMENT ON COLUMN usage_logs.time_price_id IS '本次请求命中的分时定价时段 ID；为空表示不在任何时段内（按原价）';
COMMENT ON COLUMN usage_logs.cost_micros IS '开发者实付金额（micros），计算规则见 docs/billing.md';
COMMENT ON COLUMN usage_logs.merchant_earning_micros IS '商户净收益（micros）= 实付 - 平台抽成';
COMMENT ON COLUMN usage_logs.platform_fee_micros IS '平台抽成（micros）';
COMMENT ON COLUMN usage_logs.status_code IS '返回给调用方的 HTTP 状态码';
COMMENT ON COLUMN usage_logs.error_message IS '失败时的错误信息';
COMMENT ON COLUMN usage_logs.ttft_ms IS '首字延迟 TTFT（毫秒）';
COMMENT ON COLUMN usage_logs.latency_ms IS '请求总耗时（毫秒）';
COMMENT ON COLUMN usage_logs.client_ip IS '调用方 IP';
COMMENT ON COLUMN usage_logs.created_at IS '请求时间';
COMMENT ON COLUMN usage_logs.input_price_micros IS '计费快照：输入基准单价（micros / 1M tokens）';
COMMENT ON COLUMN usage_logs.output_price_micros IS '计费快照：输出基准单价（micros / 1M tokens）';
COMMENT ON COLUMN usage_logs.cache_read_price_micros IS '计费快照：缓存读实际生效单价，模型未配置时为输入价';
COMMENT ON COLUMN usage_logs.cache_write_5m_price_micros IS '计费快照：5 分钟缓存写实际生效单价，模型未配置时为输入价';
COMMENT ON COLUMN usage_logs.cache_write_1h_price_micros IS '计费快照：1 小时缓存写实际生效单价，模型未配置时为输入价';
COMMENT ON COLUMN usage_logs.long_context_input_bps IS '计费快照：输入侧长上下文倍数，未触发记 10000';
COMMENT ON COLUMN usage_logs.long_context_output_bps IS '计费快照：输出侧长上下文倍数，未触发记 10000';
COMMENT ON COLUMN usage_logs.time_input_bps IS '计费快照：输入侧分时倍数，未命中记 10000';
COMMENT ON COLUMN usage_logs.time_output_bps IS '计费快照：输出侧分时倍数，未命中记 10000';

ALTER TABLE usage_logs ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME usage_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);

CREATE TABLE users (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    password_hash text,
    display_name text,
    role text DEFAULT 'user'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT users_role_check CHECK ((role = ANY (ARRAY['user'::text, 'admin'::text]))),
    CONSTRAINT users_status_check CHECK ((status = ANY (ARRAY['active'::text, 'disabled'::text])))
);

COMMENT ON TABLE users IS '用户账号。一个用户既可以作为开发者调用 API，也可以申请成为商户';
COMMENT ON COLUMN users.id IS '用户 ID';
COMMENT ON COLUMN users.email IS '登录邮箱，不区分大小写唯一';
COMMENT ON COLUMN users.password_hash IS '密码哈希（Argon2）；仅通过第三方登录的用户为空';
COMMENT ON COLUMN users.display_name IS '显示名称';
COMMENT ON COLUMN users.role IS '平台角色：user 普通用户 / admin 平台管理员';
COMMENT ON COLUMN users.status IS '账号状态：active 正常 / disabled 已禁用';
COMMENT ON COLUMN users.last_login_at IS '最后登录时间';
COMMENT ON COLUMN users.created_at IS '创建时间';
COMMENT ON COLUMN users.updated_at IS '更新时间（触发器自动维护）';

CREATE TABLE wallets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    kind text NOT NULL,
    balance_micros bigint DEFAULT 0 NOT NULL,
    frozen_micros bigint DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT wallets_frozen_micros_check CHECK ((frozen_micros >= 0)),
    CONSTRAINT wallets_kind_check CHECK ((kind = ANY (ARRAY['consumer'::text, 'merchant'::text])))
);

COMMENT ON TABLE wallets IS '钱包。每个用户一个消费钱包，开通商户后再有一个收益钱包';
COMMENT ON COLUMN wallets.id IS '钱包 ID';
COMMENT ON COLUMN wallets.user_id IS '所属用户 ID';
COMMENT ON COLUMN wallets.kind IS '钱包类型：consumer 消费钱包（充值、扣费）/ merchant 商户收益钱包（分账、提现）';
COMMENT ON COLUMN wallets.balance_micros IS '可用余额（micros）。消费钱包在流式请求结算时可能短暂为负';
COMMENT ON COLUMN wallets.frozen_micros IS '冻结金额（micros），如提现审核中的金额';
COMMENT ON COLUMN wallets.created_at IS '创建时间';
COMMENT ON COLUMN wallets.updated_at IS '更新时间（触发器自动维护）';

CREATE TABLE withdrawal_methods (
    code text NOT NULL,
    name text NOT NULL,
    description text,
    account_fields jsonb DEFAULT '[]'::jsonb NOT NULL,
    payout_currency text DEFAULT 'USD'::text NOT NULL,
    exchange_rate_micros bigint DEFAULT 1000000 NOT NULL,
    fee_bps integer DEFAULT 0 NOT NULL,
    fee_fixed_micros bigint DEFAULT 0 NOT NULL,
    min_amount_micros bigint,
    max_amount_micros bigint,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT withdrawal_methods_account_fields_check CHECK ((jsonb_typeof(account_fields) = 'array'::text)),
    CONSTRAINT withdrawal_methods_check CHECK (((max_amount_micros IS NULL) OR (min_amount_micros IS NULL) OR (max_amount_micros >= min_amount_micros))),
    CONSTRAINT withdrawal_methods_exchange_rate_micros_check CHECK ((exchange_rate_micros > 0)),
    CONSTRAINT withdrawal_methods_fee_bps_check CHECK (((fee_bps >= 0) AND (fee_bps <= 10000))),
    CONSTRAINT withdrawal_methods_fee_fixed_micros_check CHECK ((fee_fixed_micros >= 0)),
    CONSTRAINT withdrawal_methods_max_amount_micros_check CHECK ((max_amount_micros > 0)),
    CONSTRAINT withdrawal_methods_min_amount_micros_check CHECK ((min_amount_micros > 0))
);

COMMENT ON TABLE withdrawal_methods IS '提现方式，由管理员配置。下线请停用（is_active = false），已有提现记录的方式不能删除';
COMMENT ON COLUMN withdrawal_methods.code IS '方式编码，如 alipay / bank / usdt_trc20，创建后不可修改';
COMMENT ON COLUMN withdrawal_methods.name IS '展示名称，如 USDT（TRC20）';
COMMENT ON COLUMN withdrawal_methods.description IS '说明，如到账时间、注意事项';
COMMENT ON COLUMN withdrawal_methods.account_fields IS '商户需填写的收款信息字段定义（JSON 数组），前端据此渲染表单、后端据此校验 account_info。例：[{"key":"address","label":"钱包地址","required":true}]';
COMMENT ON COLUMN withdrawal_methods.payout_currency IS '实际打款币种，如 USD / CNY / USDT';
COMMENT ON COLUMN withdrawal_methods.exchange_rate_micros IS '汇率：1 USD 折合多少打款币种，×1,000,000 存整数。例：7200000 = 1 USD 打 7.20 CNY；998000 = 1 USD 打 0.998 USDT';
COMMENT ON COLUMN withdrawal_methods.fee_bps IS '提现手续费比例（基点），按提现金额计，从提现金额中扣除；500 = 5%';
COMMENT ON COLUMN withdrawal_methods.fee_fixed_micros IS '每笔固定手续费（micros，USD），与比例手续费叠加';
COMMENT ON COLUMN withdrawal_methods.min_amount_micros IS '单笔最低提现金额（micros），为空表示不限';
COMMENT ON COLUMN withdrawal_methods.max_amount_micros IS '单笔最高提现金额（micros），为空表示不限';
COMMENT ON COLUMN withdrawal_methods.is_active IS '是否启用';
COMMENT ON COLUMN withdrawal_methods.sort_order IS '展示顺序，越小越靠前';
COMMENT ON COLUMN withdrawal_methods.created_at IS '创建时间';
COMMENT ON COLUMN withdrawal_methods.updated_at IS '更新时间（触发器自动维护）';

CREATE TABLE withdrawals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    merchant_id uuid NOT NULL,
    amount_micros bigint NOT NULL,
    method text NOT NULL,
    account_info jsonb NOT NULL,
    fee_micros bigint NOT NULL,
    payout_currency text NOT NULL,
    exchange_rate_micros bigint NOT NULL,
    payout_amount_micros bigint NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    reject_reason text,
    paid_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    paid_by uuid,
    payout_ref text,
    CONSTRAINT withdrawals_amount_micros_check CHECK ((amount_micros > 0)),
    CONSTRAINT withdrawals_check CHECK ((fee_micros < amount_micros)),
    CONSTRAINT withdrawals_exchange_rate_micros_check CHECK ((exchange_rate_micros > 0)),
    CONSTRAINT withdrawals_fee_micros_check CHECK ((fee_micros >= 0)),
    CONSTRAINT withdrawals_payout_amount_micros_check CHECK ((payout_amount_micros > 0)),
    CONSTRAINT withdrawals_payout_ref_check CHECK (((payout_ref IS NULL) OR ((char_length(payout_ref) >= 1) AND (char_length(payout_ref) <= 128)))),
    CONSTRAINT withdrawals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text, 'paid'::text])))
);

COMMENT ON TABLE withdrawals IS '商户提现申请。申请时冻结金额，打款后核销，驳回则解冻';
COMMENT ON COLUMN withdrawals.id IS '提现申请 ID';
COMMENT ON COLUMN withdrawals.merchant_id IS '申请商户 ID';
COMMENT ON COLUMN withdrawals.amount_micros IS '提现金额（micros，USD），申请时从钱包冻结，含手续费';
COMMENT ON COLUMN withdrawals.method IS '提现方式编码，关联 withdrawal_methods.code';
COMMENT ON COLUMN withdrawals.account_info IS '收款账户信息（JSON），按 withdrawal_methods.account_fields 填写，申请时快照';
COMMENT ON COLUMN withdrawals.fee_micros IS '申请时计算的手续费（micros，USD）= round(amount × fee_bps / 10000) + fee_fixed_micros，必须小于提现金额';
COMMENT ON COLUMN withdrawals.payout_currency IS '申请时的打款币种快照';
COMMENT ON COLUMN withdrawals.exchange_rate_micros IS '申请时的汇率快照（1 USD 折合多少打款币种，×1,000,000），之后改汇率不影响本单';
COMMENT ON COLUMN withdrawals.payout_amount_micros IS '实际打款金额（打款币种 micros）= round((amount_micros - fee_micros) × exchange_rate_micros / 1,000,000)';
COMMENT ON COLUMN withdrawals.status IS '提现状态：pending 待审核 / approved 已通过待打款 / rejected 已驳回 / paid 已打款';
COMMENT ON COLUMN withdrawals.reviewed_by IS '审核人（管理员用户 ID）';
COMMENT ON COLUMN withdrawals.reviewed_at IS '审核时间';
COMMENT ON COLUMN withdrawals.reject_reason IS '驳回原因';
COMMENT ON COLUMN withdrawals.paid_at IS '打款完成时间';
COMMENT ON COLUMN withdrawals.created_at IS '申请时间';
COMMENT ON COLUMN withdrawals.updated_at IS '更新时间（触发器自动维护）';
COMMENT ON COLUMN withdrawals.paid_by IS '确认打款的管理员';
COMMENT ON COLUMN withdrawals.payout_ref IS '打款流水号 / 链上交易哈希，确认打款时选填';

ALTER TABLE ONLY model_price_sync_runs ALTER COLUMN id SET DEFAULT nextval('model_price_sync_runs_id_seq'::regclass);

ALTER TABLE ONLY api_key_bindings
    ADD CONSTRAINT api_key_bindings_pkey PRIMARY KEY (api_key_id, channel_id);

ALTER TABLE ONLY api_key_routing
    ADD CONSTRAINT api_key_routing_pkey PRIMARY KEY (api_key_id);

ALTER TABLE ONLY api_keys
    ADD CONSTRAINT api_keys_key_hash_key UNIQUE (key_hash);

ALTER TABLE ONLY api_keys
    ADD CONSTRAINT api_keys_pkey PRIMARY KEY (id);

ALTER TABLE ONLY base_model_tags
    ADD CONSTRAINT base_model_tags_pkey PRIMARY KEY (base_model_id, tag_id);

ALTER TABLE ONLY base_model_time_prices
    ADD CONSTRAINT base_model_time_prices_pkey PRIMARY KEY (id);

ALTER TABLE ONLY base_models
    ADD CONSTRAINT base_models_pkey PRIMARY KEY (id);

ALTER TABLE ONLY channel_tiers
    ADD CONSTRAINT channel_tiers_pkey PRIMARY KEY (id);

ALTER TABLE ONLY channels
    ADD CONSTRAINT channels_pkey PRIMARY KEY (id);

ALTER TABLE ONLY email_settings
    ADD CONSTRAINT email_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY ledger_entries
    ADD CONSTRAINT ledger_entries_pkey PRIMARY KEY (id);

ALTER TABLE ONLY listing_metrics
    ADD CONSTRAINT listing_metrics_pkey PRIMARY KEY (listing_id);

ALTER TABLE ONLY listing_probes
    ADD CONSTRAINT listing_probes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY listing_quality_probes
    ADD CONSTRAINT listing_quality_probes_pkey PRIMARY KEY (id);

ALTER TABLE ONLY listings
    ADD CONSTRAINT listings_channel_id_base_model_id_key UNIQUE (channel_id, base_model_id);

ALTER TABLE ONLY listings
    ADD CONSTRAINT listings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY merchants
    ADD CONSTRAINT merchants_owner_user_id_key UNIQUE (owner_user_id);

ALTER TABLE ONLY merchants
    ADD CONSTRAINT merchants_pkey PRIMARY KEY (id);

ALTER TABLE ONLY model_price_catalog
    ADD CONSTRAINT model_price_catalog_pkey PRIMARY KEY (model_key);

ALTER TABLE ONLY model_price_sync_runs
    ADD CONSTRAINT model_price_sync_runs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY oauth_accounts
    ADD CONSTRAINT oauth_accounts_pkey PRIMARY KEY (id);

ALTER TABLE ONLY oauth_accounts
    ADD CONSTRAINT oauth_accounts_provider_provider_user_id_key UNIQUE (provider, provider_user_id);

ALTER TABLE ONLY oauth_providers
    ADD CONSTRAINT oauth_providers_pkey PRIMARY KEY (provider);

ALTER TABLE ONLY payment_gateways
    ADD CONSTRAINT payment_gateways_pkey PRIMARY KEY (id);

ALTER TABLE ONLY payment_methods
    ADD CONSTRAINT payment_methods_pkey PRIMARY KEY (code);

ALTER TABLE ONLY platform_settings
    ADD CONSTRAINT platform_settings_pkey PRIMARY KEY (id);

ALTER TABLE ONLY quality_probe_rules
    ADD CONSTRAINT quality_probe_rules_pkey PRIMARY KEY (id);

ALTER TABLE ONLY recharge_orders
    ADD CONSTRAINT recharge_orders_pkey PRIMARY KEY (id);

ALTER TABLE ONLY recharge_orders
    ADD CONSTRAINT recharge_orders_provider_trade_no_key UNIQUE (provider_trade_no);

ALTER TABLE ONLY tags
    ADD CONSTRAINT tags_pkey PRIMARY KEY (id);

ALTER TABLE ONLY usage_logs
    ADD CONSTRAINT usage_logs_pkey PRIMARY KEY (id);

ALTER TABLE ONLY usage_logs
    ADD CONSTRAINT usage_logs_request_id_key UNIQUE (request_id);

ALTER TABLE ONLY users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);

ALTER TABLE ONLY wallets
    ADD CONSTRAINT wallets_pkey PRIMARY KEY (id);

ALTER TABLE ONLY wallets
    ADD CONSTRAINT wallets_user_id_kind_key UNIQUE (user_id, kind);

ALTER TABLE ONLY withdrawal_methods
    ADD CONSTRAINT withdrawal_methods_pkey PRIMARY KEY (code);

ALTER TABLE ONLY withdrawals
    ADD CONSTRAINT withdrawals_pkey PRIMARY KEY (id);

CREATE INDEX api_key_bindings_channel_idx ON api_key_bindings USING btree (channel_id);

CREATE INDEX api_keys_user_id_idx ON api_keys USING btree (user_id);

CREATE INDEX base_model_tags_tag_id_idx ON base_model_tags USING btree (tag_id, base_model_id);

CREATE INDEX base_model_time_prices_model_idx ON base_model_time_prices USING btree (base_model_id) WHERE is_active;

CREATE UNIQUE INDEX channel_tiers_vendor_name_key ON channel_tiers USING btree (lower(vendor), lower(name));

CREATE UNIQUE INDEX channels_merchant_tier_seq_key ON channels USING btree (merchant_id, tier_id, tier_seq);

CREATE INDEX channels_tier_id_idx ON channels USING btree (tier_id);

CREATE UNIQUE INDEX ledger_entries_idempotency_key ON ledger_entries USING btree (wallet_id, kind, ref_type, ref_id) WHERE (ref_id IS NOT NULL);

CREATE INDEX ledger_entries_wallet_time_idx ON ledger_entries USING btree (wallet_id, created_at DESC);

CREATE INDEX listing_probes_created_at_idx ON listing_probes USING btree (created_at);

CREATE INDEX listing_probes_listing_time_idx ON listing_probes USING btree (listing_id, created_at DESC);

CREATE INDEX listing_quality_probes_channel_time_idx ON listing_quality_probes USING btree (channel_id, created_at DESC);

CREATE INDEX listing_quality_probes_created_at_idx ON listing_quality_probes USING btree (created_at);

CREATE INDEX listing_quality_probes_listing_time_idx ON listing_quality_probes USING btree (listing_id, created_at DESC);

CREATE INDEX listings_channel_id_idx ON listings USING btree (channel_id);

CREATE INDEX listings_merchant_id_idx ON listings USING btree (merchant_id);

CREATE INDEX listings_routing_idx ON listings USING btree (base_model_id, multiplier_bps) WHERE (status = 'active'::text);

CREATE INDEX listings_test_pending_idx ON listings USING btree (updated_at) WHERE (test_status = 'pending'::text);

CREATE UNIQUE INDEX merchants_slug_lower_uniq ON merchants USING btree (lower(slug)) WHERE (slug IS NOT NULL);

CREATE INDEX merchants_status_idx ON merchants USING btree (status);

CREATE INDEX model_price_catalog_provider_idx ON model_price_catalog USING btree (provider);

CREATE INDEX model_price_sync_runs_started_idx ON model_price_sync_runs USING btree (started_at DESC);

CREATE INDEX oauth_accounts_user_id_idx ON oauth_accounts USING btree (user_id);

CREATE INDEX payment_methods_gateway_id_idx ON payment_methods USING btree (gateway_id);

CREATE UNIQUE INDEX quality_probe_rules_kind_tier_key ON quality_probe_rules USING btree (kind, COALESCE(tier_id, ''::text));

CREATE INDEX recharge_orders_created_idx ON recharge_orders USING btree (created_at DESC, id DESC);

CREATE INDEX recharge_orders_gateway_id_idx ON recharge_orders USING btree (gateway_id);

CREATE INDEX recharge_orders_pending_expires_idx ON recharge_orders USING btree (expires_at) WHERE (status = 'pending'::text);

CREATE INDEX recharge_orders_user_time_idx ON recharge_orders USING btree (user_id, created_at DESC);

CREATE INDEX usage_logs_api_key_time_idx ON usage_logs USING btree (api_key_id, created_at DESC);

CREATE INDEX usage_logs_created_idx ON usage_logs USING btree (created_at DESC);

CREATE INDEX usage_logs_listing_time_idx ON usage_logs USING btree (listing_id, created_at DESC);

CREATE INDEX usage_logs_merchant_time_idx ON usage_logs USING btree (merchant_id, created_at DESC);

CREATE INDEX usage_logs_user_time_idx ON usage_logs USING btree (user_id, created_at DESC);

CREATE UNIQUE INDEX users_email_lower_key ON users USING btree (lower(email));

CREATE INDEX withdrawals_created_idx ON withdrawals USING btree (created_at DESC, id DESC);

CREATE INDEX withdrawals_merchant_time_idx ON withdrawals USING btree (merchant_id, created_at DESC);

CREATE INDEX withdrawals_pending_idx ON withdrawals USING btree (created_at) WHERE (status = 'pending'::text);

CREATE TRIGGER api_key_routing_updated_at BEFORE UPDATE ON api_key_routing FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER api_keys_updated_at BEFORE UPDATE ON api_keys FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER base_model_time_prices_updated_at BEFORE UPDATE ON base_model_time_prices FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER base_models_updated_at BEFORE UPDATE ON base_models FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER channel_tiers_updated_at BEFORE UPDATE ON channel_tiers FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER channels_updated_at BEFORE UPDATE ON channels FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER email_settings_updated_at BEFORE UPDATE ON email_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER listings_updated_at BEFORE UPDATE ON listings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER merchants_updated_at BEFORE UPDATE ON merchants FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER oauth_providers_updated_at BEFORE UPDATE ON oauth_providers FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER payment_gateways_updated_at BEFORE UPDATE ON payment_gateways FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER payment_methods_updated_at BEFORE UPDATE ON payment_methods FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER platform_settings_updated_at BEFORE UPDATE ON platform_settings FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER quality_probe_rules_updated_at BEFORE UPDATE OF kind, tier_id, model_ids, fallback_any, reasoning_effort, enabled, interval_secs ON quality_probe_rules FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER recharge_orders_updated_at BEFORE UPDATE ON recharge_orders FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER users_updated_at BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER wallets_updated_at BEFORE UPDATE ON wallets FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER withdrawal_methods_updated_at BEFORE UPDATE ON withdrawal_methods FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TRIGGER withdrawals_updated_at BEFORE UPDATE ON withdrawals FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE ONLY api_key_bindings
    ADD CONSTRAINT api_key_bindings_api_key_id_fkey FOREIGN KEY (api_key_id) REFERENCES api_keys(id) ON DELETE CASCADE;

ALTER TABLE ONLY api_key_bindings
    ADD CONSTRAINT api_key_bindings_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE;

ALTER TABLE ONLY api_key_routing
    ADD CONSTRAINT api_key_routing_api_key_id_fkey FOREIGN KEY (api_key_id) REFERENCES api_keys(id) ON DELETE CASCADE;

ALTER TABLE ONLY api_keys
    ADD CONSTRAINT api_keys_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE ONLY base_model_tags
    ADD CONSTRAINT base_model_tags_base_model_id_fkey FOREIGN KEY (base_model_id) REFERENCES base_models(id) ON DELETE CASCADE;

ALTER TABLE ONLY base_model_tags
    ADD CONSTRAINT base_model_tags_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES tags(id) ON DELETE CASCADE;

ALTER TABLE ONLY base_model_time_prices
    ADD CONSTRAINT base_model_time_prices_base_model_id_fkey FOREIGN KEY (base_model_id) REFERENCES base_models(id) ON DELETE CASCADE;

ALTER TABLE ONLY channels
    ADD CONSTRAINT channels_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE;

ALTER TABLE ONLY channels
    ADD CONSTRAINT channels_tier_id_fkey FOREIGN KEY (tier_id) REFERENCES channel_tiers(id);

ALTER TABLE ONLY email_settings
    ADD CONSTRAINT email_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id);

ALTER TABLE ONLY ledger_entries
    ADD CONSTRAINT ledger_entries_operator_id_fkey FOREIGN KEY (operator_id) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE ONLY ledger_entries
    ADD CONSTRAINT ledger_entries_wallet_id_fkey FOREIGN KEY (wallet_id) REFERENCES wallets(id) ON DELETE RESTRICT;

ALTER TABLE ONLY listing_metrics
    ADD CONSTRAINT listing_metrics_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES listings(id) ON DELETE CASCADE;

ALTER TABLE ONLY listing_probes
    ADD CONSTRAINT listing_probes_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE;

ALTER TABLE ONLY listing_probes
    ADD CONSTRAINT listing_probes_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES listings(id) ON DELETE CASCADE;

ALTER TABLE ONLY listing_quality_probes
    ADD CONSTRAINT listing_quality_probes_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE;

ALTER TABLE ONLY listing_quality_probes
    ADD CONSTRAINT listing_quality_probes_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES listings(id) ON DELETE CASCADE;

ALTER TABLE ONLY listing_quality_probes
    ADD CONSTRAINT listing_quality_probes_rule_id_fkey FOREIGN KEY (rule_id) REFERENCES quality_probe_rules(id) ON DELETE SET NULL;

ALTER TABLE ONLY listings
    ADD CONSTRAINT listings_banned_by_fkey FOREIGN KEY (banned_by) REFERENCES users(id);

ALTER TABLE ONLY listings
    ADD CONSTRAINT listings_base_model_id_fkey FOREIGN KEY (base_model_id) REFERENCES base_models(id);

ALTER TABLE ONLY listings
    ADD CONSTRAINT listings_channel_id_fkey FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE RESTRICT;

ALTER TABLE ONLY listings
    ADD CONSTRAINT listings_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id) ON DELETE CASCADE;

ALTER TABLE ONLY merchants
    ADD CONSTRAINT merchants_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY merchants
    ADD CONSTRAINT merchants_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES users(id);

ALTER TABLE ONLY oauth_accounts
    ADD CONSTRAINT oauth_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE ONLY payment_methods
    ADD CONSTRAINT payment_methods_gateway_id_fkey FOREIGN KEY (gateway_id) REFERENCES payment_gateways(id) ON DELETE RESTRICT;

ALTER TABLE ONLY platform_settings
    ADD CONSTRAINT platform_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id);

ALTER TABLE ONLY quality_probe_rules
    ADD CONSTRAINT quality_probe_rules_tier_id_fkey FOREIGN KEY (tier_id) REFERENCES channel_tiers(id) ON DELETE CASCADE;

ALTER TABLE ONLY recharge_orders
    ADD CONSTRAINT recharge_orders_gateway_id_fkey FOREIGN KEY (gateway_id) REFERENCES payment_gateways(id) ON DELETE RESTRICT;

ALTER TABLE ONLY recharge_orders
    ADD CONSTRAINT recharge_orders_pay_method_fkey FOREIGN KEY (pay_method) REFERENCES payment_methods(code) ON DELETE RESTRICT;

ALTER TABLE ONLY recharge_orders
    ADD CONSTRAINT recharge_orders_refunded_by_fkey FOREIGN KEY (refunded_by) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE ONLY recharge_orders
    ADD CONSTRAINT recharge_orders_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id);

ALTER TABLE ONLY usage_logs
    ADD CONSTRAINT usage_logs_api_key_id_fkey FOREIGN KEY (api_key_id) REFERENCES api_keys(id) ON DELETE SET NULL;

ALTER TABLE ONLY usage_logs
    ADD CONSTRAINT usage_logs_listing_id_fkey FOREIGN KEY (listing_id) REFERENCES listings(id) ON DELETE SET NULL;

ALTER TABLE ONLY usage_logs
    ADD CONSTRAINT usage_logs_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id);

ALTER TABLE ONLY usage_logs
    ADD CONSTRAINT usage_logs_time_price_id_fkey FOREIGN KEY (time_price_id) REFERENCES base_model_time_prices(id) ON DELETE SET NULL;

ALTER TABLE ONLY usage_logs
    ADD CONSTRAINT usage_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id);

ALTER TABLE ONLY wallets
    ADD CONSTRAINT wallets_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT;

ALTER TABLE ONLY withdrawals
    ADD CONSTRAINT withdrawals_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchants(id);

ALTER TABLE ONLY withdrawals
    ADD CONSTRAINT withdrawals_method_fkey FOREIGN KEY (method) REFERENCES withdrawal_methods(code) ON DELETE RESTRICT;

ALTER TABLE ONLY withdrawals
    ADD CONSTRAINT withdrawals_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE ONLY withdrawals
    ADD CONSTRAINT withdrawals_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES users(id);

INSERT INTO tags (id, name, category, sort_order) VALUES
    ('tools',        '工具调用',   'capability', 10),
    ('reasoning',    '深度推理',   'capability', 20),
    ('coding',       '代码生成',   'capability', 30),
    ('vision',       '视觉理解',   'modality',   40),
    ('audio',        '原生音频',   'modality',   50),
    ('prompt-cache', '上下文缓存', 'feature',    60),
    ('long-context', '超长上下文', 'feature',    70),
    ('json-schema',  '结构化输出', 'feature',    80)
ON CONFLICT (id) DO NOTHING;

INSERT INTO platform_settings DEFAULT VALUES;
INSERT INTO oauth_providers (provider) VALUES ('github'), ('google');
INSERT INTO email_settings DEFAULT VALUES;
