CREATE TABLE platform_settings (
    id                       BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    default_merchant_fee_bps INTEGER     NOT NULL DEFAULT 1000
                             CHECK (default_merchant_fee_bps BETWEEN 0 AND 10000),
    updated_by               UUID        REFERENCES users (id),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TRIGGER platform_settings_updated_at BEFORE UPDATE ON platform_settings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO platform_settings DEFAULT VALUES;

COMMENT ON TABLE  platform_settings                          IS '平台全局配置，单行表（id 恒为 TRUE）';
COMMENT ON COLUMN platform_settings.id                       IS '单行主键，恒为 TRUE';
COMMENT ON COLUMN platform_settings.default_merchant_fee_bps IS '平台抽成比例（基点），1000 = 10%；修改时同步覆盖所有商户的 fee_bps';
COMMENT ON COLUMN platform_settings.updated_by               IS '最近修改人（管理员用户 ID）';
COMMENT ON COLUMN platform_settings.updated_at               IS '更新时间（触发器自动维护）';

ALTER TABLE merchants
    ALTER COLUMN fee_bps SET DEFAULT 1000;

UPDATE merchants
SET fee_bps = (SELECT default_merchant_fee_bps FROM platform_settings)
WHERE fee_bps <> (SELECT default_merchant_fee_bps FROM platform_settings);

COMMENT ON COLUMN merchants.fee_bps IS '平台抽成比例（基点），新申请取 platform_settings.default_merchant_fee_bps；可按商户单独调整，修改平台抽成时会被统一覆盖';
