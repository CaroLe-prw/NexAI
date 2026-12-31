ALTER TABLE users ADD COLUMN language TEXT CHECK (language IN ('zh', 'en'));

COMMENT ON COLUMN users.language IS '界面与邮件语言：zh 中文 / en 英文；空 = 尚未记录，首次登录后由前端写入';

ALTER TABLE email_settings
    ADD COLUMN code_subject_en TEXT,
    ADD COLUMN code_body_en TEXT,
    ADD COLUMN reset_subject_en TEXT,
    ADD COLUMN reset_body_en TEXT;

COMMENT ON COLUMN email_settings.code_subject_en IS '英文注册验证码邮件标题，空 = 使用内置英文模板';
COMMENT ON COLUMN email_settings.code_body_en IS '英文注册验证码邮件正文（HTML），空 = 使用内置英文模板';
COMMENT ON COLUMN email_settings.reset_subject_en IS '英文重置密码邮件标题，空 = 使用内置英文模板';
COMMENT ON COLUMN email_settings.reset_body_en IS '英文重置密码邮件正文（HTML），空 = 使用内置英文模板';
