mod attempt;
mod deliver;

use std::{
    collections::HashMap,
    net::{IpAddr, SocketAddr},
    time::Instant,
};

use axum::{
    extract::{ConnectInfo, Path, Query, Request, State},
    http::{
        HeaderMap, HeaderValue, StatusCode,
        header::{CONTENT_LENGTH, CONTENT_TYPE, USER_AGENT},
    },
    response::Response,
};
use common::upstream::Protocol;
use serde_json::{Value, json};
use tokio::sync::oneshot;
use uuid::Uuid;

use self::attempt::{Failure, attempt};
use crate::{
    auth::{self, AuthedKey},
    catalog,
    error::{GatewayError, set_request_id},
    hold::{self, HoldRequest},
    image::{self, ImageAction, ImageRequest, Images, form::Form},
    injection, ip,
    routing::{Candidate, Route, Selection, select},
    search::{self, DirectTool, SearchKind, SearchPolicy},
    session,
    settle::{self, UsageRecord, now_ms},
    state::AppState,
    traffic,
    usage::UsageTracker,
};
use common::billing::{
    ImagePrices, ModelPricing, SearchUsage, TimePriceMode, TokenUsage, bill, bill_images,
};

const MAX_BODY_BYTES: usize = 64 * 1024 * 1024;
const MAX_ERROR_CHARS: usize = 500;
const UNROUTED_MULTIPLIER_BPS: i32 = 10_000;
const CLIENT_CLOSED_REQUEST: u16 = 499;

type QueryMap = HashMap<String, String>;

pub struct Call {
    pub request_id: String,
    pub protocol: Protocol,
    pub responses: bool,
    pub tool: Option<DirectTool>,
    pub stream: bool,
    pub body: Value,
    pub hide_usage: bool,
    pub anthropic_beta: Vec<String>,
    pub user_agent: Option<HeaderValue>,
    pub image: Option<ImageRequest>,
    pub image_action: Option<ImageAction>,
    pub form: Option<Form>,
    search: Option<SearchPolicy>,
    pub started: Instant,
    key: AuthedKey,
    pricing: ModelPricing,
    merchant: Option<String>,
    session: String,
    previous_response: Option<String>,
    client_ip: IpAddr,
    received_at_ms: i64,
}

impl Call {
    pub fn tracker(&self) -> UsageTracker {
        UsageTracker::new(self.protocol, self.responses)
            .with_images(self.image)
            .with_searches(self.search)
    }

    fn searches(&self, count: i32) -> Option<SearchUsage> {
        self.search.filter(|_| count > 0).map(|policy| SearchUsage {
            count,
            price_micros: policy.price_micros,
            fetch: policy.kind == SearchKind::Direct(DirectTool::DeepSeekFetch),
        })
    }
}

enum Api {
    Chat,
    Responses,
    Tool(DirectTool),
    Messages,
    Gemini(String),
    Images(ImageAction),
}

impl Api {
    fn protocol(&self) -> Protocol {
        match self {
            Self::Chat | Self::Responses | Self::Tool(_) | Self::Images(_) => Protocol::OpenAi,
            Self::Messages => Protocol::Anthropic,
            Self::Gemini(_) => Protocol::Gemini,
        }
    }
}

struct Target {
    model: String,
    merchant: Option<String>,
    stream: bool,
}

pub async fn openai_chat(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    handle(state, peer, request, Api::Chat).await
}

pub async fn openai_responses(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    handle(state, peer, request, Api::Responses).await
}

pub async fn codex_search(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    handle(state, peer, request, Api::Tool(DirectTool::CodexSearch)).await
}

pub async fn deepseek_search(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    handle(state, peer, request, Api::Tool(DirectTool::DeepSeekSearch)).await
}

pub async fn deepseek_fetch(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    handle(state, peer, request, Api::Tool(DirectTool::DeepSeekFetch)).await
}

pub async fn openai_image_generate(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    handle(state, peer, request, Api::Images(ImageAction::Generate)).await
}

pub async fn openai_image_edit(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    handle(state, peer, request, Api::Images(ImageAction::Edit)).await
}

pub async fn anthropic_messages(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    request: Request,
) -> Response {
    handle(state, peer, request, Api::Messages).await
}

