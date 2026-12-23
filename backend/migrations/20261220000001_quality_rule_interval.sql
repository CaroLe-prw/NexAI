ALTER TABLE quality_probe_rules
    ADD COLUMN interval_secs INTEGER     NOT NULL DEFAULT 300 CHECK (interval_secs BETWEEN 60 AND 86400),
    ADD COLUMN last_run_at   TIMESTAMPTZ;

COMMENT ON COLUMN quality_probe_rules.interval_secs    IS '检查间隔（秒），60 ~ 86400；monitor 按此间隔对命中该规则的渠道出题检测';
COMMENT ON COLUMN quality_probe_rules.last_run_at      IS '上次检查时间（monitor 每轮开始时写入）；为空表示尚未检查';

DROP TRIGGER quality_probe_rules_updated_at ON quality_probe_rules;
CREATE TRIGGER quality_probe_rules_updated_at
    BEFORE UPDATE OF kind, tier_id, model_ids, fallback_any, reasoning_effort, enabled, interval_secs
    ON quality_probe_rules
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
