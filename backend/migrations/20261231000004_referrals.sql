ALTER TABLE platform_settings
    ADD COLUMN referral_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN referral_admin_credit_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN referral_rate_bps INTEGER NOT NULL DEFAULT 500
        CHECK (referral_rate_bps BETWEEN 0 AND 10000),
    ADD COLUMN referral_freeze_hours INTEGER NOT NULL DEFAULT 0
        CHECK (referral_freeze_hours BETWEEN 0 AND 8760),
    ADD COLUMN referral_valid_days INTEGER NOT NULL DEFAULT 0
        CHECK (referral_valid_days BETWEEN 0 AND 3650),
    ADD COLUMN referral_cap_micros BIGINT NOT NULL DEFAULT 0
        CHECK (referral_cap_micros BETWEEN 0 AND 1000000000000);

COMMENT ON COLUMN platform_settings.referral_enabled IS '是否启用邀请返利；关闭后注册忽略邀请码、新充值不返利，已有返利额度仍可转入余额';
COMMENT ON COLUMN platform_settings.referral_admin_credit_enabled IS '管理员人工增加消费余额是否产生返利';
COMMENT ON COLUMN platform_settings.referral_rate_bps IS '返利比例（基点），500 = 5%，按到账金额计算，不含支付手续费';
COMMENT ON COLUMN platform_settings.referral_freeze_hours IS '返利冻结期（小时），冻结期内不能转入余额；0 = 不冻结';
COMMENT ON COLUMN platform_settings.referral_valid_days IS '被邀请人注册后多少天内的充值产生返利；0 = 永久';
COMMENT ON COLUMN platform_settings.referral_cap_micros IS '每个被邀请人最多产生的返利总额（micros）；0 = 无上限';

CREATE TABLE referral_accounts (
    user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    code       TEXT NOT NULL UNIQUE CHECK (code ~ '^[2-9A-HJ-NP-Z]{8}$'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

COMMENT ON TABLE referral_accounts IS '邀请人账户，首次打开邀请返利页面时创建；返利额度的所有变动都先锁定本行';
COMMENT ON COLUMN referral_accounts.code IS '邀请码，8 位大写字母和数字，不含易混淆的 0 O 1 I';

CREATE TABLE referrals (
    invitee_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    inviter_id UUID NOT NULL REFERENCES referral_accounts(user_id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (invitee_id <> inviter_id)
);

CREATE INDEX referrals_inviter_idx ON referrals (inviter_id);

COMMENT ON TABLE referrals IS '邀请关系，仅在新用户注册时写入，之后不变更';

CREATE TABLE referral_rewards (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    inviter_id    UUID NOT NULL REFERENCES referral_accounts(user_id) ON DELETE CASCADE,
    invitee_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source        TEXT NOT NULL CHECK (source IN ('recharge_order', 'adjustment')),
    source_ref    TEXT NOT NULL,
    base_micros   BIGINT NOT NULL CHECK (base_micros > 0),
    rate_bps      INTEGER NOT NULL CHECK (rate_bps BETWEEN 1 AND 10000),
    amount_micros BIGINT NOT NULL CHECK (amount_micros > 0),
    used_micros   BIGINT NOT NULL DEFAULT 0 CHECK (used_micros BETWEEN 0 AND amount_micros),
    available_at  TIMESTAMPTZ NOT NULL,
    reversed_at   TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (source, source_ref)
);

CREATE INDEX referral_rewards_inviter_idx ON referral_rewards (inviter_id, id DESC);
CREATE INDEX referral_rewards_invitee_idx ON referral_rewards (invitee_id);
CREATE INDEX referral_rewards_created_at_idx ON referral_rewards (created_at);

COMMENT ON TABLE referral_rewards IS '邀请返利明细，每笔充值最多一行；可用额度 = 未扣回的行 amount_micros - used_micros 之和';
COMMENT ON COLUMN referral_rewards.source IS '返利来源：recharge_order 在线充值 / adjustment 管理员增加余额';
COMMENT ON COLUMN referral_rewards.source_ref IS '来源 ID：充值订单 ID 或调账流水 ID，与 source 组合唯一，防止重复返利';
COMMENT ON COLUMN referral_rewards.base_micros IS '参与返利的到账金额（micros）';
COMMENT ON COLUMN referral_rewards.rate_bps IS '产生返利时的比例快照（基点）';
COMMENT ON COLUMN referral_rewards.amount_micros IS '返利金额（micros），受单人上限约束';
COMMENT ON COLUMN referral_rewards.used_micros IS '已转入余额或已用于抵扣退款的金额（micros）';
COMMENT ON COLUMN referral_rewards.available_at IS '冻结期结束时间，之后可转入余额';
COMMENT ON COLUMN referral_rewards.reversed_at IS '充值退款后扣回返利的时间';

ALTER TABLE ledger_entries
    DROP CONSTRAINT ledger_entries_kind_check,
    ADD CONSTRAINT ledger_entries_kind_check CHECK (kind IN (
        'recharge', 'usage', 'earning', 'withdraw_freeze', 'withdraw_release', 'withdraw_paid',
        'refund', 'adjustment', 'probe_subsidy', 'referral_transfer', 'referral_reversal'));

COMMENT ON COLUMN ledger_entries.kind IS '流水类型：recharge 充值 / usage 调用扣费 / earning 商户收益入账 / withdraw_freeze 提现冻结 / withdraw_release 提现解冻 / withdraw_paid 提现完成 / refund 退款 / adjustment 人工调账 / probe_subsidy 平台检测补贴 / referral_transfer 返利转入余额 / referral_reversal 返利扣回';
