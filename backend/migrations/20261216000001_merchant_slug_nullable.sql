-- 商户调用前缀（slug）改为由平台管理员在审核通过时分配，待审与未通过前允许为 NULL；
-- 支持大小写字母（如平台分配给自主申请商户的 S001、S002），并保持大小写不敏感唯一性
ALTER TABLE merchants
    ALTER COLUMN slug DROP NOT NULL;

ALTER TABLE merchants
    DROP CONSTRAINT IF EXISTS merchants_slug_key,
    DROP CONSTRAINT IF EXISTS merchants_slug_check,
    ADD CONSTRAINT merchants_slug_check
        CHECK (slug IS NULL OR slug ~ '^[A-Za-z0-9][A-Za-z0-9-]{1,30}[A-Za-z0-9]$'),
    ADD CONSTRAINT merchants_approved_slug_required_check
        CHECK (status <> 'approved' OR slug IS NOT NULL);

CREATE UNIQUE INDEX IF NOT EXISTS merchants_slug_lower_uniq
    ON merchants (lower(slug))
    WHERE slug IS NOT NULL;

COMMENT ON COLUMN merchants.slug IS '商户标识，由平台在审核通过时分配（如自主申请商户分配 S001、S002）；字母数字和连字符，用作调用前缀，如 S001/claude-3-7-sonnet';
