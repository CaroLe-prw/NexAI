ALTER TABLE payment_gateways
    ADD COLUMN variant TEXT NOT NULL DEFAULT 'epay' CHECK (variant IN ('epay', 'epusdt')),
    ADD CONSTRAINT payment_gateways_epusdt_md5 CHECK (variant <> 'epusdt' OR sign_type = 'md5');

COMMENT ON COLUMN payment_gateways.variant IS '网关类型：epay 标准易支付（彩虹易支付等，主动查单走 api.php / api/pay/query）/ epusdt EPUSDT 加密货币网关（易支付兼容下单，主动查单走 /pay/check-status，仅支持 MD5）';

ALTER TABLE payment_methods DROP CONSTRAINT IF EXISTS payment_methods_gateway_channel_check;
ALTER TABLE payment_methods
    ADD CONSTRAINT payment_methods_gateway_channel_check
    CHECK (gateway_channel ~ '^(alipay|wxpay|qqpay|[a-z0-9]{2,16}\.[a-z0-9]{2,16})$');

COMMENT ON COLUMN payment_methods.gateway_channel IS '网关支付通道：标准易支付为 alipay / wxpay / qqpay；EPUSDT 为 alipay（使用 EPUSDT 后台默认币种与网络）或 币种.网络 选择器，如 usdt.tron、usdt.binance';
