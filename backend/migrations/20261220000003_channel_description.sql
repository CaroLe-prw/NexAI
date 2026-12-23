ALTER TABLE channels
    ADD COLUMN description TEXT;

COMMENT ON COLUMN channels.description IS '渠道描述（如上游稳定性、适用场景说明），展示在模型广场卡片';
