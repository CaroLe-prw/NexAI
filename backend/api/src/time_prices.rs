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
const MAX_WINDOWS: usize = 8;
const MINUTES_PER_DAY: u16 = 24 * 60;

macro_rules! select_time_prices {
    ($tail:literal) => {
        concat!(
            "SELECT id, base_model_id, name,
                ARRAY(SELECT to_char(s, 'HH24:MI') FROM unnest(start_times) WITH ORDINALITY u(s, n)
                      ORDER BY n) AS start_times,
                ARRAY(SELECT to_char(e, 'HH24:MI') FROM unnest(end_times) WITH ORDINALITY u(e, n)
                      ORDER BY n) AS end_times,
                weekdays, timezone, input_multiplier_bps, output_multiplier_bps, is_active,
                (EXTRACT(EPOCH FROM created_at) * 1000)::bigint AS created_at_ms,
                (EXTRACT(EPOCH FROM updated_at) * 1000)::bigint AS updated_at_ms
             FROM base_model_time_prices ",
            $tail
        )
    };
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TimeWindow {
    start_time: String,
    end_time: String,
}

#[derive(sqlx::FromRow)]
struct TimePriceRow {
    id: Uuid,
    base_model_id: String,
    name: String,
    start_times: Vec<String>,
    end_times: Vec<String>,
    weekdays: Vec<i16>,
    timezone: String,
    input_multiplier_bps: i32,
    output_multiplier_bps: i32,
    is_active: bool,
    created_at_ms: i64,
    updated_at_ms: i64,
}

impl From<TimePriceRow> for TimePriceView {
    fn from(row: TimePriceRow) -> Self {
        Self {
            id: row.id,
            base_model_id: row.base_model_id,
            name: row.name,
            windows: row
                .start_times
                .into_iter()
                .zip(row.end_times)
                .map(|(start_time, end_time)| TimeWindow {
                    start_time,
                    end_time,
                })
                .collect(),
            weekdays: row.weekdays,
            timezone: row.timezone,
            input_multiplier_bps: row.input_multiplier_bps,
            output_multiplier_bps: row.output_multiplier_bps,
            is_active: row.is_active,
            created_at_ms: row.created_at_ms,
            updated_at_ms: row.updated_at_ms,
        }
    }
}

#[derive(Serialize)]
pub struct TimePriceView {
    id: Uuid,
    base_model_id: String,
    name: String,
    windows: Vec<TimeWindow>,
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
    windows: Vec<TimeWindow>,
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
    windows: Vec<(u16, u16)>,
    weekdays: Vec<i16>,
    timezone: String,
    input_multiplier_bps: i32,
    output_multiplier_bps: i32,
}

impl TimePriceFields {
    fn start_times(&self) -> Vec<String> {
        self.windows.iter().map(|w| format_minutes(w.0)).collect()
    }

    fn end_times(&self) -> Vec<String> {
        self.windows.iter().map(|w| format_minutes(w.1)).collect()
    }
}

#[derive(sqlx::FromRow)]
struct ExistingRule {
    start_times: Vec<String>,
    end_times: Vec<String>,
    weekdays: Vec<i16>,
    timezone: String,
}

#[derive(sqlx::FromRow)]
struct LockedRow {
    base_model_id: String,
    is_active: bool,
}

pub async fn list(State(state): State<AppState>) -> Result<ApiResponse<TimePriceList>, ApiError> {
    let rows: Vec<TimePriceRow> = sqlx::query_as(select_time_prices!(
        "ORDER BY base_model_id, start_time, created_at"
    ))
    .fetch_all(&state.db)
    .await
    .map_err(internal("list time prices"))?;
    let items = rows.into_iter().map(TimePriceView::from).collect();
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
        &fields.windows,
        &fields.weekdays,
        &fields.timezone,
    )
    .await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO base_model_time_prices
            (base_model_id, name, start_times, end_times, start_time, end_time, timezone,
             input_multiplier_bps, output_multiplier_bps, weekdays)
         VALUES ($1, $2, $3::text[]::time[], $4::text[]::time[], ($3::text[])[1]::time,
             ($4::text[])[1]::time, $5, $6, $7, $8)
         RETURNING id",
    )
    .bind(&fields.base_model_id)
    .bind(&fields.name)
    .bind(fields.start_times())
    .bind(fields.end_times())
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
            &fields.windows,
            &fields.weekdays,
            &fields.timezone,
        )
        .await?;
    }
    sqlx::query(
        "UPDATE base_model_time_prices
         SET base_model_id = $2, name = $3, start_times = $4::text[]::time[],
             end_times = $5::text[]::time[], start_time = ($4::text[])[1]::time,
             end_time = ($5::text[])[1]::time,
             timezone = $6, input_multiplier_bps = $7, output_multiplier_bps = $8,
             weekdays = $9
         WHERE id = $1",
    )
    .bind(id)
    .bind(&fields.base_model_id)
    .bind(&fields.name)
    .bind(fields.start_times())
    .bind(fields.end_times())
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
        let windows = parse_windows(&current.windows)?;
        ensure_no_conflict(
            &mut tx,
            &row.base_model_id,
            Some(id),
            &windows,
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
    let row: Option<TimePriceRow> = sqlx::query_as(select_time_prices!("WHERE id = $1"))
        .bind(id)
        .fetch_optional(conn)
        .await
        .map_err(internal("fetch time price"))?;
    row.map(TimePriceView::from)
        .ok_or(ApiError::TimePriceNotFound)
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
    windows: &[(u16, u16)],
    weekdays: &[i16],
    timezone: &str,
) -> Result<(), ApiError> {
    let others: Vec<ExistingRule> = sqlx::query_as(
        "SELECT ARRAY(SELECT to_char(s, 'HH24:MI') FROM unnest(start_times) WITH ORDINALITY u(s, n)
                      ORDER BY n) AS start_times,
            ARRAY(SELECT to_char(e, 'HH24:MI') FROM unnest(end_times) WITH ORDINALITY u(e, n)
                      ORDER BY n) AS end_times, weekdays, timezone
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
        if !other.weekdays.iter().any(|day| weekdays.contains(day)) {
            continue;
        }
        for (start, end) in other.start_times.iter().zip(&other.end_times) {
            let other = (parse_time(start)?, parse_end_time(end)?);
            if windows.iter().any(|window| windows_overlap(*window, other)) {
                return Err(ApiError::TimePriceOverlap);
            }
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
    let windows = parse_windows(&input.windows)?;
    let weekdays = normalize_weekdays(&input.weekdays)?;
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
        windows,
        weekdays,
        timezone: timezone.to_owned(),
        input_multiplier_bps: input.input_multiplier_bps,
        output_multiplier_bps: input.output_multiplier_bps,
    })
}

