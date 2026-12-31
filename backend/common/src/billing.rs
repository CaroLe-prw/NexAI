use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

const UNIT_BPS: i32 = 10_000;
const SCALE: i128 = 1_000_000_000_000_000_000;

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct TokenUsage {
    pub prompt: i32,
    pub completion: i32,
    pub cache_read: i32,
    pub cache_write_5m: i32,
    pub cache_write_1h: i32,
}

impl TokenUsage {
    pub fn total_input(&self) -> i64 {
        i64::from(self.prompt)
            + i64::from(self.cache_read)
            + i64::from(self.cache_write_5m)
            + i64::from(self.cache_write_1h)
    }
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct ModelPricing {
    pub id: String,
    pub context_length: Option<i32>,
    pub input_price_micros: i64,
    pub output_price_micros: i64,
    pub cache_read_price_micros: Option<i64>,
    pub cache_write_5m_price_micros: Option<i64>,
    pub cache_write_1h_price_micros: Option<i64>,
    pub long_context_enabled: bool,
    pub long_context_threshold: Option<i32>,
    pub long_context_input_multiplier_bps: i32,
    pub long_context_output_multiplier_bps: i32,
    pub time_price_id: Option<Uuid>,
    pub time_input_bps: Option<i32>,
    pub time_output_bps: Option<i32>,
    pub low_time_price_id: Option<Uuid>,
    pub low_time_input_bps: Option<i32>,
    pub low_time_output_bps: Option<i32>,
    pub high_time_price_id: Option<Uuid>,
    pub high_time_input_bps: Option<i32>,
    pub high_time_output_bps: Option<i32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, sqlx::Type)]
