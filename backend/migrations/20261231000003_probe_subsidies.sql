ALTER TABLE ledger_entries
    DROP CONSTRAINT ledger_entries_kind_check,
    ADD CONSTRAINT ledger_entries_kind_check CHECK (kind IN (
        'recharge', 'usage', 'earning', 'withdraw_freeze', 'withdraw_release', 'withdraw_paid',
        'refund', 'adjustment', 'probe_subsidy'));

COMMENT ON COLUMN ledger_entries.kind IS '流水类型：recharge 充值 / usage 调用扣费 / earning 商户收益入账 / withdraw_freeze 提现冻结 / withdraw_release 提现解冻 / withdraw_paid 提现完成 / refund 退款 / adjustment 人工调账 / probe_subsidy 平台检测补贴';

ALTER TABLE platform_settings
    ADD COLUMN probe_subsidy_enabled BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN platform_settings.probe_subsidy_enabled IS '是否补贴平台检测消耗的商户用量；关闭后新的检测不再补贴';

CREATE TABLE probe_subsidies (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    merchant_id     UUID NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
    channel_id      UUID NOT NULL,
    channel_name    TEXT NOT NULL,
    base_model_id   TEXT NOT NULL,
    upstream_model  TEXT NOT NULL,
    kind            TEXT NOT NULL CHECK (kind IN ('probe', 'candy', 'pelican', 'fingerprint')),
    input_tokens    INTEGER NOT NULL CHECK (input_tokens >= 0),
    output_tokens   INTEGER NOT NULL CHECK (output_tokens >= 0),
    billed_input_tokens  INTEGER NOT NULL CHECK (billed_input_tokens BETWEEN 0 AND input_tokens),
    billed_output_tokens INTEGER NOT NULL CHECK (billed_output_tokens BETWEEN 0 AND output_tokens),
    multiplier_bps  INTEGER NOT NULL,
    amount_micros   BIGINT NOT NULL CHECK (amount_micros > 0),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX probe_subsidies_merchant_idx ON probe_subsidies (merchant_id, id DESC);
CREATE INDEX probe_subsidies_created_at_idx ON probe_subsidies (created_at);
CREATE INDEX ledger_entries_probe_subsidy_idx ON ledger_entries (wallet_id) WHERE kind = 'probe_subsidy';

COMMENT ON TABLE probe_subsidies IS '平台主动检测消耗商户上游用量的补贴明细，每次成功请求一行，与一条 probe_subsidy 流水同事务入账；明细保留 90 天，流水永久保留';
COMMENT ON COLUMN probe_subsidies.channel_id IS '被检测的渠道 ID；渠道删除后明细仍保留';
COMMENT ON COLUMN probe_subsidies.channel_name IS '检测时的渠道名称快照';
COMMENT ON COLUMN probe_subsidies.upstream_model IS '实际请求上游使用的模型名，便于与上游账单核对';
COMMENT ON COLUMN probe_subsidies.kind IS '检测类型：probe 可用性探测 / candy 糖果题 / pelican 绘图 / fingerprint 定期指纹；上架检测由商户发起，不补贴';
COMMENT ON COLUMN probe_subsidies.input_tokens IS '上游返回的输入 tokens（含缓存）';
COMMENT ON COLUMN probe_subsidies.output_tokens IS '上游返回的输出 tokens';
COMMENT ON COLUMN probe_subsidies.billed_input_tokens IS '计入补贴的输入 tokens，不超过单次上限';
COMMENT ON COLUMN probe_subsidies.billed_output_tokens IS '计入补贴的输出 tokens，不超过单次上限';
COMMENT ON COLUMN probe_subsidies.multiplier_bps IS '检测当时的商户倍率（基点）';
COMMENT ON COLUMN probe_subsidies.amount_micros IS '补贴金额：平台价 × 分时倍率 × 商户倍率 × 计入的 tokens，不抽成';
