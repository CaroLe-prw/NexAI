UPDATE base_models SET vendor = 'Gemini' WHERE lower(trim(vendor)) = 'google';

UPDATE channel_tiers t
SET vendor = 'Gemini'
WHERE lower(trim(t.vendor)) = 'google'
  AND NOT EXISTS (SELECT 1 FROM channel_tiers o
                  WHERE lower(o.vendor) = 'gemini' AND lower(o.name) = lower(t.name));

COMMENT ON COLUMN base_models.vendor IS '模型厂商，如 Anthropic / OpenAI / Gemini';
COMMENT ON COLUMN channel_tiers.vendor IS '所属模型厂商，如 OpenAI / Anthropic / Gemini';
