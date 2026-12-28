ALTER TABLE email_settings
    ADD COLUMN code_subject  TEXT,
    ADD COLUMN code_body     TEXT,
    ADD COLUMN reset_subject TEXT,
    ADD COLUMN reset_body    TEXT;

COMMENT ON COLUMN email_settings.code_subject  IS '注册验证码邮件标题模板，留空使用默认模板；支持 {{site_name}} {{code}} {{minutes}}';
COMMENT ON COLUMN email_settings.code_body     IS '注册验证码邮件正文模板（HTML），留空使用默认模板；支持 {{site_name}} {{code}} {{minutes}}';
COMMENT ON COLUMN email_settings.reset_subject IS '重置密码邮件标题模板，留空使用默认模板；支持 {{site_name}} {{reset_link}} {{minutes}}';
COMMENT ON COLUMN email_settings.reset_body    IS '重置密码邮件正文模板（HTML），留空使用默认模板；支持 {{site_name}} {{reset_link}} {{minutes}}';
