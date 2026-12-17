CREATE TABLE channel_tiers (
    id          TEXT PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{0,63}$'),
    vendor      TEXT        NOT NULL,
    name        TEXT        NOT NULL,
    description TEXT,
    sort_order  INTEGER     NOT NULL DEFAULT 0,
    is_active   BOOLEAN     NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX channel_tiers_vendor_name_key ON channel_tiers (lower(vendor), lower(name));
CREATE TRIGGER channel_tiers_updated_at BEFORE UPDATE ON channel_tiers
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  channel_tiers             IS '渠道类型字典，由平台配置（如 OpenAI 下的 Team / Plus / Pro / Key），商户接入渠道时只能从中选择';
COMMENT ON COLUMN channel_tiers.id          IS '类型唯一标识，自动生成或指定，如 openai-pro';
COMMENT ON COLUMN channel_tiers.vendor      IS '所属模型厂商，如 OpenAI / Anthropic / Google';
COMMENT ON COLUMN channel_tiers.name        IS '类型显示名称，如 Pro';
COMMENT ON COLUMN channel_tiers.description IS '类型说明，展示给商户和用户';
COMMENT ON COLUMN channel_tiers.sort_order  IS '排序值，越小越靠前';
COMMENT ON COLUMN channel_tiers.is_active   IS '是否启用，停用后商户不能再选择，已接入的渠道不受影响';
COMMENT ON COLUMN channel_tiers.created_at  IS '创建时间';
COMMENT ON COLUMN channel_tiers.updated_at  IS '更新时间（触发器自动维护）';

ALTER TABLE channels
    ADD COLUMN tier_id  TEXT    REFERENCES channel_tiers (id),
    ADD COLUMN tier_seq INTEGER CHECK (tier_seq > 0),
    ADD CONSTRAINT channels_tier_pair CHECK ((tier_id IS NULL) = (tier_seq IS NULL));
ALTER TABLE channels DROP CONSTRAINT IF EXISTS channels_merchant_id_name_key;
CREATE UNIQUE INDEX channels_merchant_tier_seq_key ON channels (merchant_id, tier_id, tier_seq);
CREATE INDEX channels_tier_id_idx ON channels (tier_id);

COMMENT ON COLUMN channels.name     IS '历史渠道名称；绑定渠道类型后由系统按「商户前缀 - 类型」生成，同类型多条时为「商户前缀 - 类型-编号」';
COMMENT ON COLUMN channels.tier_id  IS '渠道类型 ID，商户从平台配置的渠道类型中选择；为空表示历史未分类渠道';
COMMENT ON COLUMN channels.tier_seq IS '同一商户同一类型下的自动编号，从 1 开始；仅 1 条时展示为「S001 - Pro」，多条时展示为「S001 - Pro-1」';
