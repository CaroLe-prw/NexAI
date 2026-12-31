ALTER TABLE platform_settings
    ADD COLUMN guest_market_enabled BOOLEAN NOT NULL DEFAULT TRUE;

COMMENT ON COLUMN platform_settings.guest_market_enabled IS '是否允许未登录的游客查看模型广场（只返回精简数据）';
