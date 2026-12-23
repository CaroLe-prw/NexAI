pub mod admin;
pub mod apply;
pub mod channels;
pub mod listings;
pub mod supervision;

use serde::Serialize;
use sqlx::{PgExecutor, PgPool};
use uuid::Uuid;

use crate::response::{ApiError, internal};

const MIN_NAME_CHARS: usize = 2;
const MAX_NAME_CHARS: usize = 40;
const MIN_DESCRIPTION_CHARS: usize = 10;
const MAX_DESCRIPTION_CHARS: usize = 1000;
const MAX_EMAIL_LEN: usize = 254;
const MIN_SLUG_LEN: usize = 3;
const MAX_SLUG_LEN: usize = 32;
const MAX_FEE_BPS: i32 = 10_000;
const MAX_REASON_CHARS: usize = 200;
const STATUSES: [&str; 4] = ["pending", "approved", "rejected", "suspended"];

macro_rules! select_merchants {
    ($tail:literal) => {
        concat!(
            "SELECT m.id, m.slug, m.name, m.description, m.contact_email, m.status, m.fee_bps,
                m.reject_reason, u.email AS owner_email,
                (SELECT count(*) FROM channels c WHERE c.merchant_id = m.id) AS channel_count,
                (SELECT count(*) FROM listings l WHERE l.merchant_id = m.id) AS listing_count,
                (EXTRACT(EPOCH FROM m.created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM m.reviewed_at) * 1000)::bigint AS reviewed_at_ms
             FROM merchants m
             JOIN users u ON u.id = m.owner_user_id ",
            $tail
        )
    };
}

pub(crate) use select_merchants;

#[derive(Serialize, sqlx::FromRow)]
pub struct MerchantView {
    id: Uuid,
    slug: Option<String>,
    name: String,
    description: Option<String>,
    contact_email: Option<String>,
    status: String,
    fee_bps: i32,
    reject_reason: Option<String>,
    owner_email: String,
    channel_count: i64,
    listing_count: i64,
    created_at_ms: i64,
    reviewed_at_ms: Option<i64>,
}

async fn fetch_by_id<'e>(db: impl PgExecutor<'e>, id: Uuid) -> Result<MerchantView, ApiError> {
    let view: Option<MerchantView> = sqlx::query_as(select_merchants!("WHERE m.id = $1"))
        .bind(id)
        .fetch_optional(db)
        .await
        .map_err(internal("fetch merchant"))?;
    view.ok_or(ApiError::MerchantNotFound)
}

pub(crate) struct OwnedMerchant {
    pub id: Uuid,
    writable: bool,
}

impl OwnedMerchant {
    pub(crate) async fn load(db: &PgPool, user_id: Uuid) -> Result<Self, ApiError> {
        let row: Option<(Uuid, String)> =
            sqlx::query_as("SELECT id, status FROM merchants WHERE owner_user_id = $1")
                .bind(user_id)
                .fetch_optional(db)
                .await
                .map_err(internal("fetch owned merchant"))?;
        match row {
            Some((id, status)) if status == "approved" => Ok(Self { id, writable: true }),
            Some((id, status)) if status == "suspended" => Ok(Self {
                id,
                writable: false,
            }),
            _ => Err(ApiError::MerchantNotApproved),
        }
    }

    pub(crate) fn is_writable(&self) -> bool {
        self.writable
    }

    pub(crate) fn writable(self) -> Result<Self, ApiError> {
        if self.writable {
            Ok(self)
        } else {
            Err(ApiError::MerchantReadOnly)
        }
    }
}

fn parse_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| ApiError::MerchantNotFound)
}

struct ApplicationFields {
    name: String,
    description: String,
    contact_email: String,
}

fn validate_application(
    name: &str,
    description: &str,
    contact_email: &str,
) -> Result<ApplicationFields, ApiError> {
    let name = name.trim();
    if !(MIN_NAME_CHARS..=MAX_NAME_CHARS).contains(&name.chars().count()) {
        return Err(ApiError::MerchantInvalid);
    }
    let description = description.trim();
    if !(MIN_DESCRIPTION_CHARS..=MAX_DESCRIPTION_CHARS).contains(&description.chars().count()) {
        return Err(ApiError::MerchantInvalid);
    }
    let contact_email = contact_email.trim().to_ascii_lowercase();
    if contact_email.len() > MAX_EMAIL_LEN
        || !email_address::EmailAddress::is_valid(&contact_email)
        || contact_email.contains(['<', '>'])
    {
        return Err(ApiError::MerchantInvalid);
    }
    Ok(ApplicationFields {
        name: name.to_owned(),
        description: description.to_owned(),
        contact_email,
    })
}

