ALTER TABLE channels
    ADD COLUMN web_tools BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN channels.web_tools IS '上游是否支持 DeepSeek 单独的搜索和抓取接口（/v1/tools/search、/v1/tools/fetch），由商户开启，开启时会实际请求一次上游';

ALTER TABLE platform_settings
    ADD COLUMN deepseek_search_price_micros BIGINT CHECK (deepseek_search_price_micros BETWEEN 0 AND 100000000),
    ADD COLUMN deepseek_fetch_price_micros BIGINT CHECK (deepseek_fetch_price_micros BETWEEN 0 AND 100000000);

COMMENT ON COLUMN platform_settings.deepseek_search_price_micros IS 'DeepSeek 单独搜索接口每次价格（micros，USD），未乘商户倍率；为空按默认 5000（$5 / 千次），0 = 免费';
COMMENT ON COLUMN platform_settings.deepseek_fetch_price_micros IS 'DeepSeek 单独抓取接口每次价格（micros，USD），未乘商户倍率；为空按默认 5000（$5 / 千次），0 = 免费';

ALTER TABLE usage_logs
    ADD COLUMN search_kind TEXT CHECK (search_kind IN ('search', 'fetch'));

COMMENT ON COLUMN usage_logs.search_kind IS '按次计费的类型：search 搜索 / fetch 网页抓取；为空且 search_count 有值时为搜索';
