CREATE TABLE legal_documents (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    kind         TEXT NOT NULL CHECK (kind IN ('terms', 'privacy')),
    content      TEXT NOT NULL CHECK (char_length(content) BETWEEN 1 AND 50000),
    published_by UUID REFERENCES users(id) ON DELETE SET NULL,
    published_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX legal_documents_kind_idx ON legal_documents (kind, id DESC);

COMMENT ON TABLE legal_documents IS '服务条款与隐私政策，每次发布新增一行，每类最新一行对外生效，历史版本保留备查';
COMMENT ON COLUMN legal_documents.kind IS '类型：terms 服务条款 / privacy 隐私政策';
COMMENT ON COLUMN legal_documents.content IS '纯文本；“# ”“## ”开头为标题，“- ”开头为列表，前端不解析 HTML';
