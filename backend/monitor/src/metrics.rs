use common::PgPool;

const REFRESH_SQL: &str = "
WITH probe AS (
    SELECT listing_id,
           count(*)::int AS total,
           count(*) FILTER (WHERE ok)::int AS ok_count,
           sum(completion_tokens) FILTER (WHERE ok AND completion_tokens > 0 AND latency_ms > ttft_ms) AS gen_tokens,
           sum(latency_ms - ttft_ms) FILTER (WHERE ok AND completion_tokens > 0 AND latency_ms > ttft_ms) AS gen_ms,
           (array_agg(ok ORDER BY created_at DESC))[1] AS last_ok,
           max(created_at) AS last_at
    FROM listing_probes
    WHERE created_at >= now() - interval '24 hours'
    GROUP BY listing_id
),
usage AS (
    SELECT listing_id,
           count(*)::int AS total,
           count(*) FILTER (WHERE status_code BETWEEN 200 AND 299)::int AS ok_count,
           sum(cache_read_tokens) AS cache_read,
           sum(cache_read_tokens + cache_write_5m_tokens + cache_write_1h_tokens) AS cache_used,
           sum(prompt_tokens + cache_read_tokens + cache_write_5m_tokens + cache_write_1h_tokens) AS input_total
    FROM usage_logs
    WHERE listing_id IS NOT NULL AND created_at >= now() - interval '24 hours'
    GROUP BY listing_id
),
ttft AS (
    SELECT listing_id, round(avg(ttft_ms))::int AS avg_ms, count(*)::int AS samples
    FROM (
        SELECT listing_id, ttft_ms FROM listing_probes
        WHERE ok AND ttft_ms IS NOT NULL AND created_at >= now() - interval '24 hours'
        UNION ALL
        SELECT listing_id, ttft_ms FROM usage_logs
        WHERE listing_id IS NOT NULL AND ttft_ms IS NOT NULL
          AND status_code BETWEEN 200 AND 299
          AND created_at >= now() - interval '24 hours'
    ) samples
    GROUP BY listing_id
),
slots AS (
    SELECT listing_id,
           greatest(0, least(23, floor(extract(epoch FROM now() - created_at) / 3600)))::int AS slot,
           count(*) AS total,
           count(*) FILTER (WHERE ok) AS ok_count
    FROM listing_probes
    WHERE created_at >= now() - interval '24 hours'
    GROUP BY 1, 2
),
timeline AS (
    SELECT l.id AS listing_id,
           array_agg(
               CASE WHEN s.total IS NULL THEN 'none'
                    WHEN s.ok_count = s.total THEN 'ok'
                    WHEN s.ok_count = 0 THEN 'err'
                    ELSE 'warn' END
               ORDER BY g.slot DESC
           ) AS states
    FROM listings l
    CROSS JOIN generate_series(0, 23) AS g(slot)
    LEFT JOIN slots s ON s.listing_id = l.id AND s.slot = g.slot
    GROUP BY l.id
)
INSERT INTO listing_metrics
    (listing_id, probe_total, probe_ok, request_total, request_ok, avg_ttft_ms, ttft_samples,
     tps, cache_hit_bps, timeline_24h, last_probe_ok, last_probe_at, updated_at)
SELECT l.id,
       coalesce(p.total, 0),
       coalesce(p.ok_count, 0),
       coalesce(u.total, 0),
       coalesce(u.ok_count, 0),
       t.avg_ms,
       coalesce(t.samples, 0),
       CASE WHEN p.gen_ms > 0 THEN p.gen_tokens::float8 * 1000 / p.gen_ms::float8 END,
       CASE WHEN u.cache_used > 0 AND u.input_total > 0
            THEN least(10000, round(u.cache_read * 10000.0 / u.input_total))::int END,
       tl.states,
       p.last_ok,
       p.last_at,
       now()
FROM listings l
JOIN timeline tl ON tl.listing_id = l.id
LEFT JOIN probe p ON p.listing_id = l.id
LEFT JOIN usage u ON u.listing_id = l.id
LEFT JOIN ttft t ON t.listing_id = l.id
ON CONFLICT (listing_id) DO UPDATE SET
    probe_total   = EXCLUDED.probe_total,
    probe_ok      = EXCLUDED.probe_ok,
    request_total = EXCLUDED.request_total,
    request_ok    = EXCLUDED.request_ok,
    avg_ttft_ms   = EXCLUDED.avg_ttft_ms,
    ttft_samples  = EXCLUDED.ttft_samples,
    tps           = EXCLUDED.tps,
    cache_hit_bps = EXCLUDED.cache_hit_bps,
    timeline_24h  = EXCLUDED.timeline_24h,
    last_probe_ok = EXCLUDED.last_probe_ok,
    last_probe_at = EXCLUDED.last_probe_at,
    updated_at    = EXCLUDED.updated_at
";

pub async fn refresh(db: &PgPool) -> Result<u64, sqlx::Error> {
    Ok(sqlx::query(REFRESH_SQL).execute(db).await?.rows_affected())
}

pub async fn cleanup(db: &PgPool, retention_days: i32) -> Result<u64, sqlx::Error> {
    Ok(sqlx::query(
        "DELETE FROM listing_probes WHERE created_at < now() - make_interval(days => $1)",
    )
    .bind(retention_days)
    .execute(db)
    .await?
    .rows_affected())
}
