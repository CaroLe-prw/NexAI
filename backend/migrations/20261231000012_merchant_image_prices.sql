ALTER TABLE base_models
    ADD COLUMN is_image BOOLEAN NOT NULL DEFAULT false;

UPDATE base_models SET is_image = true WHERE image_prices_micros IS NOT NULL;

COMMENT ON COLUMN base_models.is_image IS '是否生图模型：按张计费，每张价格由商户在报价中填写';
COMMENT ON COLUMN base_models.image_prices_micros IS '已停用：旧版平台统一配置的每张基准价，仅保留历史数据，价格以 listings.image_prices_micros 为准';

ALTER TABLE listings
    ADD COLUMN image_prices_micros BIGINT[],
    ADD COLUMN pending_image_prices_micros BIGINT[],
    ADD COLUMN image_prices_effective_at TIMESTAMPTZ,
    ADD CONSTRAINT listings_image_prices_check
        CHECK (image_prices_micros IS NULL
               OR (cardinality(image_prices_micros) = 4
                   AND cardinality(array_remove(image_prices_micros, NULL)) > 0
                   AND 0 <= ALL (array_remove(image_prices_micros, NULL)))),
    ADD CONSTRAINT listings_pending_image_prices_check
        CHECK (pending_image_prices_micros IS NULL
               OR (cardinality(pending_image_prices_micros) = 4
                   AND cardinality(array_remove(pending_image_prices_micros, NULL)) > 0
                   AND 0 <= ALL (array_remove(pending_image_prices_micros, NULL)))),
    ADD CONSTRAINT listings_pending_image_prices_pair
        CHECK ((pending_image_prices_micros IS NULL) = (image_prices_effective_at IS NULL));

COMMENT ON COLUMN listings.image_prices_micros IS '生图模型每张用户价（micros，USD，含平台抽成），依次为 1K / 2K / 4K / 8K，某一档为空表示不支持；非生图模型为空';
COMMENT ON COLUMN listings.pending_image_prices_micros IS '商户提交的涨价后每张用户价，到 image_prices_effective_at 后生效；为空表示没有调价';
COMMENT ON COLUMN listings.image_prices_effective_at IS '新图片价格的生效时间；早于当前时间表示已生效，下次编辑渠道时写回 image_prices_micros 并清空';

CREATE FUNCTION effective_image_prices(prices BIGINT[], pending BIGINT[], effective_at TIMESTAMPTZ)
RETURNS BIGINT[]
LANGUAGE sql STABLE
AS $$ SELECT CASE WHEN effective_at <= now() THEN pending ELSE prices END $$;

COMMENT ON FUNCTION effective_image_prices(BIGINT[], BIGINT[], TIMESTAMPTZ) IS '生图报价当前实际生效的每张价格：调价到点后取新价格，否则取报价自身价格';

UPDATE listings l
SET image_prices_micros = (
    SELECT array_agg(
        round(p.price::numeric * effective_multiplier_bps(
            l.multiplier_bps, c.pending_multiplier_bps, c.multiplier_effective_at) / 10000)::bigint
        ORDER BY p.ord)
    FROM unnest(b.image_prices_micros) WITH ORDINALITY AS p(price, ord))
FROM base_models b, channels c
WHERE b.id = l.base_model_id AND c.id = l.channel_id AND b.is_image;

ALTER TABLE channel_tiers
    ADD COLUMN is_image BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN channel_tiers.is_image IS '是否属于 Image 分组：只能上架生图模型，由商户填写每张价格，模型广场单独成组';

UPDATE channel_tiers t
SET is_image = true
WHERE (lower(trim(t.name)) = 'image'
       OR EXISTS (SELECT 1 FROM channels c
                  JOIN listings l ON l.channel_id = c.id
                  JOIN base_models b ON b.id = l.base_model_id
                  WHERE c.tier_id = t.id AND b.is_image))
  AND NOT EXISTS (SELECT 1 FROM channels c
                  JOIN listings l ON l.channel_id = c.id
                  JOIN base_models b ON b.id = l.base_model_id
                  WHERE c.tier_id = t.id AND NOT b.is_image);

ALTER TABLE api_key_routing
    ADD COLUMN max_image_price_micros BIGINT CHECK (max_image_price_micros > 0);

COMMENT ON COLUMN api_key_routing.max_image_price_micros IS '生图模型每张最高价（micros，USD），超过的线路不参与路由，两种路由模式都生效；为空不限';
COMMENT ON COLUMN usage_logs.image_price_micros IS '调用时的每张价格快照（micros，USD）：商户自定价上线后为用户价（倍率固定 10000），此前为未乘倍率的平台基准价';
