ALTER TABLE api_keys
    ADD COLUMN ip_whitelist TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN ip_blacklist TEXT[] NOT NULL DEFAULT '{}';

COMMENT ON COLUMN api_keys.ip_whitelist IS '允许调用的来源 IP / CIDR 白名单，为空表示不限制来源 IP';
COMMENT ON COLUMN api_keys.ip_blacklist IS '禁止调用的来源 IP / CIDR 黑名单（优先于白名单生效），为空表示不拦截';