pub async fn gemini_generate(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Path(action): Path<String>,
    request: Request,
) -> Response {
    handle(state, peer, request, Api::Gemini(action)).await
}

pub async fn models(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Query(query): Query<QueryMap>,
    headers: HeaderMap,
) -> Response {
    list_models(state, peer, query, headers, Protocol::OpenAi).await
}

pub async fn gemini_models(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    Query(query): Query<QueryMap>,
    headers: HeaderMap,
) -> Response {
    list_models(state, peer, query, headers, Protocol::Gemini).await
}

pub async fn not_found() -> Response {
    GatewayError::new(StatusCode::NOT_FOUND, "not_found", "Not found")
        .into_response(Protocol::OpenAi, &new_request_id())
}

async fn list_models(
    state: AppState,
    peer: SocketAddr,
    query: QueryMap,
    headers: HeaderMap,
    protocol: Protocol,
) -> Response {
    let request_id = new_request_id();
    let error_protocol = if headers.contains_key("anthropic-version") {
        Protocol::Anthropic
    } else {
        protocol
    };
    let result = async {
        let client_ip = ip::client_ip(peer, &headers, &state.config.trusted_proxies);
        let query_key = query_key(protocol, &query);
        let key = auth::authenticate(&state.db, &headers, query_key, client_ip).await?;
        let codex_version = (protocol == Protocol::OpenAi)
            .then(|| query.get("client_version").map(String::as_str))
            .flatten();
        catalog::list_models(&state.db, &key, protocol, codex_version, &headers).await
    }
    .await;
    match result {
        Ok(mut response) => {
            set_request_id(&mut response, &request_id);
            response
        }
        Err(error) => error.into_response(error_protocol, &request_id),
    }
}

async fn handle(state: AppState, peer: SocketAddr, request: Request, api: Api) -> Response {
    let protocol = api.protocol();
    let request_id = new_request_id();
    let (call, candidates) = match prepare(&state, peer, request, api, &request_id).await {
        Ok(prepared) => prepared,
        Err(error) => return error.into_response(protocol, &request_id),
    };
    let (reply, response) = oneshot::channel();
    state
        .tasks
        .spawn(run(state.clone(), call, candidates, reply));
    match response.await {
        Ok(response) => response,
        Err(_) => GatewayError::internal().into_response(protocol, &request_id),
    }
}