fn validate_slug(raw: &str) -> Result<String, ApiError> {
    let slug = raw.trim();
    let bytes = slug.as_bytes();
    let valid = (MIN_SLUG_LEN..=MAX_SLUG_LEN).contains(&bytes.len())
        && bytes
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || *b == b'-')
        && bytes.first().is_some_and(u8::is_ascii_alphanumeric)
        && bytes.last().is_some_and(u8::is_ascii_alphanumeric);
    if valid {
        Ok(slug.to_owned())
    } else {
        Err(ApiError::MerchantSlugInvalid)
    }
}

fn validate_fee(fee_bps: i32) -> Result<i32, ApiError> {
    if (0..=MAX_FEE_BPS).contains(&fee_bps) {
        Ok(fee_bps)
    } else {
        Err(ApiError::MerchantFeeInvalid)
    }
}

fn validate_reason(raw: &str) -> Result<String, ApiError> {
    let reason = raw.trim();
    if (1..=MAX_REASON_CHARS).contains(&reason.chars().count()) {
        Ok(reason.to_owned())
    } else {
        Err(ApiError::MerchantReasonInvalid)
    }
}

fn validate_status(raw: &str) -> Result<String, ApiError> {
    let status = raw.trim();
    if STATUSES.contains(&status) {
        Ok(status.to_owned())
    } else {
        Err(ApiError::BadRequest)
    }
}

fn format_slug_number(number: i64) -> String {
    format!("S{number:03}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_application_trims_and_lowercases_email() {
        let fields =
            validate_application(" 星云节点 ", " 自有 H800 集群，稳定供给 ", " BD@Nebula.io ")
                .unwrap();
        assert_eq!(fields.name, "星云节点");
        assert_eq!(fields.description, "自有 H800 集群，稳定供给");
        assert_eq!(fields.contact_email, "bd@nebula.io");
    }

    #[test]
    fn validate_application_rejects_invalid() {
        let desc = "自有 H800 集群，稳定供给";
        assert!(validate_application("星", desc, "a@b.io").is_err());
        assert!(validate_application(&"名".repeat(41), desc, "a@b.io").is_err());
        assert!(validate_application("星云节点", "太短了", "a@b.io").is_err());
        assert!(validate_application("星云节点", &"长".repeat(1001), "a@b.io").is_err());
        assert!(validate_application("星云节点", desc, "not-an-email").is_err());
        assert!(validate_application("星云节点", desc, "<a@b.io>").is_err());
    }

    #[test]
    fn validate_slug_accepts_valid() {
        for raw in ["S001", "fast-cloud", " aurora-grid ", "abc"] {
            assert!(validate_slug(raw).is_ok(), "{raw}");
        }
        assert_eq!(validate_slug(" S002 ").unwrap(), "S002");
    }

    #[test]
    fn validate_slug_rejects_invalid() {
        for raw in [
            "",
            "ab",
            "-abc",
            "abc-",
            "a_bc",
            "a bc",
            "前缀abc",
            &"a".repeat(33),
        ] {
            assert_eq!(
                validate_slug(raw).unwrap_err(),
                ApiError::MerchantSlugInvalid,
                "{raw}"
            );
        }
    }

    #[test]
    fn validate_fee_checks_range() {
        assert_eq!(validate_fee(0).unwrap(), 0);
        assert_eq!(validate_fee(10_000).unwrap(), 10_000);
        assert!(validate_fee(-1).is_err());
        assert!(validate_fee(10_001).is_err());
    }

    #[test]
    fn validate_reason_checks_length() {
        assert_eq!(validate_reason(" 资质不全 ").unwrap(), "资质不全");
        assert!(validate_reason("   ").is_err());
        assert!(validate_reason(&"因".repeat(201)).is_err());
    }

    #[test]
    fn validate_status_accepts_known_only() {
        assert_eq!(validate_status("pending").unwrap(), "pending");
        assert!(validate_status("deleted").is_err());
    }

    #[test]
    fn format_slug_number_pads_to_three_digits() {
        assert_eq!(format_slug_number(1), "S001");
        assert_eq!(format_slug_number(42), "S042");
        assert_eq!(format_slug_number(1234), "S1234");
    }
}
