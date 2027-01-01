CREATE TABLE redeem_codes (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    batch_id        UUID NOT NULL,
    code_hash       BYTEA NOT NULL UNIQUE,
    code_ciphertext BYTEA NOT NULL,
    code_nonce      BYTEA NOT NULL,
    code_hint       TEXT NOT NULL,
    amount_micros   BIGINT NOT NULL CHECK (amount_micros > 0),
    memo            TEXT,
    expires_at      TIMESTAMPTZ,
    used_by         UUID REFERENCES users(id),
    used_at         TIMESTAMPTZ,
    voided_by       UUID REFERENCES users(id),
    voided_at       TIMESTAMPTZ,
    created_by      UUID NOT NULL REFERENCES users(id),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT redeem_codes_used_pair CHECK ((used_by IS NULL) = (used_at IS NULL)),
    CONSTRAINT redeem_codes_voided_pair CHECK ((voided_by IS NULL) = (voided_at IS NULL)),
    CONSTRAINT redeem_codes_final_state CHECK (used_at IS NULL OR voided_at IS NULL)
);

CREATE INDEX redeem_codes_created_idx ON redeem_codes (created_at DESC, id DESC);
CREATE INDEX redeem_codes_batch_idx ON redeem_codes (batch_id);

COMMENT ON TABLE redeem_codes IS '余额兑换码，每个码只能使用一次；兑换、加余额与记账在同一事务内完成';
COMMENT ON COLUMN redeem_codes.batch_id IS '生成批次，同一次生成的码相同';
COMMENT ON COLUMN redeem_codes.code_hash IS '规范化后兑换码的 SHA-256，用于兑换时查找';
COMMENT ON COLUMN redeem_codes.code_ciphertext IS '兑换码密文（AES-256-GCM），供管理员再次查看';
COMMENT ON COLUMN redeem_codes.code_nonce IS '兑换码密文的随机数';
COMMENT ON COLUMN redeem_codes.code_hint IS '兑换码最后 4 位，用于列表展示与流水备注';
COMMENT ON COLUMN redeem_codes.amount_micros IS '面额（micros，USD），兑换后计入消费钱包';
COMMENT ON COLUMN redeem_codes.memo IS '管理员备注，用户不可见';
COMMENT ON COLUMN redeem_codes.expires_at IS '过期时间，为空表示永久有效';

ALTER TABLE ledger_entries
    DROP CONSTRAINT ledger_entries_kind_check,
    ADD CONSTRAINT ledger_entries_kind_check CHECK (kind IN (
        'recharge', 'usage', 'earning', 'withdraw_freeze', 'withdraw_release', 'withdraw_paid',
        'refund', 'adjustment', 'probe_subsidy', 'referral_transfer', 'referral_reversal',
        'redeem'));

COMMENT ON COLUMN ledger_entries.kind IS '流水类型：recharge 充值 / usage 调用扣费 / earning 商户收益入账 / withdraw_freeze 提现冻结 / withdraw_release 提现解冻 / withdraw_paid 提现完成 / refund 退款 / adjustment 人工调账 / probe_subsidy 平台检测补贴 / referral_transfer 返利转入余额 / referral_reversal 返利扣回 / redeem 兑换码充值';
