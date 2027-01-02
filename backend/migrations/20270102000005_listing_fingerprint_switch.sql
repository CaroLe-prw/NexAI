ALTER TABLE base_models DROP COLUMN fingerprint_enabled;

ALTER TABLE listings
    ADD COLUMN fingerprint_enabled BOOLEAN NOT NULL DEFAULT true;

COMMENT ON COLUMN listings.fingerprint_enabled IS '是否检测模型指纹，由商户在渠道报价中逐个模型设置，默认开启；关闭后上架检测和定期检测都不比对指纹，模型广场会标明商户已关闭';
