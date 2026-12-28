CREATE TABLE oauth_providers (
    provider          TEXT PRIMARY KEY CHECK (provider IN ('github', 'google')),
    enabled           BOOLEAN     NOT NULL DEFAULT false,
    client_id         TEXT,
    secret_ciphertext BYTEA,
    secret_nonce      BYTEA,
    secret_hint       TEXT,
    redirect_url      TEXT,
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (enabled = false OR (client_id IS NOT NULL AND secret_ciphertext IS NOT NULL
                               AND secret_nonce IS NOT NULL AND redirect_url IS NOT NULL)),
    CHECK ((secret_ciphertext IS NULL) = (secret_nonce IS NULL))
);

CREATE TRIGGER oauth_providers_updated_at BEFORE UPDATE ON oauth_providers
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO oauth_providers (provider) VALUES ('github'), ('google');

COMMENT ON TABLE  oauth_providers                   IS '第三方登录方式的后台配置，接口地址由程序内置，管理员只填 Client ID、密钥和回调地址';
COMMENT ON COLUMN oauth_providers.provider          IS '登录方式：github / google';
COMMENT ON COLUMN oauth_providers.enabled           IS '是否在登录页显示该方式；启用时必须已填好 Client ID、密钥和回调地址';
COMMENT ON COLUMN oauth_providers.client_id         IS '第三方平台分配给本站的 Client ID';
COMMENT ON COLUMN oauth_providers.secret_ciphertext IS 'Client Secret 的 AES-256-GCM 密文';
COMMENT ON COLUMN oauth_providers.secret_nonce      IS '加密 Client Secret 使用的随机 nonce';
COMMENT ON COLUMN oauth_providers.secret_hint       IS 'Client Secret 的脱敏提示，保存后不再明文返回';
COMMENT ON COLUMN oauth_providers.redirect_url      IS '回调地址，须与第三方平台后台填写的一致';