async fn prepare(
    state: &AppState,
    peer: SocketAddr,
    request: Request,
    api: Api,
    request_id: &str,
) -> Result<(Call, Vec<Candidate>), GatewayError> {
    let protocol = api.protocol();
    let responses = matches!(api, Api::Responses);
    let tool = match api {
        Api::Tool(tool) => Some(tool),
        _ => None,
    };
    let started = Instant::now();
    let received_at_ms = now_ms();
    let (parts, body) = request.into_parts();
    let headers = parts.headers;
    let query = Query::<QueryMap>::try_from_uri(&parts.uri)
        .map(|Query(query)| query)
        .unwrap_or_default();
    let client_ip = ip::client_ip(peer, &headers, &state.config.trusted_proxies);
    let key =
        auth::authenticate(&state.db, &headers, query_key(protocol, &query), client_ip).await?;

    let too_large = headers
        .get(CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok()?.parse::<usize>().ok())
        .is_some_and(|length| length > MAX_BODY_BYTES);
    if too_large {
        return Err(body_error());
    }
    let bytes = axum::body::to_bytes(body, MAX_BODY_BYTES)
        .await
        .map_err(|_| body_error())?;
    let form = match (
        &api,
        headers.get(CONTENT_TYPE).and_then(|v| v.to_str().ok()),
    ) {
        (Api::Images(ImageAction::Edit), Some(content_type))
            if content_type
                .trim_start()
                .to_ascii_lowercase()
                .starts_with("multipart/form-data") =>
        {
            Some(Form::parse(content_type, bytes.clone()).await?)
        }
        _ => None,
    };
    let mut body: Value = match &form {
        Some(form) => form.fields()?,
        None => serde_json::from_slice(&bytes)
            .map_err(|_| GatewayError::invalid("The request body is not valid JSON"))?,
    };
    if !body.is_object() {
        return Err(GatewayError::invalid(
            "The request body must be a JSON object",
        ));
    }
    let tool_candidates = if tool.is_some_and(DirectTool::is_deepseek) {
        let found =
            catalog::load_tool_candidates(&state.db, key.id, key.allowed_models.as_deref()).await?;
        if found.is_empty() {
            return Err(GatewayError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "no_available_route",
                "No provider currently offers the DeepSeek search and fetch endpoints to this API key",
            ));
        }
        Some(found)
    } else {
        None
    };
    let target = match &api {
        Api::Gemini(action) => gemini_target(action, &query)?,
        _ if let Some(first) = tool_candidates.as_ref().and_then(|found| found.first()) => Target {
            model: first.base_model_id.clone(),
            merchant: None,
            stream: false,
        },
        _ => body_target(&body)?,
    };
    if tool.is_some() && target.stream {
        return Err(GatewayError::invalid(
            "The search endpoint does not support streaming",
        ));
    }
    if responses && body.get("background").and_then(Value::as_bool) == Some(true) {
        return Err(GatewayError::invalid("Background mode is not supported"));
    }

    let unknown_model = || {
        GatewayError::new(
            StatusCode::NOT_FOUND,
            "model_not_found",
            format!("Model {} does not exist or is not available", target.model),
        )
    };
    let pricing = catalog::load_model(&state.db, &target.model)
        .await?
        .ok_or_else(unknown_model)?;
    if !key.allows_model(&pricing.id) {
        return Err(auth::forbidden(
            "model_not_allowed",
            format!("This API key is not allowed to call model {}", pricing.id),
        ));
    }
    let image = image_request(&api, &pricing, &body)?;
    if responses {
        search::remove_image_tool(&mut body)?;
    }
    if tool == Some(DirectTool::CodexSearch) {
        search::clean_codex_request(&mut body);
    }
    let search_kind = tool
        .map(SearchKind::Direct)
        .or_else(|| search::native_kind(protocol, &pricing.id).filter(|_| image.is_none()));
    let search = match search_kind {
        Some(kind) => search::load_policy(&state.db, kind).await?,
        None => None,
    };
    key.ensure_funds()?;
    let mut candidates = match tool_candidates {
        Some(found) => found,
        None => {
            catalog::load_candidates(&state.db, key.id, &pricing.id, target.merchant.as_deref())
                .await?
        }
    };
    for candidate in &mut candidates {
        candidate.time_bps = if tool.is_some() {
            i64::from(UNROUTED_MULTIPLIER_BPS)
        } else {
            pricing.time_price(candidate.time_price_mode).average_bps()
        };
        candidate.image_size = image.and_then(|request| request.size);
    }
    let prompt = matches!(api, Api::Images(_)).then(|| json!({ "input": body.get("prompt") }));
    let session = session::fingerprint(
        protocol,
        &pricing.id,
        target.merchant.as_deref(),
        &headers,
        prompt.as_ref().unwrap_or(&body),
    );
    let hide_usage = matches!(api, Api::Chat) && target.stream && request_usage(&mut body);
    let previous_response = body
        .get("previous_response_id")
        .and_then(Value::as_str)
        .filter(|_| responses)
        .map(session::response_key);
    let call = Call {
        request_id: request_id.to_owned(),
        protocol,
        responses,
        tool,
        stream: target.stream,
        body,
        hide_usage,
        anthropic_beta: headers
            .get_all("anthropic-beta")
            .iter()
            .filter_map(|value| value.to_str().ok().map(str::to_owned))
            .collect(),
        user_agent: headers
            .get(USER_AGENT)
            .filter(|value| !value.is_empty())
            .cloned(),
        image,
        image_action: match api {
            Api::Images(action) => Some(action),
            _ => None,
        },
        form,
        search,
        started,
        key,
        pricing,
        merchant: target.merchant,
        session,
        previous_response,
        client_ip,
        received_at_ms,
    };
    Ok((call, candidates))
}

