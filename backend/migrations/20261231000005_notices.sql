CREATE TABLE notices (
    id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title      TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 100),
    content    TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 5000),
    level      TEXT NOT NULL CHECK (level IN ('info', 'important', 'urgent')),
    display    TEXT NOT NULL CHECK (display IN ('bell', 'popup', 'banner')),
    audience   TEXT NOT NULL CHECK (audience IN ('all', 'merchants', 'admins')),
    is_active  BOOLEAN NOT NULL DEFAULT TRUE,
    starts_at  TIMESTAMPTZ,
    ends_at    TIMESTAMPTZ,
    revision   INTEGER NOT NULL DEFAULT 1,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at)
);

CREATE TRIGGER notices_updated_at BEFORE UPDATE ON notices FOR EACH ROW EXECUTE FUNCTION set_updated_at();

COMMENT ON TABLE notices IS '管理员发布的站内通知';
COMMENT ON COLUMN notices.content IS '纯文本内容，前端按文本展示并识别网址，不解析 HTML';
COMMENT ON COLUMN notices.level IS '级别：info 普通 / important 重要 / urgent 紧急';
COMMENT ON COLUMN notices.display IS '展示方式：bell 仅铃铛 / popup 弹窗 / banner 顶部横幅；弹窗和横幅也出现在铃铛列表';
COMMENT ON COLUMN notices.audience IS '接收对象：all 全部用户 / merchants 已入驻商户 / admins 管理员';
COMMENT ON COLUMN notices.starts_at IS '生效时间，空 = 立即生效';
COMMENT ON COLUMN notices.ends_at IS '下线时间，空 = 长期有效';
COMMENT ON COLUMN notices.revision IS '提醒版本，管理员选择重新提醒时加 1，低于该版本的已读记录视为未读';

CREATE TABLE notice_reads (
    notice_id BIGINT NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
    user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    revision  INTEGER NOT NULL,
    read_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (notice_id, user_id)
);

CREATE INDEX notice_reads_user_idx ON notice_reads (user_id);

COMMENT ON TABLE notice_reads IS '通知已读记录，每个用户每条通知一行';
COMMENT ON COLUMN notice_reads.revision IS '用户已读时的通知提醒版本';
