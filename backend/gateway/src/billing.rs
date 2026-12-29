use serde::{Deserialize, Serialize};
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
        time_price_id: pricing.time_price_id,
        time_input_bps: pricing.time_input_bps.unwrap_or(UNIT_BPS),
        time_output_bps: pricing.time_output_bps.unwrap_or(UNIT_BPS),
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
        let bill = bill(&pricing(), 9000, 500, true, &usage).unwrap();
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
        let bill = bill(&p, 10_000, 1000, true, &usage).unwrap();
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
        let charged = bill(&p, 10_000, 1000, true, &usage).unwrap();
        assert!(charged.long_context);
        assert_eq!(charged.cost_micros, 1_822_500);
        let waived = bill(&p, 10_000, 1000, false, &usage).unwrap();
        assert!(!waived.long_context);
        assert_eq!(waived.long_context_input_bps, UNIT_BPS);
        assert_eq!(waived.long_context_output_bps, UNIT_BPS);
        assert_eq!(waived.cost_micros, 915_000);
        assert_eq!(waived.merchant_earning_micros, 823_500);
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
        assert_eq!(bill(&p, 10_000, 0, true, &usage).unwrap().cost_micros, 1);
        assert_eq!(bill(&p, 9000, 0, true, &usage).unwrap().cost_micros, 0);
    }
}
