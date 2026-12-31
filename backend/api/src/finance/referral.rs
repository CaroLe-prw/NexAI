pub mod account;
pub mod admin;

use rand_core::{OsRng, RngCore};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

use super::{LedgerInsert, insert_ledger};
use crate::response::{ApiError, internal};

const CODE_LEN: usize = 8;
const CODE_ALPHABET: &[u8; 32] = b"23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const REWARD_STATUSES: [&str; 4] = ["available", "frozen", "transferred", "reversed"];
const REVERSAL_REF_TYPE: &str = "referral_reward";
const TRANSFER_REF_TYPE: &str = "referral_transfer";

macro_rules! reward_status {
    () => {
        "CASE WHEN r.reversed_at IS NOT NULL THEN 'reversed'
              WHEN r.used_micros >= r.amount_micros THEN 'transferred'
              WHEN r.available_at > now() THEN 'frozen'
              ELSE 'available' END"
    };
}

use reward_status;

#[derive(Debug, Clone, Copy)]
pub enum Source {
    RechargeOrder(Uuid),
    Adjustment(i64),
}

impl Source {
    fn kind(self) -> &'static str {
        match self {
            Self::RechargeOrder(_) => "recharge_order",
            Self::Adjustment(_) => "adjustment",
        }
    }

    fn reference(self) -> String {
        match self {
            Self::RechargeOrder(id) => id.to_string(),
            Self::Adjustment(id) => id.to_string(),
        }
    }
}

pub async fn is_enabled(db: &PgPool) -> Result<bool, ApiError> {
    sqlx::query_scalar("SELECT referral_enabled FROM platform_settings")
        .fetch_one(db)
        .await
        .map_err(internal("load referral switch"))
}

pub async fn resolve_inviter(db: &PgPool, raw: Option<&str>) -> Result<Option<Uuid>, ApiError> {
    let Some(raw) = raw.map(str::trim).filter(|raw| !raw.is_empty()) else {
        return Ok(None);
    };
    if !is_enabled(db).await? {
        return Ok(None);
    }
    let code = normalize_code(raw).ok_or(ApiError::ReferralCodeInvalid)?;
    let inviter: Option<Uuid> = sqlx::query_scalar(
        "SELECT a.user_id FROM referral_accounts a JOIN users u ON u.id = a.user_id
         WHERE a.code = $1 AND u.status = 'active'",
    )
    .bind(code)
    .fetch_optional(db)
    .await
    .map_err(internal("resolve referral code"))?;
    inviter.map(Some).ok_or(ApiError::ReferralCodeInvalid)
}

#[derive(sqlx::FromRow)]
struct Terms {
    rate_bps: i32,
    freeze_hours: i32,
    cap_micros: i64,
    earned_micros: i64,
}

