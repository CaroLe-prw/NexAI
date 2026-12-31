ALTER TABLE legal_documents
    ADD COLUMN language TEXT NOT NULL DEFAULT 'zh' CHECK (language IN ('zh', 'en'));

DROP INDEX legal_documents_kind_idx;
CREATE INDEX legal_documents_kind_language_idx ON legal_documents (kind, language, id DESC);

COMMENT ON COLUMN legal_documents.language IS '语言：zh 中文 / en 英文；没有对应语言时显示中文';
