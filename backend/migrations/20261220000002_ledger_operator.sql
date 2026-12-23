ALTER TABLE ledger_entries
    ADD COLUMN operator_id UUID REFERENCES users (id) ON DELETE SET NULL;

COMMENT ON COLUMN ledger_entries.operator_id IS '操作人（管理员）用户 ID，仅人工调账等后台操作写入；系统自动记账为空';