fn image_request(
    api: &Api,
    pricing: &ModelPricing,
    body: &Value,
) -> Result<Option<ImageRequest>, GatewayError> {
    let model = &pricing.id;
    let request = match (api, pricing.is_image) {
        (Api::Images(_), true) => image::openai_request(body)?,
        (Api::Gemini(_), true) => image::gemini_request(body)?,
        (Api::Images(_), false) => {
            return Err(GatewayError::invalid(format!(
                "Model {model} does not support image generation"
            )));
        }
        (_, true) => {
            return Err(GatewayError::invalid(format!(
                "Model {model} generates images. Use /v1/images/generations, /v1/images/edits or the Gemini generateContent endpoint"
            )));
        }
        (_, false) => return Ok(None),
    };
    Ok(Some(request))
}

async fn run(
    state: AppState,
    mut call: Call,
    candidates: Vec<Candidate>,
    reply: oneshot::Sender<Response>,
) {
    auth::touch_last_used(&state.db, call.key.id).await;
    let routes = match plan(&state, &call, candidates).await {
        Ok(routes) => routes,
        Err(error) => {
            fail(&state, &call, None, error, None, reply).await;
            return;
        }
    };
    if let Err(error) = hold_funds(&state, &call, &routes).await {
        let _ = reply.send(error.into_response(call.protocol, &call.request_id));
        return;
    }
    if forward(&state, &mut call, routes, reply).await {
        hold::release(
            &state.redis,
            &call.request_id,
            call.key.user_id,
            call.key.id,
        )
        .await;
    }
}

async fn hold_funds(state: &AppState, call: &Call, routes: &[Route]) -> Result<(), GatewayError> {
    let config = &state.config;
    let estimate = |multiplier: i32,
                    long_context_surcharge: bool,
                    time_price_mode,
                    image_prices: Option<&ImagePrices>| {
        if let Some(image) = &call.image {
            return image_hold_micros(image, image_prices);
        }
        if call.tool.is_some() {
            return call
                .searches(1)
                .and_then(|searches| searches.cost_micros(multiplier))
                .unwrap_or(0);
        }
        hold::estimate_micros(
            &call.pricing,
            multiplier,
            long_context_surcharge,
            time_price_mode,
            call.protocol,
            &call.body,
            config.default_output_tokens,
        )
    };
    let estimate_micros = routes
        .iter()
        .map(|route| {
            estimate(
                route.candidate.multiplier_bps,
                route.candidate.long_context_surcharge,
                route.candidate.time_price_mode,
                route.candidate.image_prices.as_ref(),
            )
        })
        .max()
        .unwrap_or_else(|| estimate(UNROUTED_MULTIPLIER_BPS, true, TimePriceMode::Platform, None));
    let request = HoldRequest {
        request_id: &call.request_id,
        user_id: call.key.user_id,
        key_id: call.key.id,
        estimate_micros,
        exact: call.image.is_some() || call.tool.is_some(),
        lifetime: config.first_byte_timeout + config.request_timeout,
    };
    hold::place(&state.db, &state.redis, &request).await
}

fn image_hold_micros(request: &ImageRequest, prices: Option<&ImagePrices>) -> i64 {
    prices
        .and_then(|prices| prices.highest(request.size))
        .and_then(|price| price.checked_mul(i64::from(request.count)))
        .unwrap_or(i64::MAX / 4)
}

