ALTER TABLE payment_gateways RENAME COLUMN notify_base_url TO notify_url;
ALTER TABLE payment_gateways RENAME COLUMN return_base_url TO return_url;

UPDATE payment_gateways SET notify_url = notify_url || '/api/payments/epay/notify'
WHERE notify_url IS NOT NULL AND notify_url NOT LIKE '%/api/payments/epay/notify%';
UPDATE payment_gateways SET return_url = return_url || '/console/wallet'
WHERE return_url IS NOT NULL AND return_url NOT LIKE '%/console/wallet%';

COMMENT ON COLUMN payment_gateways.notify_url IS '异步通知地址（完整 URL，需公网可访问），下单时原样传给网关作为 notify_url，指向本系统 /api/payments/epay/notify；为空时该网关不能下单';
COMMENT ON COLUMN payment_gateways.return_url IS '同步跳转地址（完整 URL），支付完成后浏览器跳回此地址，下单时自动追加 tab=orders&order={订单ID} 参数；为空时该网关不能下单';
COMMENT ON COLUMN payment_gateways.id         IS '网关 ID';
