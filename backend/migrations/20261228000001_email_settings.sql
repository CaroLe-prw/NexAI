CREATE TABLE email_settings (
    id                  BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
    enabled             BOOLEAN     NOT NULL DEFAULT false,
    host                TEXT,
    port                INTEGER     CHECK (port IS NULL OR port BETWEEN 1 AND 65535),
    tls_mode            TEXT        NOT NULL DEFAULT 'tls' CHECK (tls_mode IN ('tls', 'starttls', 'none')),
    username            TEXT,
    password_ciphertext BYTEA,
    password_nonce      BYTEA,
    password_hint       TEXT,
    from_name           TEXT,
    from_address        TEXT,
    site_url            TEXT,
    code_ttl_minutes    INTEGER     NOT NULL DEFAULT 10 CHECK (code_ttl_minutes BETWEEN 1 AND 1440),
    reset_ttl_minutes   INTEGER     NOT NULL DEFAULT 30 CHECK (reset_ttl_minutes BETWEEN 1 AND 1440),
    updated_by          UUID        REFERENCES users (id),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((password_ciphertext IS NULL) = (password_nonce IS NULL)),
    CHECK (enabled = false OR (host IS NOT NULL AND port IS NOT NULL AND username IS NOT NULL
                               AND password_ciphertext IS NOT NULL AND password_nonce IS NOT NULL
                               AND from_address IS NOT NULL AND site_url IS NOT NULL))
);

CREATE TRIGGER email_settings_updated_at BEFORE UPDATE ON email_settings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO email_settings DEFAULT VALUES;

COMMENT ON TABLE  email_settings                     IS '邮箱发送配置，单行表（id 恒为 TRUE）；启用后同时开放邮箱验证码注册与忘记密码';
COMMENT ON COLUMN email_settings.id                  IS '单行主键，恒为 TRUE';
COMMENT ON COLUMN email_settings.enabled             IS '是否启用邮件服务；启用时必须已填好 SMTP 与发件配置';
COMMENT ON COLUMN email_settings.host                IS 'SMTP 服务器地址';
COMMENT ON COLUMN email_settings.port                IS 'SMTP 服务器端口';
COMMENT ON COLUMN email_settings.tls_mode            IS '加密方式：tls（SSL/TLS，如 465）/ starttls（如 587）/ none';
COMMENT ON COLUMN email_settings.username            IS 'SMTP 登录用户名';
COMMENT ON COLUMN email_settings.password_ciphertext IS 'SMTP 密码的 AES-256-GCM 密文';
COMMENT ON COLUMN email_settings.password_nonce      IS '加密 SMTP 密码使用的随机 nonce';
COMMENT ON COLUMN email_settings.password_hint       IS 'SMTP 密码的脱敏提示，保存后不再明文返回';
COMMENT ON COLUMN email_settings.from_name           IS '发件人显示名称';
COMMENT ON COLUMN email_settings.from_address        IS '发件人邮箱地址';
COMMENT ON COLUMN email_settings.site_url            IS '前端站点根地址，用于拼接重置密码链接';
COMMENT ON COLUMN email_settings.code_ttl_minutes    IS '注册邮箱验证码有效期（分钟）';
COMMENT ON COLUMN email_settings.reset_ttl_minutes   IS '重置密码链接有效期（分钟）';
COMMENT ON COLUMN email_settings.updated_by          IS '最近修改人（管理员用户 ID）';
COMMENT ON COLUMN email_settings.updated_at          IS '更新时间（触发器自动维护）';