async fn forward(
    state: &AppState,
    call: &mut Call,
    routes: Vec<Route>,
    reply: oneshot::Sender<Response>,
) -> bool {
    let mut attempts = 0;
    let mut rate_limited = false;
    let mut last: Option<(Failure, Candidate)> = None;
    for route in routes {
        let expired = attempts > 0 && call.started.elapsed() >= state.config.first_byte_timeout;
        if attempts >= state.config.max_attempts || expired {
            break;
        }
        if reply.is_closed() {
            let status =
                StatusCode::from_u16(CLIENT_CLOSED_REQUEST).unwrap_or(StatusCode::BAD_REQUEST);
            let error =
                GatewayError::new(status, "client_closed", "The client closed the connection");
            let candidate = last.map(|(_, candidate)| candidate);
            return fail(state, call, candidate.as_ref(), error, None, reply).await;
        }
        let candidate = route.candidate;
        if !traffic::acquire_rpm(&state.redis, &candidate, now_ms() / 60_000).await {
            rate_limited = true;
            continue;
        }
        attempts += 1;
        let attempt_started = Instant::now();
        match attempt(state, call, &candidate).await {
            Ok(outcome) => {
                if route.primary && outcome.succeeded() && call.tool.is_none() {
                    traffic::remember_session(
                        &state.redis,
                        call.key.id,
                        &call.session,
                        candidate.listing_id,
                    )
                    .await;
                }
                return deliver::deliver(state, call, &candidate, outcome, attempt_started, reply)
                    .await;
            }
            Err(failure) => {
                tracing::warn!(
                    request_id = call.request_id,
                    listing_id = %candidate.listing_id,
                    attempt = attempts,
                    detail = failure.detail,
                    "upstream attempt failed"
                );
                if !failure.unsupported && call.tool.is_none() {
                    traffic::cool_down(&state.redis, candidate.listing_id).await;
                }
                last = Some((failure, candidate));
            }
        }
    }

    match last {
        Some((failure, _)) if call.tool.is_some() => {
            let error = GatewayError::new(
                StatusCode::BAD_GATEWAY,
                "search_unavailable",
                "No provider available to this API key completed the request. The upstream may not support it",
            );
            fail(state, call, None, error, Some(failure.detail), reply).await
        }
        Some((failure, candidate)) => {
            let error = failure.to_error();
            fail(
                state,
                call,
                Some(&candidate),
                error,
                Some(failure.detail),
                reply,
            )
            .await
        }
        None => {
            debug_assert!(rate_limited);
            let error = GatewayError::new(
                StatusCode::TOO_MANY_REQUESTS,
                "rate_limited",
                "All available providers have reached their per-minute request limit. Please try again later",
            );
            fail(state, call, None, error, None, reply).await
        }
    }
}

async fn plan(
    state: &AppState,
    call: &Call,
    candidates: Vec<Candidate>,
) -> Result<Vec<Route>, GatewayError> {
    let any_protocol = !candidates.is_empty();
    let candidates: Vec<Candidate> = candidates
        .into_iter()
        .filter(|c| c.protocol == call.protocol.as_str())
        .collect();
    let model = &call.pricing.id;
    let unavailable = |message: String| {
        GatewayError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "no_available_route",
            message,
        )
    };
    if candidates.is_empty() {
        return Err(unavailable(match (&call.merchant, any_protocol) {
            (_, true) => format!(
                "No provider of model {model} supports the {} protocol. Please use the native endpoint for this model",
                call.protocol.as_str()
            ),
            (Some(merchant), false) => {
                format!("Provider {merchant} has no available channel for {model}")
            }
            (None, false) => format!("Model {model} has no available provider"),
        }));
    }
    let requested_size = call.image.and_then(|image| image.size);
    let any_size = requested_size.map(|size| (size, candidates.clone()));
    let candidates = match requested_size {
        Some(size) => {
            let supported: Vec<Candidate> = candidates
                .into_iter()
                .filter(|c| {
                    c.image_prices
                        .as_ref()
                        .is_some_and(|prices| prices.get(size).is_some())
                })
                .collect();
            if supported.is_empty() {
                return Err(GatewayError::invalid(format!(
                    "No available provider of model {model} supports {} images",
                    size.as_str().to_uppercase()
                )));
            }
            supported
        }
        None => candidates,
    };
    let (sticky, cooling) = tokio::join!(
        traffic::sticky_listing(
            &state.redis,
            call.key.id,
            call.previous_response.as_deref().unwrap_or(&call.session)
        ),
        traffic::cooling_listings(&state.redis, &candidates),
    );
    let (seed, _) = Uuid::new_v4().as_u64_pair();
    let selection = Selection {
        sticky,
        merchant_locked: call.merchant.is_some(),
        cooling: &cooling,
        seed,
    };
    let routes = select(&call.key.policy, candidates, &selection);
    if routes.is_empty() {
        if let Some((size, any_size)) = any_size
            && !select(&call.key.policy, any_size, &selection).is_empty()
        {
            return Err(GatewayError::invalid(format!(
                "The providers available to this API key do not support {} images for model {model}. Use another size, or select a provider that supports it",
                size.as_str().to_uppercase()
            )));
        }
        return Err(unavailable(format!(
            "No provider of model {model} matches the routing rules of this API key. Check its multiplier limit, image price limit, selected providers and quality requirements"
        )));
    }
    Ok(routes)
}

