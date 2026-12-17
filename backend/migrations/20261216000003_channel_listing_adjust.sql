ALTER TABLE channels ADD COLUMN last_error TEXT;

COMMENT ON COLUMN channels.last_error IS '最近一次测速失败的原因，成功后清空';

ALTER TABLE listings DROP CONSTRAINT IF EXISTS listings_merchant_id_base_model_id_key;
ALTER TABLE listings ADD CONSTRAINT listings_channel_id_base_model_id_key UNIQUE (channel_id, base_model_id);

CREATE INDEX listings_merchant_id_idx ON listings (merchant_id);

COMMENT ON TABLE listings IS '商户上架的模型报价。同一渠道下同一模型只能上架一次，同一商户可在多个渠道上架同一模型并按权重分流';
