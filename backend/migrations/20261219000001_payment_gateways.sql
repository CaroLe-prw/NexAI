CREATE TABLE payment_gateways (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name                TEXT        NOT NULL,
    provider            TEXT        NOT NULL DEFAULT 'epay' CHECK (provider IN ('epay')),
    api_base_url        TEXT        NOT NULL,
    pid                 TEXT        NOT NULL,
    sign_type           TEXT        NOT NULL CHECK (sign_type IN ('md5', 'rsa')),
    secret_ciphertext   BYTEA       NOT NULL,
    secret_nonce        BYTEA       NOT NULL,
    secret_hint         TEXT        NOT NULL,
    platform_public_key TEXT,
    is_active           BOOLEAN     NOT NULL DEFAULT true,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (sign_type <> 'rsa' OR platform_public_key IS NOT NULL)
);
CREATE TRIGGER payment_gateways_updated_at BEFORE UPDATE ON payment_gateways
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE  payment_gateways                     IS '支付网关（第三方收款商户），由管理员配置，充值方式引用网关下单。已被充值方式或订单引用的网关不能删除';
COMMENT ON COLUMN payment_gateways.id                  IS '网关 ID，同时用于异步回调地址 /api/payments/epay/notify/{id}';
COMMENT ON COLUMN payment_gateways.name                IS '网关名称，仅后台展示，如 彩虹易支付主商户';
COMMENT ON COLUMN payment_gateways.provider            IS '网关协议：epay 易支付';
COMMENT ON COLUMN payment_gateways.api_base_url        IS '网关接口根地址，如 https://pay.example.com，不含 submit.php 等路径';
COMMENT ON COLUMN payment_gateways.pid                 IS '网关分配的商户 ID';
COMMENT ON COLUMN payment_gateways.sign_type           IS '签名方式：md5 易支付 V1（商户密钥 MD5）/ rsa 易支付 V2（商户私钥 SHA256WithRSA 签名、平台公钥验签）';
COMMENT ON COLUMN payment_gateways.secret_ciphertext   IS '商户密钥密文（AES-256-GCM）：md5 时为商户密钥，rsa 时为商户私钥 PEM';
COMMENT ON COLUMN payment_gateways.secret_nonce        IS '商户密钥加密 nonce';
COMMENT ON COLUMN payment_gateways.secret_hint         IS '脱敏后的商户密钥，仅用于展示';
COMMENT ON COLUMN payment_gateways.platform_public_key IS '平台公钥 PEM，rsa 时必填，用于验证异步回调签名';
COMMENT ON COLUMN payment_gateways.is_active           IS '是否启用，停用后引用该网关的充值方式不能下单，已下单的回调仍会正常入账';
COMMENT ON COLUMN payment_gateways.created_at          IS '创建时间';
COMMENT ON COLUMN payment_gateways.updated_at          IS '更新时间（触发器自动维护）';

ALTER TABLE payment_methods
    ADD COLUMN gateway_id      UUID REFERENCES payment_gateways (id) ON DELETE RESTRICT,
    ADD COLUMN gateway_channel TEXT CHECK (gateway_channel IN ('alipay', 'wxpay', 'qqpay')),
    ADD CONSTRAINT payment_methods_gateway_pair CHECK ((gateway_id IS NULL) = (gateway_channel IS NULL));
CREATE INDEX payment_methods_gateway_id_idx ON payment_methods (gateway_id);

COMMENT ON COLUMN payment_methods.gateway_id      IS '下单使用的支付网关 ID；为空表示未接入网关，开发者无法使用该方式下单';
COMMENT ON COLUMN payment_methods.gateway_channel IS '网关支付通道：alipay 支付宝 / wxpay 微信 / qqpay QQ 钱包，与 gateway_id 同时为空或同时有值';

ALTER TABLE recharge_orders
    ADD COLUMN gateway_id      UUID REFERENCES payment_gateways (id) ON DELETE RESTRICT,
    ADD COLUMN gateway_channel TEXT,
    ADD COLUMN expires_at      TIMESTAMPTZ;
CREATE INDEX recharge_orders_gateway_id_idx ON recharge_orders (gateway_id);
CREATE INDEX recharge_orders_pending_expires_idx ON recharge_orders (expires_at) WHERE status = 'pending';

COMMENT ON COLUMN recharge_orders.gateway_id      IS '下单时的支付网关快照，异步回调按此网关验签';
COMMENT ON COLUMN recharge_orders.gateway_channel IS '下单时的网关支付通道快照';
COMMENT ON COLUMN recharge_orders.expires_at      IS '待支付截止时间，超时后订单自动关闭；关闭后仍收到支付成功回调会照常入账';