pub async fn reward(
    conn: &mut PgConnection,
    invitee_id: Uuid,
    source: Source,
    base_micros: i64,
) -> Result<(), sqlx::Error> {
    let inviter_id: Option<Uuid> =
        sqlx::query_scalar("SELECT inviter_id FROM referrals WHERE invitee_id = $1")
            .bind(invitee_id)
            .fetch_optional(&mut *conn)
            .await?;
    let Some(inviter_id) = inviter_id else {
        return Ok(());
    };
    lock_account(conn, inviter_id).await?;
    let terms: Option<Terms> = sqlx::query_as(
        "SELECT s.referral_rate_bps AS rate_bps, s.referral_freeze_hours AS freeze_hours,
                s.referral_cap_micros AS cap_micros,
                COALESCE((SELECT sum(w.amount_micros) FROM referral_rewards w
                          WHERE w.invitee_id = f.invitee_id AND w.reversed_at IS NULL), 0)::bigint
                    AS earned_micros
         FROM referrals f
         JOIN users u ON u.id = f.inviter_id AND u.status = 'active'
         CROSS JOIN platform_settings s
         WHERE f.invitee_id = $1
           AND s.referral_enabled
           AND (s.referral_admin_credit_enabled OR $2 <> 'adjustment')
           AND (s.referral_valid_days = 0
                OR f.created_at + make_interval(days => s.referral_valid_days) >= now())",
    )
    .bind(invitee_id)
    .bind(source.kind())
    .fetch_optional(&mut *conn)
    .await?;
    let Some(terms) = terms else {
        return Ok(());
    };
    let amount_micros = reward_amount(
        base_micros,
        terms.rate_bps,
        terms.cap_micros,
        terms.earned_micros,
    );
    if amount_micros <= 0 {
        return Ok(());
    }
    sqlx::query(
        "INSERT INTO referral_rewards (inviter_id, invitee_id, source, source_ref, base_micros,
            rate_bps, amount_micros, available_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now() + make_interval(hours => $8))
         ON CONFLICT (source, source_ref) DO NOTHING",
    )
    .bind(inviter_id)
    .bind(invitee_id)
    .bind(source.kind())
    .bind(source.reference())
    .bind(base_micros)
    .bind(terms.rate_bps)
    .bind(amount_micros)
    .bind(terms.freeze_hours)
    .execute(&mut *conn)
    .await?;
    tracing::info!(%inviter_id, %invitee_id, ?source, amount_micros, "referral reward granted");
    Ok(())
}

pub async fn reverse(conn: &mut PgConnection, source: Source) -> Result<(), ApiError> {
    let inviter_id: Option<Uuid> = sqlx::query_scalar(
        "SELECT inviter_id FROM referral_rewards WHERE source = $1 AND source_ref = $2",
    )
    .bind(source.kind())
    .bind(source.reference())
    .fetch_optional(&mut *conn)
    .await
    .map_err(internal("find referral reward"))?;
    let Some(inviter_id) = inviter_id else {
        return Ok(());
    };
    lock_account(conn, inviter_id)
        .await
        .map_err(internal("lock referral account"))?;
    let reversed: Option<(i64, i64)> = sqlx::query_as(
        "UPDATE referral_rewards SET reversed_at = now()
         WHERE source = $1 AND source_ref = $2 AND reversed_at IS NULL
         RETURNING id, used_micros",
    )
    .bind(source.kind())
    .bind(source.reference())
    .fetch_optional(&mut *conn)
    .await
    .map_err(internal("reverse referral reward"))?;
    let Some((reward_id, spent_micros)) = reversed else {
        return Ok(());
    };
    let covered = cover_from_quota(conn, inviter_id, spent_micros).await?;
    let owed = spent_micros - covered;
    if owed > 0 {
        let (wallet_id, balance_after) = credit_consumer(conn, inviter_id, -owed).await?;
        insert_ledger(
            conn,
            LedgerInsert {
                wallet_id,
                kind: "referral_reversal",
                amount_micros: -owed,
                balance_after_micros: balance_after,
                ref_type: REVERSAL_REF_TYPE,
                ref_id: reward_id.to_string(),
                memo: "被邀请人的充值已退款，扣回已转入余额的返利",
                operator_id: None,
            },
            ApiError::Internal,
        )
        .await?;
    }
    tracing::info!(%inviter_id, reward_id, covered, owed, "referral reward reversed");
    Ok(())
}

async fn cover_from_quota(
    conn: &mut PgConnection,
    inviter_id: Uuid,
    needed: i64,
) -> Result<i64, ApiError> {
    if needed <= 0 {
        return Ok(0);
    }
    sqlx::query_scalar(
        "WITH open AS (
             SELECT id, amount_micros - used_micros AS remaining,
                    (sum(amount_micros - used_micros) OVER (ORDER BY available_at, id)
                     - (amount_micros - used_micros))::bigint AS before
             FROM referral_rewards
             WHERE inviter_id = $1 AND reversed_at IS NULL AND used_micros < amount_micros
         ), taken AS (
             UPDATE referral_rewards r
             SET used_micros = r.used_micros + LEAST(open.remaining, $2 - open.before)
             FROM open
             WHERE r.id = open.id AND open.before < $2
             RETURNING LEAST(open.remaining, $2 - open.before) AS amount
         )
         SELECT COALESCE(sum(amount), 0)::bigint FROM taken",
    )
    .bind(inviter_id)
    .bind(needed)
    .fetch_one(&mut *conn)
    .await
    .map_err(internal("cover reversal from referral quota"))
}

