use axum::{
    Json,
    extract::{Path, State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};
use sqlx::{PgConnection, Postgres, Transaction};
use uuid::Uuid;

use crate::{
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_NAME_CHARS: usize = 64;
const MAX_TIMEZONE_LEN: usize = 64;
const MIN_MULTIPLIER_BPS: i32 = 100;
const MAX_MULTIPLIER_BPS: i32 = 100_000;
const MINUTES_PER_DAY: u16 = 24 * 60;

macro_rules! select_time_prices {
    ($tail:literal) => {
        concat!(
            "SELECT id, base_model_id, name,
                to_char(start_time, 'HH24:MI') AS start_time,
                to_char(end_time, 'HH24:MI') AS end_time,
                weekdays, timezone, input_multiplier_bps, output_multiplier_bps, is_active,
                (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS updated_at_ms
             FROM base_model_time_prices ",
            $tail
        )
    };
}

#[derive(Serialize, sqlx::FromRow)]
pub struct TimePriceView {
    id: Uuid,
    base_model_id: String,
    name: String,
    start_time: String,
    end_time: String,
    weekdays: Vec<i16>,
    timezone: String,
    input_multiplier_bps: i32,
    output_multiplier_bps: i32,
    is_active: bool,
    created_at_ms: i64,
    updated_at_ms: i64,
}

#[derive(Deserialize)]
pub struct TimePriceInput {
    base_model_id: String,
    name: String,
    start_time: String,
    end_time: String,
    #[serde(default = "every_day")]
    weekdays: Vec<i16>,
    timezone: String,
    input_multiplier_bps: i32,
    output_multiplier_bps: i32,
}

#[derive(Deserialize)]
pub struct ActiveInput {
    is_active: bool,
}

#[derive(Serialize)]
pub struct TimePriceList {
    items: Vec<TimePriceView>,
}

#[derive(Serialize)]
pub struct DeletedTimePrice {
    id: Uuid,
}

#[derive(Debug, PartialEq, Eq)]
struct TimePriceFields {
    base_model_id: String,
    name: String,
    start_minutes: u16,
    end_minutes: u16,
    weekdays: Vec<i16>,
    timezone: String,
    input_multiplier_bps: i32,
    output_multiplier_bps: i32,
}

impl TimePriceFields {
    fn start_time(&self) -> String {
        format_minutes(self.start_minutes)
    }

    fn end_time(&self) -> String {
        format_minutes(self.end_minutes)
    }
}

#[derive(sqlx::FromRow)]
struct ExistingWindow {
    start_time: String,
    end_time: String,
    weekdays: Vec<i16>,
    timezone: String,
}

#[derive(sqlx::FromRow)]
struct LockedRow {
    base_model_id: String,
    is_active: bool,
}

pub async fn list(State(state): State<AppState>) -> Result<ApiResponse<TimePriceList>, ApiError> {
    let items: Vec<TimePriceView> = sqlx::query_as(select_time_prices!(
        "ORDER BY base_model_id, start_time, created_at"
    ))
    .fetch_all(&state.db)
    .await
    .map_err(internal("list time prices"))?;
    Ok(ApiResponse::ok(TimePriceList { items }))
}

pub async fn create(
    State(state): State<AppState>,
    payload: Result<Json<TimePriceInput>, JsonRejection>,
) -> Result<ApiResponse<TimePriceView>, ApiError> {
    let Json(input) = payload?;
    let fields = validate_fields(&input)?;
    let mut tx = begin(&state).await?;
    ensure_timezone(&mut tx, &fields.timezone).await?;
    lock_model(&mut tx, &fields.base_model_id).await?;
    ensure_no_conflict(
        &mut tx,
        &fields.base_model_id,
        None,
        fields.start_minutes,
        fields.end_minutes,
        &fields.weekdays,
        &fields.timezone,
    )
    .await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO base_model_time_prices
            (base_model_id, name, start_time, end_time, timezone,
             input_multiplier_bps, output_multiplier_bps, weekdays)
         VALUES ($1, $2, $3::time, $4::time, $5, $6, $7, $8)
         RETURNING id",
    )
    .bind(&fields.base_model_id)
    .bind(&fields.name)
    .bind(fields.start_time())
    .bind(fields.end_time())
    .bind(&fields.timezone)
    .bind(fields.input_multiplier_bps)
    .bind(fields.output_multiplier_bps)
    .bind(&fields.weekdays)
    .fetch_one(&mut *tx)
    .await
    .map_err(internal("create time price"))?;
    let created = fetch_one(&mut tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit create time price"))?;
    Ok(ApiResponse::created(created))
}

pub async fn update(
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<TimePriceInput>, JsonRejection>,
) -> Result<ApiResponse<TimePriceView>, ApiError> {
    let id = parse_id(&id)?;
    let Json(input) = payload?;
    let fields = validate_fields(&input)?;
    let mut tx = begin(&state).await?;
    ensure_timezone(&mut tx, &fields.timezone).await?;
    lock_model(&mut tx, &fields.base_model_id).await?;
    let row = lock_row(&mut tx, id).await?;
    if row.is_active {
        ensure_no_conflict(
            &mut tx,
            &fields.base_model_id,
            Some(id),
            fields.start_minutes,
            fields.end_minutes,
            &fields.weekdays,
            &fields.timezone,
        )
        .await?;
    }
    sqlx::query(
        "UPDATE base_model_time_prices
         SET base_model_id = $2, name = $3, start_time = $4::time, end_time = $5::time,
             timezone = $6, input_multiplier_bps = $7, output_multiplier_bps = $8,
             weekdays = $9
         WHERE id = $1",
    )
    .bind(id)
    .bind(&fields.base_model_id)
    .bind(&fields.name)
    .bind(fields.start_time())
    .bind(fields.end_time())
    .bind(&fields.timezone)
    .bind(fields.input_multiplier_bps)
    .bind(fields.output_multiplier_bps)
    .bind(&fields.weekdays)
    .execute(&mut *tx)
    .await
    .map_err(internal("update time price"))?;
    let view = fetch_one(&mut tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit update time price"))?;
    Ok(ApiResponse::ok(view))
}

pub async fn set_active(
    State(state): State<AppState>,
    Path(id): Path<String>,
    payload: Result<Json<ActiveInput>, JsonRejection>,
) -> Result<ApiResponse<TimePriceView>, ApiError> {
    let id = parse_id(&id)?;
    let Json(input) = payload?;
    let mut tx = begin(&state).await?;
    if input.is_active {
        let model_id: Option<String> =
            sqlx::query_scalar("SELECT base_model_id FROM base_model_time_prices WHERE id = $1")
                .bind(id)
                .fetch_optional(&mut *tx)
                .await
                .map_err(internal("load time price model"))?;
        let model_id = model_id.ok_or(ApiError::TimePriceNotFound)?;
        lock_model(&mut tx, &model_id).await?;
        let row = lock_row(&mut tx, id).await?;
        if row.base_model_id != model_id {
            lock_model(&mut tx, &row.base_model_id).await?;
        }
        let current = fetch_one(&mut tx, id).await?;
        let start = parse_time(&current.start_time)?;
        let end = parse_end_time(&current.end_time)?;
        ensure_no_conflict(
            &mut tx,
            &row.base_model_id,
            Some(id),
            start,
            end,
            &current.weekdays,
            &current.timezone,
        )
        .await?;
    }
    let updated = sqlx::query("UPDATE base_model_time_prices SET is_active = $2 WHERE id = $1")
        .bind(id)
        .bind(input.is_active)
        .execute(&mut *tx)
        .await
        .map_err(internal("toggle time price"))?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::TimePriceNotFound);
    }
    let view = fetch_one(&mut tx, id).await?;
    tx.commit()
        .await
        .map_err(internal("commit toggle time price"))?;
    Ok(ApiResponse::ok(view))
}

pub async fn delete(
    State(state): State<AppState>,
    Path(id): Path<String>,
) -> Result<ApiResponse<DeletedTimePrice>, ApiError> {
    let id = parse_id(&id)?;
    let result = sqlx::query("DELETE FROM base_model_time_prices WHERE id = $1")
        .bind(id)
        .execute(&state.db)
        .await
        .map_err(internal("delete time price"))?;
    if result.rows_affected() == 0 {
        return Err(ApiError::TimePriceNotFound);
    }
    Ok(ApiResponse::ok(DeletedTimePrice { id }))
}

async fn begin(state: &AppState) -> Result<Transaction<'static, Postgres>, ApiError> {
    state
        .db
        .begin()
        .await
        .map_err(internal("begin time price tx"))
}

async fn fetch_one(conn: &mut PgConnection, id: Uuid) -> Result<TimePriceView, ApiError> {
    let view: Option<TimePriceView> = sqlx::query_as(select_time_prices!("WHERE id = $1"))
        .bind(id)
        .fetch_optional(conn)
        .await
        .map_err(internal("fetch time price"))?;
    view.ok_or(ApiError::TimePriceNotFound)
}

async fn lock_model(conn: &mut PgConnection, model_id: &str) -> Result<(), ApiError> {
    let found: Option<String> =
        sqlx::query_scalar("SELECT id FROM base_models WHERE id = $1 FOR UPDATE")
            .bind(model_id)
            .fetch_optional(conn)
            .await
            .map_err(internal("lock base model"))?;
    found.map(|_| ()).ok_or(ApiError::ModelNotFound)
}

async fn lock_row(conn: &mut PgConnection, id: Uuid) -> Result<LockedRow, ApiError> {
    let row: Option<LockedRow> = sqlx::query_as(
        "SELECT base_model_id, is_active FROM base_model_time_prices WHERE id = $1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(conn)
    .await
    .map_err(internal("lock time price"))?;
    row.ok_or(ApiError::TimePriceNotFound)
}

async fn ensure_timezone(conn: &mut PgConnection, timezone: &str) -> Result<(), ApiError> {
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name = $1)")
            .bind(timezone)
            .fetch_one(conn)
            .await
            .map_err(internal("check timezone"))?;
    if exists {
        Ok(())
    } else {
        Err(ApiError::TimePriceInvalid)
    }
}

async fn ensure_no_conflict(
    conn: &mut PgConnection,
    model_id: &str,
    exclude_id: Option<Uuid>,
    start: u16,
    end: u16,
    weekdays: &[i16],
    timezone: &str,
) -> Result<(), ApiError> {
    let others: Vec<ExistingWindow> = sqlx::query_as(
        "SELECT to_char(start_time, 'HH24:MI') AS start_time,
            to_char(end_time, 'HH24:MI') AS end_time, weekdays, timezone
         FROM base_model_time_prices
         WHERE base_model_id = $1 AND is_active AND ($2::uuid IS NULL OR id <> $2)",
    )
    .bind(model_id)
    .bind(exclude_id)
    .fetch_all(conn)
    .await
    .map_err(internal("load active time prices"))?;
    for other in &others {
        if other.timezone != timezone {
            return Err(ApiError::TimePriceTimezoneMismatch);
        }
        let other_start = parse_time(&other.start_time)?;
        let other_end = parse_end_time(&other.end_time)?;
        let shares_day = other.weekdays.iter().any(|day| weekdays.contains(day));
        if shares_day && windows_overlap((start, end), (other_start, other_end)) {
            return Err(ApiError::TimePriceOverlap);
        }
    }
    Ok(())
}

fn parse_id(raw: &str) -> Result<Uuid, ApiError> {
    Uuid::parse_str(raw).map_err(|_| ApiError::TimePriceNotFound)
}

fn validate_fields(input: &TimePriceInput) -> Result<TimePriceFields, ApiError> {
    let base_model_id = input.base_model_id.trim().to_ascii_lowercase();
    if base_model_id.is_empty() {
        return Err(ApiError::TimePriceInvalid);
    }
    let name = input.name.trim();
    let name_chars = name.chars().count();
    if name_chars == 0 || name_chars > MAX_NAME_CHARS {
        return Err(ApiError::TimePriceInvalid);
    }
    let start_minutes = parse_time(&input.start_time)?;
    let end_minutes = parse_end_time(&input.end_time)?;
    let weekdays = normalize_weekdays(&input.weekdays)?;
    if start_minutes == end_minutes {
        return Err(ApiError::TimePriceInvalid);
    }
    let timezone = input.timezone.trim();
    if timezone.is_empty() || timezone.len() > MAX_TIMEZONE_LEN {
        return Err(ApiError::TimePriceInvalid);
    }
    let multiplier_range = MIN_MULTIPLIER_BPS..=MAX_MULTIPLIER_BPS;
    if !multiplier_range.contains(&input.input_multiplier_bps)
        || !multiplier_range.contains(&input.output_multiplier_bps)
    {
        return Err(ApiError::TimePriceInvalid);
    }
    Ok(TimePriceFields {
        base_model_id,
        name: name.to_owned(),
        start_minutes,
        end_minutes,
        weekdays,
        timezone: timezone.to_owned(),
        input_multiplier_bps: input.input_multiplier_bps,
        output_multiplier_bps: input.output_multiplier_bps,
    })
}

fn every_day() -> Vec<i16> {
    (1..=7).collect()
}

fn normalize_weekdays(raw: &[i16]) -> Result<Vec<i16>, ApiError> {
    let mut days = raw.to_vec();
    days.sort_unstable();
    days.dedup();
    if days.is_empty() || days.iter().any(|day| !(1..=7).contains(day)) {
        return Err(ApiError::TimePriceInvalid);
    }
    Ok(days)
}

fn parse_end_time(raw: &str) -> Result<u16, ApiError> {
    if raw.trim() == "24:00" {
        return Ok(MINUTES_PER_DAY);
    }
    parse_time(raw)
}

fn parse_time(raw: &str) -> Result<u16, ApiError> {
    let raw = raw.trim();
    let (hour, minute) = raw.split_once(':').ok_or(ApiError::TimePriceInvalid)?;
    let valid_part = |part: &str| part.len() == 2 && part.bytes().all(|b| b.is_ascii_digit());
    if !valid_part(hour) || !valid_part(minute) {
        return Err(ApiError::TimePriceInvalid);
    }
    let hour: u16 = hour.parse().map_err(|_| ApiError::TimePriceInvalid)?;
    let minute: u16 = minute.parse().map_err(|_| ApiError::TimePriceInvalid)?;
    if hour > 23 || minute > 59 {
        return Err(ApiError::TimePriceInvalid);
    }
    Ok(hour * 60 + minute)
}

fn format_minutes(minutes: u16) -> String {
    format!("{:02}:{:02}", minutes / 60, minutes % 60)
}

fn segments(start: u16, end: u16) -> Vec<(u16, u16)> {
    if start < end {
        vec![(start, end)]
    } else {
        vec![(start, MINUTES_PER_DAY), (0, end)]
    }
}

fn windows_overlap(a: (u16, u16), b: (u16, u16)) -> bool {
    let a_segments = segments(a.0, a.1);
    let b_segments = segments(b.0, b.1);
    a_segments.iter().any(|&(a_start, a_end)| {
        b_segments
            .iter()
            .any(|&(b_start, b_end)| a_start < b_end && b_start < a_end)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> TimePriceInput {
        TimePriceInput {
            base_model_id: " DeepSeek-R1 ".into(),
            name: " 夜间闲时 ".into(),
            start_time: "23:00".into(),
            end_time: "07:00".into(),
            weekdays: vec![5, 1, 5],
            timezone: "Asia/Shanghai".into(),
            input_multiplier_bps: 5_000,
            output_multiplier_bps: 8_500,
        }
    }

    #[test]
    fn parse_time_accepts_valid() {
        assert_eq!(parse_time("00:00").unwrap(), 0);
        assert_eq!(parse_time("08:30").unwrap(), 510);
        assert_eq!(parse_time("23:59").unwrap(), 1439);
        assert_eq!(format_minutes(510), "08:30");
    }

    #[test]
    fn parse_time_rejects_invalid() {
        for raw in [
            "", "8:30", "24:00", "12:60", "12-30", "12:3", "ab:cd", "12:30:00",
        ] {
            assert_eq!(
                parse_time(raw).unwrap_err(),
                ApiError::TimePriceInvalid,
                "{raw}"
            );
        }
    }

    #[test]
    fn overlap_detection_handles_cross_midnight() {
        assert!(windows_overlap((60, 360), (300, 600)));
        assert!(!windows_overlap((60, 360), (360, 600)));
        assert!(windows_overlap((1380, 420), (30, 510)));
        assert!(windows_overlap((1380, 420), (1400, 1430)));
        assert!(!windows_overlap((1380, 420), (420, 1380)));
        assert!(windows_overlap((1320, 60), (1380, 120)));
    }

    #[test]
    fn validate_fields_normalizes_sample() {
        let fields = validate_fields(&sample()).unwrap();
        assert_eq!(fields.base_model_id, "deepseek-r1");
        assert_eq!(fields.name, "夜间闲时");
        assert_eq!(fields.start_time(), "23:00");
        assert_eq!(fields.end_time(), "07:00");
        assert_eq!(fields.weekdays, [1, 5]);
    }

    #[test]
    fn end_time_accepts_end_of_day() {
        let mut input = sample();
        input.start_time = "00:00".into();
        input.end_time = "24:00".into();
        let fields = validate_fields(&input).unwrap();
        assert_eq!(fields.end_time(), "24:00");
        assert!(windows_overlap((0, 1440), (1439, 10)));
        assert!(!windows_overlap((1080, 1440), (0, 1080)));
    }

    #[test]
    fn validate_fields_rejects_invalid() {
        let cases: Vec<fn(&mut TimePriceInput)> = vec![
            |i| i.base_model_id = "  ".into(),
            |i| i.name = "   ".into(),
            |i| i.name = "名".repeat(65),
            |i| i.end_time = "23:00".into(),
            |i| i.start_time = "25:00".into(),
            |i| i.start_time = "24:00".into(),
            |i| i.weekdays = vec![],
            |i| i.weekdays = vec![0, 1],
            |i| i.weekdays = vec![8],
            |i| i.timezone = " ".into(),
            |i| i.input_multiplier_bps = 99,
            |i| i.output_multiplier_bps = 100_001,
        ];
        for mutate in cases {
            let mut input = sample();
            mutate(&mut input);
            assert_eq!(
                validate_fields(&input).unwrap_err(),
                ApiError::TimePriceInvalid
            );
        }
    }

    #[test]
    fn validate_fields_accepts_multiplier_bounds() {
        let mut input = sample();
        input.input_multiplier_bps = 100;
        input.output_multiplier_bps = 100_000;
        assert!(validate_fields(&input).is_ok());
    }
}