fn parse_windows(raw: &[TimeWindow]) -> Result<Vec<(u16, u16)>, ApiError> {
    if raw.is_empty() || raw.len() > MAX_WINDOWS {
        return Err(ApiError::TimePriceInvalid);
    }
    let mut windows = Vec::with_capacity(raw.len());
    for window in raw {
        let parsed = (
            parse_time(&window.start_time)?,
            parse_end_time(&window.end_time)?,
        );
        if parsed.0 == parsed.1 {
            return Err(ApiError::TimePriceInvalid);
        }
        if windows.iter().any(|other| windows_overlap(parsed, *other)) {
            return Err(ApiError::TimePriceOverlap);
        }
        windows.push(parsed);
    }
    windows.sort_unstable();
    Ok(windows)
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

    fn window(start: &str, end: &str) -> TimeWindow {
        TimeWindow {
            start_time: start.into(),
            end_time: end.into(),
        }
    }

    fn sample() -> TimePriceInput {
        TimePriceInput {
            base_model_id: " DeepSeek-R1 ".into(),
            name: " 夜间闲时 ".into(),
            windows: vec![window("23:00", "07:00")],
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
        assert_eq!(fields.start_times(), ["23:00"]);
        assert_eq!(fields.end_times(), ["07:00"]);
        assert_eq!(fields.weekdays, [1, 5]);
    }

    #[test]
    fn end_time_accepts_end_of_day() {
        let mut input = sample();
        input.windows = vec![window("00:00", "24:00")];
        let fields = validate_fields(&input).unwrap();
        assert_eq!(fields.end_times(), ["24:00"]);
        assert!(windows_overlap((0, 1440), (1439, 10)));
        assert!(!windows_overlap((1080, 1440), (0, 1080)));
    }

    #[test]
    fn multiple_windows_are_sorted() {
        let mut input = sample();
        input.windows = vec![
            window("22:00", "06:00"),
            window("14:00", "18:00"),
            window("09:00", "12:00"),
            window("12:00", "14:00"),
        ];
        let fields = validate_fields(&input).unwrap();
        assert_eq!(fields.start_times(), ["09:00", "12:00", "14:00", "22:00"]);
        assert_eq!(fields.end_times(), ["12:00", "14:00", "18:00", "06:00"]);
    }

    #[test]
    fn accepts_maximum_window_count() {
        let mut input = sample();
        input.windows = (0..8)
            .map(|h| window(&format!("{h:02}:00"), &format!("{h:02}:30")))
            .collect();
        assert_eq!(validate_fields(&input).unwrap().windows.len(), MAX_WINDOWS);
    }

    #[test]
    fn rejects_overlapping_windows_in_one_rule() {
        for windows in [
            vec![window("09:00", "12:00"), window("11:59", "14:00")],
            vec![window("22:00", "06:00"), window("05:00", "08:00")],
            vec![window("00:00", "24:00"), window("09:00", "10:00")],
        ] {
            let mut input = sample();
            input.windows = windows;
            assert_eq!(
                validate_fields(&input).unwrap_err(),
                ApiError::TimePriceOverlap
            );
        }
    }

    #[test]
    fn validate_fields_rejects_invalid() {
        let cases: Vec<fn(&mut TimePriceInput)> = vec![
            |i| i.base_model_id = "  ".into(),
            |i| i.name = "   ".into(),
            |i| i.name = "名".repeat(65),
            |i| i.windows = vec![],
            |i| i.windows = vec![window("23:00", "23:00")],
            |i| i.windows = vec![window("25:00", "07:00")],
            |i| i.windows = vec![window("24:00", "07:00")],
            |i| {
                i.windows = (0..9)
                    .map(|h| window(&format!("{h:02}:00"), &format!("{h:02}:30")))
                    .collect();
            },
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