async fn lock_account(conn: &mut PgConnection, user_id: Uuid) -> Result<bool, sqlx::Error> {
    let locked: Option<Uuid> =
        sqlx::query_scalar("SELECT user_id FROM referral_accounts WHERE user_id = $1 FOR UPDATE")
            .bind(user_id)
            .fetch_optional(&mut *conn)
            .await?;
    Ok(locked.is_some())
}

async fn credit_consumer(
    conn: &mut PgConnection,
    user_id: Uuid,
    amount_micros: i64,
) -> Result<(Uuid, i64), ApiError> {
    sqlx::query_as(
        "INSERT INTO wallets AS w (user_id, kind, balance_micros) VALUES ($1, 'consumer', $2)
         ON CONFLICT (user_id, kind)
         DO UPDATE SET balance_micros = w.balance_micros + EXCLUDED.balance_micros
         RETURNING id, balance_micros",
    )
    .bind(user_id)
    .bind(amount_micros)
    .fetch_one(&mut *conn)
    .await
    .map_err(internal("apply referral wallet change"))
}

fn reward_amount(base_micros: i64, rate_bps: i32, cap_micros: i64, earned_micros: i64) -> i64 {
    let share = i128::from(base_micros.max(0)) * i128::from(rate_bps.max(0)) / 10_000;
    let share = i64::try_from(share).unwrap_or(i64::MAX);
    if cap_micros > 0 {
        share.min((cap_micros - earned_micros).max(0))
    } else {
        share
    }
}

fn normalize_code(raw: &str) -> Option<String> {
    let code = raw.trim().to_ascii_uppercase();
    (code.len() == CODE_LEN && code.bytes().all(|b| CODE_ALPHABET.contains(&b))).then_some(code)
}

fn random_code() -> String {
    let mut bytes = [0_u8; CODE_LEN];
    OsRng.fill_bytes(&mut bytes);
    bytes
        .iter()
        .map(|b| char::from(CODE_ALPHABET[usize::from(*b) % CODE_ALPHABET.len()]))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewards_follow_the_rate_and_stop_at_the_cap() {
        assert_eq!(reward_amount(100_000_000, 500, 0, 0), 5_000_000);
        assert_eq!(reward_amount(100_000_000, 500, 0, 900_000_000), 5_000_000);
        assert_eq!(reward_amount(100_000_000, 500, 6_000_000, 0), 5_000_000);
        assert_eq!(
            reward_amount(100_000_000, 500, 6_000_000, 5_000_000),
            1_000_000
        );
        assert_eq!(reward_amount(100_000_000, 500, 6_000_000, 6_000_000), 0);
        assert_eq!(reward_amount(100_000_000, 500, 6_000_000, 9_000_000), 0);
        assert_eq!(reward_amount(100_000_000, 0, 0, 0), 0);
        assert_eq!(reward_amount(1, 500, 0, 0), 0);
        assert_eq!(reward_amount(i64::MAX, 10_000, 0, 0), i64::MAX);
    }

    #[test]
    fn codes_are_unambiguous_and_case_insensitive() {
        for _ in 0..200 {
            let code = random_code();
            assert_eq!(normalize_code(&code).as_deref(), Some(code.as_str()));
        }
        assert_eq!(normalize_code(" ab23cd45 ").as_deref(), Some("AB23CD45"));
        for bad in ["", "AB23CD4", "AB23CD456", "AB23CD40", "AB23CDI5", "推广码"] {
            assert_eq!(normalize_code(bad), None, "{bad}");
        }
    }
}
