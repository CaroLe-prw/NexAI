CREATE TABLE listing_fingerprints (
    id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    listing_id      UUID NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    upstream_model  TEXT NOT NULL,
    status          TEXT NOT NULL CHECK (status IN ('scored', 'failed', 'unsupported')),
    model_rank      INTEGER CHECK (model_rank >= 1),
    top_model       TEXT,
    top_probability DOUBLE PRECISION,
    error           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (status <> 'scored'
           OR (model_rank IS NOT NULL AND top_model IS NOT NULL AND top_probability IS NOT NULL))
);

CREATE INDEX listing_fingerprints_listing_time_idx ON listing_fingerprints (listing_id, created_at DESC);
CREATE INDEX listing_fingerprints_created_at_idx ON listing_fingerprints (created_at);

COMMENT ON TABLE listing_fingerprints IS '模型指纹检测记录：上架检测时以及 monitor 定时对每个在售模型各测一轮，每轮一行';
COMMENT ON COLUMN listing_fingerprints.listing_id IS '被检测的上架记录 ID';
COMMENT ON COLUMN listing_fingerprints.upstream_model IS '实际请求上游使用的模型名（快照），改名后旧记录不再参与结论';
COMMENT ON COLUMN listing_fingerprints.status IS '结果：scored 已得出排名 / failed 请求失败或回答无效 / unsupported 参考库未收录该型号';
COMMENT ON COLUMN listing_fingerprints.model_rank IS '所售标准模型在参考库中的相似度排名，1 表示最像';
COMMENT ON COLUMN listing_fingerprints.top_model IS '最像的参考型号';
COMMENT ON COLUMN listing_fingerprints.top_probability IS '最像型号的置信度（0-1）';
COMMENT ON COLUMN listing_fingerprints.error IS '失败原因，status = failed 时有值';
