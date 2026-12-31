use std::{sync::Arc, time::Duration};

use common::{
    PgPool,
    billing::{TimePriceMode, TokenUsage, bill, load_pricing},
};
use sqlx::FromRow;
use tokio::time::MissedTickBehavior;
use uuid::Uuid;

use crate::{probe::ProbeResult, state::MonitorState};

const CLEANUP_INTERVAL: Duration = Duration::from_secs(3600);
const RETENTION_DAYS: i32 = 90;
const PROBE_INPUT_LIMIT: i32 = 1_000;
const CHECK_INPUT_LIMIT: i32 = 4_000;
const CHECK_OUTPUT_LIMIT: i32 = 32_000;
const REF_TYPE: &str = "probe_subsidy";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubsidyKind {
    Probe,
    Candy,
    Pelican,
    Fingerprint,
}

impl SubsidyKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Probe => "probe",
            Self::Candy => "candy",
            Self::Pelican => "pelican",
            Self::Fingerprint => "fingerprint",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Probe => "探测",
            Self::Candy => "糖果题",
            Self::Pelican => "绘图",
            Self::Fingerprint => "指纹",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TokenSpend {
    input: i32,
    output: i32,
}

impl TokenSpend {
    pub fn of(result: &ProbeResult) -> Option<Self> {
        if !result.ok() || result.tokens_estimated {
            return None;
        }
        Some(Self {
            input: result.prompt_tokens?.max(0),
            output: result.completion_tokens?.max(0),
        })
    }

    fn capped(self, kind: SubsidyKind, probe_output_limit: i32) -> Self {
        let (input, output) = match kind {
            SubsidyKind::Probe => (PROBE_INPUT_LIMIT, probe_output_limit),
            _ => (CHECK_INPUT_LIMIT, CHECK_OUTPUT_LIMIT),
        };
        Self {
            input: self.input.min(input),
            output: self.output.min(output),
        }
    }
}

#[derive(FromRow)]
struct Terms {
    merchant_id: Uuid,
    channel_id: Uuid,
    channel_name: String,
    base_model_id: String,
    upstream_model: String,
    multiplier_bps: i32,
    long_context_surcharge: bool,
    time_price_mode: TimePriceMode,
}

pub async fn record(
    state: &MonitorState,
    listing_id: Uuid,
    kind: SubsidyKind,
    spend: Option<TokenSpend>,
) {
    let Some(spend) = spend else {
        return;
    };
    let probe_output_limit = i32::try_from(state.config.max_output_tokens).unwrap_or(i32::MAX);
    if let Err(error) = pay(&state.db, listing_id, kind, spend, probe_output_limit).await {
        tracing::warn!(%listing_id, kind = kind.as_str(), %error, "failed to pay probe subsidy");
    }
}

