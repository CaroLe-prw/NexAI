ALTER TABLE oauth_accounts
    DROP CONSTRAINT oauth_accounts_provider_check,
    ADD CONSTRAINT oauth_accounts_provider_check CHECK (provider IN ('github', 'google', 'linuxdo'));

ALTER TABLE oauth_providers
    DROP CONSTRAINT oauth_providers_provider_check,
    ADD CONSTRAINT oauth_providers_provider_check CHECK (provider IN ('github', 'google', 'linuxdo'));

INSERT INTO oauth_providers (provider) VALUES ('linuxdo');

COMMENT ON TABLE oauth_accounts IS '第三方登录绑定（GitHub / Google / Linux.do）';
COMMENT ON COLUMN oauth_accounts.provider IS '登录提供方：github / google / linuxdo';
COMMENT ON COLUMN oauth_accounts.account_name IS '第三方账号名称，仅用于展示：GitHub 用户名 / Google 邮箱 / Linux.do 用户名；每次登录或绑定时更新，历史记录在下次登录前为空';
COMMENT ON COLUMN oauth_providers.provider IS '登录方式：github / google / linuxdo';
