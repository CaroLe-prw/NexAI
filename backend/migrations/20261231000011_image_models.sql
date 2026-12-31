ALTER TABLE base_models
    ADD COLUMN image_prices_micros BIGINT[],
    ADD CONSTRAINT base_models_image_prices_check
        CHECK (image_prices_micros IS NULL
               OR (cardinality(image_prices_micros) = 4
                   AND cardinality(array_remove(image_prices_micros, NULL)) > 0
                   AND 0 <= ALL (array_remove(image_prices_micros, NULL))));

COMMENT ON COLUMN base_models.image_prices_micros IS '生图模型每张价格（micros，USD），依次为 1K / 2K / 4K / 8K，某一档为空表示不开放；整列为空表示不是生图模型，按 token 计费';

ALTER TABLE usage_logs
    ADD COLUMN image_count INTEGER CHECK (image_count > 0),
    ADD COLUMN image_size TEXT CHECK (image_size IN ('1k', '2k', '4k', '8k')),
    ADD COLUMN image_price_micros BIGINT CHECK (image_price_micros >= 0);

COMMENT ON COLUMN usage_logs.image_count IS '生图模型本次计费的图片张数；空 = 不是生图调用或未返回图片';
COMMENT ON COLUMN usage_logs.image_size IS '本次计费的图片尺寸档位';
COMMENT ON COLUMN usage_logs.image_price_micros IS '调用时的每张基准价快照（micros，USD），未乘商户倍率';
