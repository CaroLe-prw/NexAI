ALTER TABLE channels
    ADD COLUMN time_price_mode TEXT NOT NULL DEFAULT 'platform',
    ADD CONSTRAINT channels_time_price_mode_check
        CHECK (time_price_mode IN ('platform', 'off_peak', 'peak'));

COMMENT ON COLUMN channels.time_price_mode IS '分时定价方式：platform 跟随平台分时规则 / off_peak 始终按规则中的最低倍率 / peak 始终按规则中的最高倍率（时段外的 1 倍也参与比较）；仅影响配置了分时规则的模型';