#[sqlx(type_name = "text", rename_all = "snake_case")]
pub enum TimePriceMode {
    Platform,
    OffPeak,
    Peak,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TimePrice {
    pub id: Option<Uuid>,
    pub input_bps: i32,
    pub output_bps: i32,
}

impl TimePrice {
    pub fn average_bps(&self) -> i64 {
        (i64::from(self.input_bps) + i64::from(self.output_bps)) / 2
    }
}

impl ModelPricing {
    pub fn time_price(&self, mode: TimePriceMode) -> TimePrice {
        let (id, input_bps, output_bps) = match mode {
            TimePriceMode::Platform => (
                self.time_price_id,
                self.time_input_bps,
                self.time_output_bps,
            ),
            TimePriceMode::OffPeak => (
                self.low_time_price_id,
                self.low_time_input_bps,
                self.low_time_output_bps,
            ),
            TimePriceMode::Peak => (
                self.high_time_price_id,
                self.high_time_input_bps,
                self.high_time_output_bps,
            ),
        };
        TimePrice {
            id,
            input_bps: input_bps.unwrap_or(UNIT_BPS),
            output_bps: output_bps.unwrap_or(UNIT_BPS),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Bill {
    pub multiplier_bps: i32,
    pub input_price_micros: i64,
    pub output_price_micros: i64,
    pub cache_read_price_micros: i64,
    pub cache_write_5m_price_micros: i64,
    pub cache_write_1h_price_micros: i64,
    pub long_context: bool,
    pub long_context_input_bps: i32,
    pub long_context_output_bps: i32,
    pub time_price_id: Option<Uuid>,
    pub time_input_bps: i32,
    pub time_output_bps: i32,
    pub cost_micros: i64,
    pub platform_fee_micros: i64,
    pub merchant_earning_micros: i64,
}

pub fn bill(
    pricing: &ModelPricing,
    multiplier_bps: i32,
    fee_bps: i32,
    long_context_surcharge: bool,
    time_price_mode: TimePriceMode,
    usage: &TokenUsage,
) -> Option<Bill> {
    let long_context = long_context_surcharge
        && pricing.long_context_enabled
        && pricing
            .long_context_threshold
            .is_some_and(|threshold| usage.total_input() > i64::from(threshold));
    let (long_context_input_bps, long_context_output_bps) = if long_context {
        (
            pricing.long_context_input_multiplier_bps,
            pricing.long_context_output_multiplier_bps,
        )
    } else {
        (UNIT_BPS, UNIT_BPS)
    };
    let input_price = pricing.input_price_micros;
    let time_price = pricing.time_price(time_price_mode);
    let mut bill = Bill {
        multiplier_bps,
        input_price_micros: input_price,
        output_price_micros: pricing.output_price_micros,
        cache_read_price_micros: pricing.cache_read_price_micros.unwrap_or(input_price),
        cache_write_5m_price_micros: pricing.cache_write_5m_price_micros.unwrap_or(input_price),
        cache_write_1h_price_micros: pricing.cache_write_1h_price_micros.unwrap_or(input_price),
        long_context,
        long_context_input_bps,
        long_context_output_bps,
        time_price_id: time_price.id,
        time_input_bps: time_price.input_bps,
        time_output_bps: time_price.output_bps,
        cost_micros: 0,
        platform_fee_micros: 0,
        merchant_earning_micros: 0,
    };

    let amount = |tokens: i32, price: i64| i128::from(tokens) * i128::from(price);
    let input = amount(usage.prompt, bill.input_price_micros)
        + amount(usage.cache_read, bill.cache_read_price_micros)
        + amount(usage.cache_write_5m, bill.cache_write_5m_price_micros)
        + amount(usage.cache_write_1h, bill.cache_write_1h_price_micros);
    let output = amount(usage.completion, bill.output_price_micros);
    let numerator = scale(
        input,
        bill.long_context_input_bps,
        bill.time_input_bps,
        multiplier_bps,
    )?
    .checked_add(scale(
        output,
        bill.long_context_output_bps,
        bill.time_output_bps,
        multiplier_bps,
    )?)?;
    let cost = (numerator + SCALE / 2) / SCALE;
    let fee = (cost * i128::from(fee_bps) + 5000) / 10_000;
    bill.cost_micros = i64::try_from(cost).ok()?;
    bill.platform_fee_micros = i64::try_from(fee).ok()?;
    bill.merchant_earning_micros = bill.cost_micros - bill.platform_fee_micros;
    Some(bill)
}

fn scale(amount: i128, long_context: i32, time: i32, multiplier: i32) -> Option<i128> {
    amount
        .checked_mul(i128::from(long_context))?
        .checked_mul(i128::from(time))?
        .checked_mul(i128::from(multiplier))
}

pub async fn load_pricing(db: &PgPool, id: &str) -> Result<Option<ModelPricing>, sqlx::Error> {
    sqlx::query_as(
        "SELECT b.id, b.context_length, b.input_price_micros, b.output_price_micros, b.cache_read_price_micros,
            b.cache_write_5m_price_micros, b.cache_write_1h_price_micros, b.long_context_enabled,
            b.long_context_threshold, b.long_context_input_multiplier_bps,
            b.long_context_output_multiplier_bps, tp.id AS time_price_id,
            tp.input_multiplier_bps AS time_input_bps, tp.output_multiplier_bps AS time_output_bps,
            low.id AS low_time_price_id, low.input_multiplier_bps AS low_time_input_bps,
            low.output_multiplier_bps AS low_time_output_bps,
            high.id AS high_time_price_id, high.input_multiplier_bps AS high_time_input_bps,
            high.output_multiplier_bps AS high_time_output_bps
         FROM base_models b
         LEFT JOIN LATERAL (
             SELECT t.id, t.input_multiplier_bps, t.output_multiplier_bps
             FROM base_model_time_prices t
             CROSS JOIN LATERAL (
                 SELECT moment::time AS at, EXTRACT(ISODOW FROM moment)::smallint AS weekday
                 FROM (SELECT now() AT TIME ZONE t.timezone AS moment) clock
             ) local
             WHERE t.base_model_id = b.id AND t.is_active AND local.weekday = ANY(t.weekdays)
               AND EXISTS (
                   SELECT 1 FROM unnest(t.start_times, t.end_times) AS w(start_at, end_at)
                   WHERE CASE WHEN w.start_at < w.end_at
                              THEN local.at >= w.start_at AND local.at < w.end_at
                              ELSE local.at >= w.start_at OR local.at < w.end_at END)
             ORDER BY t.id
             LIMIT 1
         ) tp ON true
         LEFT JOIN LATERAL (
             SELECT t.id, t.input_multiplier_bps, t.output_multiplier_bps
             FROM base_model_time_prices t
             WHERE t.base_model_id = b.id AND t.is_active
               AND t.input_multiplier_bps + t.output_multiplier_bps < 20000
             ORDER BY t.input_multiplier_bps + t.output_multiplier_bps, t.id
             LIMIT 1
         ) low ON true
         LEFT JOIN LATERAL (
             SELECT t.id, t.input_multiplier_bps, t.output_multiplier_bps
             FROM base_model_time_prices t
             WHERE t.base_model_id = b.id AND t.is_active
               AND t.input_multiplier_bps + t.output_multiplier_bps > 20000
             ORDER BY t.input_multiplier_bps + t.output_multiplier_bps DESC, t.id
             LIMIT 1
         ) high ON true
         WHERE b.id = $1 AND b.is_active",
    )
    .bind(id)
    .fetch_optional(db)
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pricing() -> ModelPricing {
        ModelPricing {
            id: "m".into(),
            context_length: None,
            input_price_micros: 3_000_000,
            output_price_micros: 15_000_000,
            cache_read_price_micros: Some(300_000),
            cache_write_5m_price_micros: Some(3_750_000),
            cache_write_1h_price_micros: Some(6_000_000),
            long_context_enabled: true,
            long_context_threshold: Some(200_000),
            long_context_input_multiplier_bps: 20_000,
            long_context_output_multiplier_bps: 15_000,
            time_price_id: Some(Uuid::nil()),
            time_input_bps: Some(8000),
            time_output_bps: Some(8000),
            low_time_price_id: Some(Uuid::nil()),
            low_time_input_bps: Some(8000),
            low_time_output_bps: Some(8000),
            high_time_price_id: None,
            high_time_input_bps: None,
            high_time_output_bps: None,
        }
    }

    #[test]
    fn matches_documented_example() {
        let usage = TokenUsage {
            prompt: 1000,
            completion: 2000,
            cache_read: 200_000,
            cache_write_5m: 5000,
            cache_write_1h: 0,
        };
        let bill = bill(&pricing(), 9000, 500, true, TimePriceMode::Platform, &usage).unwrap();
        assert!(bill.long_context);
        assert_eq!(bill.cost_micros, 150_120);
        assert_eq!(bill.platform_fee_micros, 7506);
        assert_eq!(bill.merchant_earning_micros, 142_614);
    }

    #[test]
    fn threshold_is_exclusive_and_cache_price_falls_back() {
        let mut p = pricing();
        p.cache_read_price_micros = None;
        p.time_price_id = None;
        p.time_input_bps = None;
        p.time_output_bps = None;
        let usage = TokenUsage {
            cache_read: 200_000,
            ..TokenUsage::default()
        };
        let bill = bill(&p, 10_000, 1000, true, TimePriceMode::Platform, &usage).unwrap();
        assert!(!bill.long_context);
        assert_eq!(bill.cache_read_price_micros, 3_000_000);
        assert_eq!(bill.cost_micros, 600_000);
        assert_eq!(bill.time_input_bps, 10_000);
    }

    #[test]
    fn waived_surcharge_bills_long_context_at_base_price() {
        let mut p = pricing();
        p.time_price_id = None;
        p.time_input_bps = None;
        p.time_output_bps = None;
        let usage = TokenUsage {
            prompt: 300_000,
            completion: 1000,
            ..TokenUsage::default()
        };
        let charged = bill(&p, 10_000, 1000, true, TimePriceMode::Platform, &usage).unwrap();
        assert!(charged.long_context);
        assert_eq!(charged.cost_micros, 1_822_500);
        let waived = bill(&p, 10_000, 1000, false, TimePriceMode::Platform, &usage).unwrap();
        assert!(!waived.long_context);
        assert_eq!(waived.long_context_input_bps, UNIT_BPS);
        assert_eq!(waived.long_context_output_bps, UNIT_BPS);
        assert_eq!(waived.cost_micros, 915_000);
        assert_eq!(waived.merchant_earning_micros, 823_500);
    }

    #[test]
    fn merchants_can_fix_peak_or_off_peak_price() {
        let peak_rule = Uuid::from_u128(9);
        let mut p = pricing();
        p.low_time_price_id = None;
        p.low_time_input_bps = None;
        p.low_time_output_bps = None;
        p.high_time_price_id = Some(peak_rule);
        p.high_time_input_bps = Some(20_000);
        p.high_time_output_bps = Some(20_000);
        let usage = TokenUsage {
            prompt: 100_000,
            completion: 10_000,
            ..TokenUsage::default()
        };
        for (current, mode, id, cost) in [
            (None, TimePriceMode::Platform, None, 450_000),
            (
                Some(20_000),
                TimePriceMode::Platform,
                Some(peak_rule),
                900_000,
            ),
            (Some(20_000), TimePriceMode::OffPeak, None, 450_000),
            (None, TimePriceMode::Peak, Some(peak_rule), 900_000),
        ] {
            p.time_price_id = current.map(|_| peak_rule);
            p.time_input_bps = current;
            p.time_output_bps = current;
            let bill = bill(&p, 10_000, 1000, true, mode, &usage).unwrap();
            assert_eq!(
                (bill.time_price_id, bill.cost_micros),
                (id, cost),
                "{mode:?}"
            );
        }
    }

    #[test]
    fn rounds_half_up_once() {
        let mut p = pricing();
        p.long_context_enabled = false;
        p.time_input_bps = None;
        p.input_price_micros = 500_000;
        let usage = TokenUsage {
            prompt: 1,
            ..TokenUsage::default()
        };
        assert_eq!(
            bill(&p, 10_000, 0, true, TimePriceMode::Platform, &usage)
                .unwrap()
                .cost_micros,
            1
        );
        assert_eq!(
            bill(&p, 9000, 0, true, TimePriceMode::Platform, &usage)
                .unwrap()
                .cost_micros,
            0
        );
    }
}
