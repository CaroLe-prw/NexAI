use axum::{
    Json,
    extract::{State, rejection::JsonRejection},
};
use serde::{Deserialize, Serialize};

use crate::{
    auth::middleware::CurrentUser,
    response::{ApiError, ApiResponse, internal},
    state::AppState,
};

const MAX_PRICE_MICROS: i64 = 100_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::FromRow)]
pub struct SearchPrices {
    codex_search_price_micros: Option<i64>,
    grok_search_price_micros: Option<i64>,
    gemini_search_price_micros: Option<i64>,
    deepseek_search_price_micros: Option<i64>,
    deepseek_fetch_price_micros: Option<i64>,
}

impl SearchPrices {
    fn validate(self) -> Result<Self, ApiError> {
        let valid = [
            self.codex_search_price_micros,
            self.grok_search_price_micros,
            self.gemini_search_price_micros,
            self.deepseek_search_price_micros,
            self.deepseek_fetch_price_micros,
        ]
        .into_iter()
        .flatten()
        .all(|price| (0..=MAX_PRICE_MICROS).contains(&price));
        if valid {
            Ok(self)
        } else {
            Err(ApiError::SearchPriceInvalid)
        }
    }
}

pub async fn admin_get(
    State(state): State<AppState>,
) -> Result<ApiResponse<SearchPrices>, ApiError> {
    sqlx::query_as(
        "SELECT codex_search_price_micros, grok_search_price_micros, gemini_search_price_micros,
            deepseek_search_price_micros, deepseek_fetch_price_micros
         FROM platform_settings",
    )
    .fetch_one(&state.db)
    .await
    .map(ApiResponse::ok)
    .map_err(internal("load search prices"))
}

pub async fn admin_update(
    State(state): State<AppState>,
    current: CurrentUser,
    payload: Result<Json<SearchPrices>, JsonRejection>,
) -> Result<ApiResponse<SearchPrices>, ApiError> {
    let Json(input) = payload?;
    let input = input.validate()?;
    let saved: SearchPrices = sqlx::query_as(
        "UPDATE platform_settings
         SET codex_search_price_micros = $1, grok_search_price_micros = $2,
             gemini_search_price_micros = $3, deepseek_search_price_micros = $4,
             deepseek_fetch_price_micros = $5, updated_by = $6
         RETURNING codex_search_price_micros, grok_search_price_micros, gemini_search_price_micros,
             deepseek_search_price_micros, deepseek_fetch_price_micros",
    )
    .bind(input.codex_search_price_micros)
    .bind(input.grok_search_price_micros)
    .bind(input.gemini_search_price_micros)
    .bind(input.deepseek_search_price_micros)
    .bind(input.deepseek_fetch_price_micros)
    .bind(current.user_id)
    .fetch_one(&state.db)
    .await
    .map_err(internal("update search prices"))?;
    tracing::info!(operator = %current.user_id, ?saved, "search prices updated");
    Ok(ApiResponse::ok(saved))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prices_may_be_blank_or_free_but_stay_in_range() {
        let prices = |codex| SearchPrices {
            codex_search_price_micros: codex,
            grok_search_price_micros: None,
            gemini_search_price_micros: Some(0),
            deepseek_search_price_micros: None,
            deepseek_fetch_price_micros: None,
        };
        for valid in [None, Some(0), Some(10_000), Some(MAX_PRICE_MICROS)] {
            assert!(prices(valid).validate().is_ok());
        }
        for invalid in [-1, MAX_PRICE_MICROS + 1] {
            assert_eq!(
                prices(Some(invalid)).validate().unwrap_err(),
                ApiError::SearchPriceInvalid
            );
        }
    }
}
