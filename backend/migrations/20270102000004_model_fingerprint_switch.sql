ALTER TABLE base_models
    ADD COLUMN fingerprint_enabled BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN base_models.fingerprint_enabled IS '是否检测模型指纹：关闭后上架检测和定期检测都不再比对该型号，模型广场显示为不检测';

UPDATE base_models SET fingerprint_enabled = false WHERE id LIKE 'grok%';
