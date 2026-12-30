ALTER TABLE oauth_accounts ADD COLUMN account_name TEXT;

COMMENT ON COLUMN oauth_accounts.account_name IS '第三方账号名称，仅用于展示：GitHub 用户名 / Google 邮箱；每次登录或绑定时更新，历史记录在下次登录前为空';
