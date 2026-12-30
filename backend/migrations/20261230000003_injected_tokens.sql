ALTER TABLE listing_probes ADD COLUMN injected_tokens INTEGER CHECK (injected_tokens >= 0);
ALTER TABLE usage_logs ADD COLUMN injected_tokens INTEGER CHECK (injected_tokens >= 0);

COMMENT ON COLUMN listing_probes.injected_tokens IS '估算的上游注入 tokens：上游返回的总输入（含缓存）减去探测消息与协议的固定开销；上游未返回用量时为空';
COMMENT ON COLUMN usage_logs.injected_tokens IS '估算的上游注入 tokens（偏保守）：上游返回的总输入（含缓存）减去请求自身内容的估算值；仅对短的纯文本请求估算，其余为空';
