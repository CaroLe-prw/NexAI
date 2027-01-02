ALTER TABLE platform_settings
    ADD COLUMN codex_search_price_micros BIGINT CHECK (codex_search_price_micros BETWEEN 0 AND 100000000),
    ADD COLUMN grok_search_price_micros BIGINT CHECK (grok_search_price_micros BETWEEN 0 AND 100000000),
    ADD COLUMN gemini_search_price_micros BIGINT CHECK (gemini_search_price_micros BETWEEN 0 AND 100000000);

COMMENT ON COLUMN platform_settings.codex_search_price_micros IS 'Codex 独立搜索接口（/v1/alpha/search）每次价格（micros，USD），未乘商户倍率；为空按默认 10000（$0.01），0 = 免费';
COMMENT ON COLUMN platform_settings.grok_search_price_micros IS 'Grok 服务端搜索每次价格（micros，USD），未乘商户倍率；为空按默认 5000（$0.005），0 = 免费';
COMMENT ON COLUMN platform_settings.gemini_search_price_micros IS 'Gemini 3 及以上谷歌搜索每次查询价格（micros，USD），未乘商户倍率；为空或 0 = 不收费';

ALTER TABLE usage_logs
    ADD COLUMN search_count INTEGER CHECK (search_count > 0),
    ADD COLUMN search_price_micros BIGINT CHECK (search_price_micros >= 0);

COMMENT ON COLUMN usage_logs.search_count IS '本次计费的搜索次数；空 = 没有按次计费的搜索';
COMMENT ON COLUMN usage_logs.search_price_micros IS '调用时的每次搜索价格快照（micros，USD），未乘商户倍率；搜索费 = 次数 × 单价 × multiplier_bps / 10000，已包含在 cost_micros 中';
