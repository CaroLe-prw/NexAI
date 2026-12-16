CREATE TABLE model_price_catalog (
    model_key                      TEXT PRIMARY KEY,
    provider                       TEXT NOT NULL,
    mode                           TEXT NOT NULL,
    max_input_tokens               INTEGER,
    max_output_tokens              INTEGER,
    input_price_micros             BIGINT NOT NULL CHECK (input_price_micros >= 0),
    output_price_micros            BIGINT NOT NULL CHECK (output_price_micros >= 0),
    cache_read_price_micros        BIGINT CHECK (cache_read_price_micros >= 0),
    cache_write_5m_price_micros    BIGINT CHECK (cache_write_5m_price_micros >= 0),
    cache_write_1h_price_micros    BIGINT CHECK (cache_write_1h_price_micros >= 0),
    long_context_threshold         INTEGER CHECK (long_context_threshold > 0),
    long_context_input_price_micros  BIGINT CHECK (long_context_input_price_micros >= 0),
    long_context_output_price_micros BIGINT CHECK (long_context_output_price_micros >= 0),
    features                       TEXT[] NOT NULL DEFAULT '{}',
    source                         TEXT NOT NULL,
    synced_at                      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX model_price_catalog_provider_idx ON model_price_catalog (provider);

CREATE TABLE model_price_sync_runs (
    id            BIGSERIAL PRIMARY KEY,
    trigger       TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual')),
    status        TEXT NOT NULL CHECK (status IN ('running', 'success', 'unchanged', 'failed')),
    source_url    TEXT NOT NULL,
    content_hash  TEXT,
    total_count   INTEGER NOT NULL DEFAULT 0,
    error         TEXT,
    started_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at   TIMESTAMPTZ
);

CREATE INDEX model_price_sync_runs_started_idx ON model_price_sync_runs (started_at DESC);

ALTER TABLE base_models ADD COLUMN price_source_key TEXT;