async fn fail(
    state: &AppState,
    call: &Call,
    candidate: Option<&Candidate>,
    error: GatewayError,
    detail: Option<String>,
    reply: oneshot::Sender<Response>,
) -> bool {
    let status = error.status;
    let message = detail.unwrap_or_else(|| error.message.clone());
    let _ = reply.send(error.into_response(call.protocol, &call.request_id));
    let outcome = Outcome {
        status,
        usage: None,
        images: None,
        searches: 0,
        error: Some(message),
        ttft_ms: None,
        latency_ms: elapsed_ms(call.started),
    };
    record(state, call, candidate, outcome).await
}

pub struct Outcome {
    pub status: StatusCode,
    pub usage: Option<TokenUsage>,
    pub images: Option<Images>,
    pub searches: i32,
    pub error: Option<String>,
    pub ttft_ms: Option<i32>,
    pub latency_ms: i32,
}

pub async fn record(
    state: &AppState,
    call: &Call,
    candidate: Option<&Candidate>,
    outcome: Outcome,
) -> bool {
    let (multiplier, fee, surcharge, time_price_mode) = candidate.map_or(
        (UNROUTED_MULTIPLIER_BPS, 0, true, TimePriceMode::Platform),
        |c| {
            (
                if call.image.is_some() {
                    UNROUTED_MULTIPLIER_BPS
                } else {
                    c.multiplier_bps
                },
                c.fee_bps,
                c.long_context_surcharge,
                c.time_price_mode,
            )
        },
    );
    let images = outcome
        .images
        .zip(candidate.and_then(|c| c.image_prices.as_ref()))
        .and_then(|(images, prices)| prices.usage(images.size, images.count));
    let searches = candidate.and_then(|_| call.searches(outcome.searches));
    let price = |usage: &TokenUsage| {
        if let Some(images) = &images {
            return bill_images(fee, images);
        }
        let bill = bill(
            &call.pricing,
            multiplier,
            fee,
            surcharge,
            time_price_mode,
            usage,
        )?;
        match &searches {
            Some(searches) => bill.with_searches(fee, searches),
            None => Some(bill),
        }
    };
    let mut usage = outcome.usage.unwrap_or_default();
    let mut error = outcome.error;
    let bill = match price(&usage) {
        Some(bill) => bill,
        None => {
            tracing::error!(request_id = call.request_id, ?usage, "bill overflow");
            usage = TokenUsage::default();
            error = Some("上游用量数值异常，本次未计费".into());
            match price(&usage) {
                Some(bill) => bill,
                None => return true,
            }
        }
    };
    let injected_tokens = outcome
        .status
        .is_success()
        .then_some(())
        .filter(|()| call.image.is_none() && searches.is_none())
        .and_then(|()| injection::estimate(call.protocol, &call.body, &usage));
    let record = UsageRecord {
        request_id: call.request_id.clone(),
        user_id: call.key.user_id,
        api_key_id: call.key.id,
        merchant_id: candidate.map(|c| c.merchant_id),
        merchant_user_id: candidate.map(|c| c.merchant_user_id),
        listing_id: candidate.map(|c| c.listing_id),
        base_model_id: candidate
            .map_or_else(|| call.pricing.id.clone(), |c| c.base_model_id.clone()),
        protocol: call.protocol.as_str().to_owned(),
        stream: call.stream,
        usage,
        images,
        searches,
        bill,
        status_code: i32::from(outcome.status.as_u16()),
        error_message: error.map(|text| {
            text.chars()
                .filter(|c| *c != '\0')
                .take(MAX_ERROR_CHARS)
                .collect()
        }),
        ttft_ms: outcome.ttft_ms,
        latency_ms: Some(outcome.latency_ms),
        injected_tokens,
        client_ip: call.client_ip.to_string(),
        received_at_ms: call.received_at_ms,
        queued_at_ms: 0,
    };
    settle::finalize(state, record).await
}

pub fn elapsed_ms(started: Instant) -> i32 {
    i32::try_from(started.elapsed().as_millis()).unwrap_or(i32::MAX)
}

pub fn new_request_id() -> String {
    format!("req_{}", Uuid::new_v4().simple())
}

