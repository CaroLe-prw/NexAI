ALTER TABLE payment_gateways DROP CONSTRAINT IF EXISTS payment_gateways_epusdt_md5;
ALTER TABLE payment_gateways DROP CONSTRAINT IF EXISTS payment_gateways_sign_type_check;

UPDATE payment_gateways SET sign_type = 'hmac' WHERE variant = 'epusdt';

ALTER TABLE payment_gateways
    ADD CONSTRAINT payment_gateways_sign_type_check CHECK (sign_type IN ('md5', 'rsa', 'hmac')),
    ADD CONSTRAINT payment_gateways_epusdt_hmac CHECK ((variant = 'epusdt') = (sign_type = 'hmac'));

COMMENT ON COLUMN payment_gateways.variant      IS '网关类型：epay 标准易支付（彩虹易支付等，跳转 submit.php 下单，主动查单走 api.php / api/pay/query）/ epusdt EPUSDT 原生 GMPay 接口（服务端调用 /payments/gmpay/v1/order/create-transaction 下单，HMAC-SHA256 签名，主动查单走 /pay/check-status）';
COMMENT ON COLUMN payment_gateways.api_base_url IS '网关接口根地址：标准易支付如 https://pay.example.com（拼接 submit.php 等）；EPUSDT 填部署根地址，如 https://epusdt.example.com';
COMMENT ON COLUMN payment_gateways.sign_type    IS '签名方式：md5 易支付 V1 / rsa 易支付 V2 / hmac EPUSDT 原生 GMPay（HMAC-SHA256）';
COMMENT ON COLUMN payment_gateways.secret_ciphertext IS '商户密钥密文（AES-256-GCM）：md5 为易支付商户密钥，rsa 为商户私钥 PEM，hmac 为 EPUSDT API Key 的 secret_key';

ALTER TABLE payment_methods DROP CONSTRAINT IF EXISTS payment_methods_gateway_channel_check;
UPDATE payment_methods m SET gateway_channel = 'auto'
FROM payment_gateways g
WHERE g.id = m.gateway_id AND g.variant = 'epusdt' AND m.gateway_channel = 'alipay';
ALTER TABLE payment_methods
    ADD CONSTRAINT payment_methods_gateway_channel_check
    CHECK (gateway_channel ~ '^(alipay|wxpay|qqpay|auto|[a-z0-9]{2,16}\.[a-z0-9]{2,16})$');

COMMENT ON COLUMN payment_methods.gateway_channel IS '网关支付通道：标准易支付为 alipay / wxpay / qqpay；EPUSDT 为 币种.网络 选择器（如 usdt.tron）或 auto（由用户在 EPUSDT 收银台自选币种与网络）';
