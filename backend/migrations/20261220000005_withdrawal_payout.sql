ALTER TABLE withdrawals
    ADD COLUMN paid_by    UUID REFERENCES users (id) ON DELETE SET NULL,
    ADD COLUMN payout_ref TEXT CHECK (payout_ref IS NULL OR char_length(payout_ref) BETWEEN 1 AND 128);

COMMENT ON COLUMN withdrawals.paid_by    IS '确认打款的管理员';
COMMENT ON COLUMN withdrawals.payout_ref IS '打款流水号 / 链上交易哈希，确认打款时选填';

CREATE INDEX withdrawals_created_idx ON withdrawals (created_at DESC, id DESC);
CREATE INDEX recharge_orders_created_idx ON recharge_orders (created_at DESC, id DESC);

ALTER TABLE recharge_orders
    ADD COLUMN refunded_at     TIMESTAMPTZ,
    ADD COLUMN refunded_by     UUID REFERENCES users (id) ON DELETE SET NULL,
    ADD COLUMN refund_reason   TEXT;

COMMENT ON COLUMN recharge_orders.refunded_at   IS '后台标记退款时间';
COMMENT ON COLUMN recharge_orders.refunded_by   IS '标记退款的管理员';
COMMENT ON COLUMN recharge_orders.refund_reason IS '退款原因';
