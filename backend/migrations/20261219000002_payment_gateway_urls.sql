ALTER TABLE payment_gateways
    ADD COLUMN notify_base_url TEXT,
    ADD COLUMN return_base_url TEXT;

COMMENT ON COLUMN payment_gateways.notify_base_url IS '异步回调根地址（公网可访问的 API 地址），下单时拼成 {notify_base_url}/api/payments/epay/notify/{id} 传给网关；为空时该网关不能下单';
COMMENT ON COLUMN payment_gateways.return_base_url IS '支付完成后跳回的前端根地址，下单时拼成 {return_base_url}/console/wallet?tab=orders&order={订单ID}；为空时该网关不能下单';
