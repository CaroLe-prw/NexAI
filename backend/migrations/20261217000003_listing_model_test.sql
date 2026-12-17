ALTER TABLE listings
    ADD COLUMN test_status     TEXT CHECK (test_status IN ('pending', 'passed', 'failed')),
    ADD COLUMN test_error      TEXT,
    ADD COLUMN tested_at       TIMESTAMPTZ,
    ADD COLUMN test_claimed_at TIMESTAMPTZ;

CREATE INDEX listings_test_pending_idx ON listings (updated_at) WHERE test_status = 'pending';

COMMENT ON COLUMN listings.test_status     IS '上架检测状态：pending 检测中 / passed 通过 / failed 未通过；为空表示未检测（历史数据或从未申请上架）。上架前由 monitor 进程向上游发送一次 hi，通过后才会变为在售';
COMMENT ON COLUMN listings.test_error      IS '最近一次上架检测失败的原因（截断）';
COMMENT ON COLUMN listings.tested_at       IS '最近一次上架检测完成时间';
COMMENT ON COLUMN listings.test_claimed_at IS 'monitor 领取检测任务的时间，用于防止重复检测；超时未写回会被重新领取，重新申请检测时清空';
