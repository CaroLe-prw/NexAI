CREATE TABLE quality_probe_rules (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind             TEXT        NOT NULL CHECK (kind IN ('candy', 'pelican')),
    tier_id          TEXT        REFERENCES channel_tiers (id) ON DELETE CASCADE,
    model_ids        TEXT[]      NOT NULL CHECK (cardinality(model_ids) BETWEEN 1 AND 20),
    fallback_any     BOOLEAN     NOT NULL DEFAULT false,
    reasoning_effort TEXT        CHECK (reasoning_effort IN ('none', 'minimal', 'low', 'medium', 'high', 'xhigh')),
    enabled          BOOLEAN     NOT NULL DEFAULT true,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX quality_probe_rules_kind_tier_key ON quality_probe_rules (kind, COALESCE(tier_id, ''));
CREATE TRIGGER quality_probe_rules_updated_at BEFORE UPDATE ON quality_probe_rules
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  quality_probe_rules                  IS '质量检测规则：每个题型可配置一条默认规则（tier_id 为空）和若干按渠道类型（分组）覆盖的规则';
COMMENT ON COLUMN quality_probe_rules.id               IS '规则 ID';
COMMENT ON COLUMN quality_probe_rules.kind             IS '题型：candy 糖果推理题 / pelican 鹈鹕骑自行车 SVG';
COMMENT ON COLUMN quality_probe_rules.tier_id          IS '适用的渠道类型（分组）；为空表示默认规则，未单独配置的分组使用它';
COMMENT ON COLUMN quality_probe_rules.model_ids        IS '按优先级排列的标准模型 ID：第一个为首选，后续为兜底；取渠道内第一个在售的模型出题';
COMMENT ON COLUMN quality_probe_rules.fallback_any     IS '列表中的模型都不在售时，是否改用该渠道任意一个在售模型';
COMMENT ON COLUMN quality_probe_rules.reasoning_effort IS '思考程度，为空表示不指定；目前仅对 OpenAI 协议生效（reasoning_effort 参数）';
COMMENT ON COLUMN quality_probe_rules.enabled          IS '是否启用';
COMMENT ON COLUMN quality_probe_rules.created_at       IS '创建时间';
COMMENT ON COLUMN quality_probe_rules.updated_at       IS '更新时间（触发器自动维护）';

CREATE TABLE listing_quality_probes (
    id                BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    listing_id        UUID        NOT NULL REFERENCES listings (id) ON DELETE CASCADE,
    channel_id        UUID        NOT NULL REFERENCES channels (id) ON DELETE CASCADE,
    base_model_id     TEXT        NOT NULL,
    upstream_model    TEXT        NOT NULL,
    kind              TEXT        NOT NULL CHECK (kind IN ('candy', 'pelican')),
    rule_id           UUID        REFERENCES quality_probe_rules (id) ON DELETE SET NULL,
    model_source      TEXT        NOT NULL CHECK (model_source IN ('primary', 'fallback', 'any')),
    reasoning_effort  TEXT,
    verdict           TEXT        NOT NULL CHECK (verdict IN ('passed', 'failed', 'error')),
    reasons           TEXT[]      NOT NULL DEFAULT '{}',
    error_kind        TEXT,
    status_code       INTEGER,
    nonce             TEXT        NOT NULL,
    scene             TEXT,
    expected_answer   INTEGER,
    answer            INTEGER,
    prompt            TEXT        NOT NULL,
    output            TEXT,
    svg               TEXT,
    svg_elements      INTEGER,
    truncated         BOOLEAN     NOT NULL DEFAULT false,
    ttft_ms           INTEGER,
    latency_ms        INTEGER,
    completion_tokens INTEGER,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX listing_quality_probes_channel_time_idx ON listing_quality_probes (channel_id, created_at DESC);
CREATE INDEX listing_quality_probes_listing_time_idx ON listing_quality_probes (listing_id, created_at DESC);
CREATE INDEX listing_quality_probes_created_at_idx ON listing_quality_probes (created_at);

COMMENT ON TABLE  listing_quality_probes                   IS '模型质量检测记录：monitor 定时对每个在售模型出糖果推理题和鹈鹕骑自行车 SVG 题，用于发现降智、掉包与缓存重放';
COMMENT ON COLUMN listing_quality_probes.id                IS '记录 ID（自增）';
COMMENT ON COLUMN listing_quality_probes.listing_id        IS '被检测的上架记录 ID';
COMMENT ON COLUMN listing_quality_probes.channel_id        IS '上架记录所属渠道 ID';
COMMENT ON COLUMN listing_quality_probes.base_model_id     IS '标准模型 ID（快照）';
COMMENT ON COLUMN listing_quality_probes.upstream_model    IS '实际请求上游使用的模型名（快照）';
COMMENT ON COLUMN listing_quality_probes.kind              IS '题型：candy 糖果推理题 / pelican 鹈鹕骑自行车 SVG';
COMMENT ON COLUMN listing_quality_probes.rule_id           IS '命中的质量检测规则 ID';
COMMENT ON COLUMN listing_quality_probes.model_source      IS '出题模型来源：primary 规则首选模型 / fallback 规则中的兜底模型 / any 规则模型均不在售时任选的在售模型';
COMMENT ON COLUMN listing_quality_probes.reasoning_effort  IS '本次请求使用的思考程度';
COMMENT ON COLUMN listing_quality_probes.verdict           IS '结果：passed 通过 / failed 回答不合格（疑似降智）/ error 请求失败未拿到完整回答';
COMMENT ON COLUMN listing_quality_probes.reasons           IS '未通过的原因列表，如「答案 29，正确为 21」「SVG 缺少校验码」';
COMMENT ON COLUMN listing_quality_probes.error_kind        IS 'verdict = error 时的请求失败分类，与 listing_probes.error_kind 一致';
COMMENT ON COLUMN listing_quality_probes.status_code       IS '上游 HTTP 状态码';
COMMENT ON COLUMN listing_quality_probes.nonce             IS '本次随机校验码，要求模型原样输出，用于识别缓存或预置答案';
COMMENT ON COLUMN listing_quality_probes.scene             IS '鹈鹕题的随机场景';
COMMENT ON COLUMN listing_quality_probes.expected_answer   IS '糖果题的正确答案（随机出题后由程序计算）';
COMMENT ON COLUMN listing_quality_probes.answer            IS '糖果题中模型给出的最终答案';
COMMENT ON COLUMN listing_quality_probes.prompt            IS '本次发送的完整题目';
COMMENT ON COLUMN listing_quality_probes.output            IS '模型回答原文（不含思考过程，截断）';
COMMENT ON COLUMN listing_quality_probes.svg               IS '鹈鹕题提取出的 SVG 原文（仅通过安全检查时保存，可直接用于展示）';
COMMENT ON COLUMN listing_quality_probes.svg_elements      IS 'SVG 中的元素数量';
COMMENT ON COLUMN listing_quality_probes.truncated         IS '回答是否因达到输出上限被截断';
COMMENT ON COLUMN listing_quality_probes.ttft_ms           IS '首字延迟（毫秒）';
COMMENT ON COLUMN listing_quality_probes.latency_ms        IS '请求总耗时（毫秒）';
COMMENT ON COLUMN listing_quality_probes.completion_tokens IS '输出 tokens';
COMMENT ON COLUMN listing_quality_probes.created_at        IS '检测时间';
