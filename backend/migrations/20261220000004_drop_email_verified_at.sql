-- 移除从未使用的邮箱验证时间字段
ALTER TABLE users
    DROP COLUMN IF EXISTS email_verified_at;