fn query_key(protocol: Protocol, query: &QueryMap) -> Option<&str> {
    (protocol == Protocol::Gemini)
        .then(|| query.get("key").map(String::as_str))
        .flatten()
}

fn body_error() -> GatewayError {
    GatewayError::new(
        StatusCode::PAYLOAD_TOO_LARGE,
        "request_too_large",
        format!(
            "The request body could not be read or exceeds {} MB",
            MAX_BODY_BYTES / 1024 / 1024
        ),
    )
}

fn body_target(body: &Value) -> Result<Target, GatewayError> {
    let model = body
        .get("model")
        .and_then(Value::as_str)
        .ok_or_else(|| GatewayError::invalid("Missing required parameter: model"))?;
    let stream = match body.get("stream") {
        None | Some(Value::Null) => false,
        Some(value) => value
            .as_bool()
            .ok_or_else(|| GatewayError::invalid("The stream parameter must be a boolean"))?,
    };
    target(model, stream)
}

fn gemini_target(action: &str, query: &QueryMap) -> Result<Target, GatewayError> {
    let unsupported = || GatewayError::new(StatusCode::NOT_FOUND, "not_found", "Not found");
    let (model, method) = action.rsplit_once(':').ok_or_else(unsupported)?;
    match method {
        "generateContent" => target(model, false),
        "streamGenerateContent" if query.get("alt").is_some_and(|alt| alt == "sse") => {
            target(model, true)
        }
        "streamGenerateContent" => Err(GatewayError::invalid(
            "Streaming only supports SSE. Add ?alt=sse to the URL",
        )),
        _ => Err(unsupported()),
    }
}

fn target(raw: &str, stream: bool) -> Result<Target, GatewayError> {
    let raw = raw.trim();
    let (merchant, model) = match raw.split_once('/') {
        Some((merchant, model)) => (Some(merchant), model),
        None => (None, raw),
    };
    if model.is_empty() || model.contains('/') || merchant.is_some_and(str::is_empty) {
        return Err(GatewayError::invalid(
            "Invalid model parameter. Use model-id or provider-prefix/model-id",
        ));
    }
    Ok(Target {
        model: model.to_lowercase(),
        merchant: merchant.map(str::to_owned),
        stream,
    })
}

fn request_usage(body: &mut Value) -> bool {
    let requested = body
        .pointer("/stream_options/include_usage")
        .and_then(Value::as_bool)
        == Some(true);
    if requested {
        return false;
    }
    match body.get_mut("stream_options") {
        Some(Value::Object(options)) => {
            options.insert("include_usage".into(), json!(true));
        }
        _ => body["stream_options"] = json!({ "include_usage": true }),
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn model_names_split_merchant_prefix() {
        let parsed = target(" S001/GPT-4o ", true).unwrap();
        assert_eq!(parsed.model, "gpt-4o");
        assert_eq!(parsed.merchant.as_deref(), Some("S001"));
        assert_eq!(target("gpt-4o", false).unwrap().merchant, None);
        for bad in ["", "/m", "a/", "a/b/c"] {
            assert!(target(bad, false).is_err(), "{bad}");
        }
    }

    #[test]
    fn gemini_actions() {
        let sse = QueryMap::from([("alt".to_owned(), "sse".to_owned())]);
        let none = QueryMap::new();
        assert!(
            gemini_target("m:streamGenerateContent", &sse)
                .unwrap()
                .stream
        );
        assert!(gemini_target("m:streamGenerateContent", &none).is_err());
        assert!(!gemini_target("s1/m:generateContent", &none).unwrap().stream);
        assert!(gemini_target("m:countTokens", &none).is_err());
        assert!(gemini_target("m", &none).is_err());
    }

    #[test]
    fn usage_is_injected_only_when_missing() {
        let mut body = json!({"stream_options":{"include_usage":true}});
        assert!(!request_usage(&mut body));
        let mut body = json!({"stream_options":{"x":1}});
        assert!(request_usage(&mut body));
        assert_eq!(body, json!({"stream_options":{"x":1,"include_usage":true}}));
        let mut body = json!({"model":"m"});
        assert!(request_usage(&mut body));
        assert_eq!(body["stream_options"]["include_usage"], true);
    }
}