async fn pay(
    db: &PgPool,
    listing_id: Uuid,
    kind: SubsidyKind,
    spend: TokenSpend,
    probe_output_limit: i32,
) -> Result<(), sqlx::Error> {
    let terms: Option<Terms> = sqlx::query_as(
        "SELECT c.merchant_id, c.id AS channel_id, c.name AS channel_name, l.base_model_id,
                l.upstream_model,
                effective_multiplier_bps(l.multiplier_bps, c.pending_multiplier_bps,
                    c.multiplier_effective_at) AS multiplier_bps,
                c.long_context_surcharge, c.time_price_mode
         FROM listings l JOIN channels c ON c.id = l.channel_id
         WHERE l.id = $1 AND (SELECT probe_subsidy_enabled FROM platform_settings)",
    )
    .bind(listing_id)
    .fetch_optional(db)
    .await?;
    let Some(terms) = terms else {
        return Ok(());
    };
    let Some(pricing) = load_pricing(db, &terms.base_model_id).await? else {
        return Ok(());
    };
    let billed = spend.capped(kind, probe_output_limit);
    let usage = TokenUsage {
        prompt: billed.input,
        completion: billed.output,
        ..TokenUsage::default()
    };
    let amount_micros = bill(
        &pricing,
        terms.multiplier_bps,
        0,
        terms.long_context_surcharge,
        terms.time_price_mode,
        &usage,
    )
    .map_or(0, |bill| bill.merchant_earning_micros);
    if amount_micros <= 0 {
        return Ok(());
    }
    let mut tx = db.begin().await?;
    let subsidy_id: i64 = sqlx::query_scalar(
        "INSERT INTO probe_subsidies
            (merchant_id, channel_id, channel_name, base_model_id, upstream_model, kind,
             input_tokens, output_tokens, billed_input_tokens, billed_output_tokens,
             multiplier_bps, amount_micros)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id",
    )
    .bind(terms.merchant_id)
    .bind(terms.channel_id)
    .bind(&terms.channel_name)
    .bind(&terms.base_model_id)
    .bind(&terms.upstream_model)
    .bind(kind.as_str())
    .bind(spend.input)
    .bind(spend.output)
    .bind(billed.input)
    .bind(billed.output)
    .bind(terms.multiplier_bps)
    .bind(amount_micros)
    .fetch_one(&mut *tx)
    .await?;
    let (wallet_id, balance_after): (Uuid, i64) = sqlx::query_as(
        "INSERT INTO wallets AS w (user_id, kind, balance_micros)
         SELECT owner_user_id, 'merchant', $2 FROM merchants WHERE id = $1
         ON CONFLICT (user_id, kind)
             DO UPDATE SET balance_micros = w.balance_micros + EXCLUDED.balance_micros
         RETURNING w.id, w.balance_micros",
    )
    .bind(terms.merchant_id)
    .bind(amount_micros)
    .fetch_one(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO ledger_entries (wallet_id, kind, amount_micros, balance_after_micros,
            ref_type, ref_id, memo)
         VALUES ($1, 'probe_subsidy', $2, $3, $4, $5, $6)",
    )
    .bind(wallet_id)
    .bind(amount_micros)
    .bind(balance_after)
    .bind(REF_TYPE)
    .bind(subsidy_id.to_string())
    .bind(format!(
        "平台检测补贴 · {} · {} · {} · 输入 {} / 输出 {}",
        kind.label(),
        terms.channel_name,
        terms.base_model_id,
        billed.input,
        billed.output,
    ))
    .execute(&mut *tx)
    .await?;
    tx.commit().await
}

pub async fn run(state: Arc<MonitorState>) {
    let mut ticker = tokio::time::interval(CLEANUP_INTERVAL);
    ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
    loop {
        ticker.tick().await;
        if let Err(error) = sqlx::query(
            "DELETE FROM probe_subsidies WHERE created_at < now() - make_interval(days => $1)",
        )
        .bind(RETENTION_DAYS)
        .execute(&state.db)
        .await
        {
            tracing::warn!(%error, "failed to delete expired probe subsidies");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::probe::ErrorKind;

    fn result(prompt: Option<i32>, completion: Option<i32>, estimated: bool) -> ProbeResult {
        let mut result = ProbeResult::failure(ErrorKind::Http, None, "");
        result.error_kind = None;
        result.prompt_tokens = prompt;
        result.completion_tokens = completion;
        result.tokens_estimated = estimated;
        result
    }

    #[test]
    fn only_reported_usage_of_successful_requests_counts() {
        let spend = TokenSpend {
            input: 30,
            output: 80,
        };
        assert_eq!(
            TokenSpend::of(&result(Some(30), Some(80), false)),
            Some(spend)
        );
        assert_eq!(TokenSpend::of(&result(Some(30), Some(80), true)), None);
        assert_eq!(TokenSpend::of(&result(None, Some(80), false)), None);
        assert_eq!(TokenSpend::of(&result(Some(30), None, false)), None);
        let mut failed = result(Some(30), Some(80), false);
        failed.error_kind = Some(ErrorKind::Stream);
        assert_eq!(TokenSpend::of(&failed), None);
    }

    #[test]
    fn inflated_usage_is_capped() {
        let huge = TokenSpend {
            input: 900_000,
            output: 900_000,
        };
        let probe = huge.capped(SubsidyKind::Probe, 128);
        assert_eq!((probe.input, probe.output), (1_000, 128));
        for kind in [
            SubsidyKind::Candy,
            SubsidyKind::Pelican,
            SubsidyKind::Fingerprint,
        ] {
            let spend = huge.capped(kind, 128);
            assert_eq!((spend.input, spend.output), (4_000, 32_000));
        }
    }
}
