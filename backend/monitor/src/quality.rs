mod candy;
mod pelican;

use std::{collections::HashMap, sync::Arc, time::Duration};

use common::{RedisPool, redis, upstream::Protocol};
use sqlx::FromRow;
use tokio::{sync::Semaphore, task::JoinSet, time::MissedTickBehavior};
use uuid::Uuid;

use self::{candy::CandyPuzzle, pelican::PelicanTask};
use crate::{
    probe::{ChannelProber, ChatSpec, ErrorKind, ProbeResult},
    state::MonitorState,
    subsidy::{self, SubsidyKind, TokenSpend},
};

const LOCK_KEY: &str = "monitor:quality_round:lock";
const RELEASE_LOCK_SCRIPT: &str = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end";
const CAPTURE_LIMIT: usize = 256 * 1024;
const MAX_JITTER_SECS: u32 = 30;
const MAX_MODEL_ATTEMPTS: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum QualityKind {
    Candy,
    Pelican,
}

impl QualityKind {
    const ALL: [Self; 2] = [Self::Candy, Self::Pelican];

    fn parse(raw: &str) -> Option<Self> {
        match raw {
            "candy" => Some(Self::Candy),
            "pelican" => Some(Self::Pelican),
            _ => None,
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Candy => "candy",
            Self::Pelican => "pelican",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ModelSource {
    Primary,
    Fallback,
    Any,
}

impl ModelSource {
    fn as_str(self) -> &'static str {
        match self {
            Self::Primary => "primary",
            Self::Fallback => "fallback",
            Self::Any => "any",
        }
    }
}

#[derive(Debug, Clone, FromRow)]
struct RuleRow {
    id: Uuid,
    kind: String,
    tier_id: Option<String>,
    model_ids: Vec<String>,
    fallback_any: bool,
    reasoning_effort: Option<String>,
    due: bool,
}

#[derive(Debug, Clone)]
struct Rule {
    id: Uuid,
    kind: QualityKind,
    tier_id: Option<String>,
    model_ids: Vec<String>,
    fallback_any: bool,
    reasoning_effort: Option<String>,
    due: bool,
}

#[derive(Debug, Clone, FromRow)]
struct TargetRow {
    listing_id: Uuid,
    channel_id: Uuid,
    tier_id: Option<String>,
    base_model_id: String,
    upstream_model: String,
    protocol: String,
    base_url: String,
    api_key_ciphertext: Vec<u8>,
    api_key_nonce: Vec<u8>,
}

struct Job {
    channel_id: Uuid,
    rule: Rule,
    candidates: Vec<(TargetRow, ModelSource)>,
}

enum Task {
    Candy(CandyPuzzle),
    Pelican(PelicanTask),
}

struct Record {
    verdict: &'static str,
    reasons: Vec<String>,
    scene: Option<String>,
    expected_answer: Option<i32>,
    answer: Option<i32>,
    svg: Option<String>,
    svg_elements: Option<i32>,
}

pub async fn run(state: Arc<MonitorState>) {
    let interval = state.config.quality_interval;
    tracing::info!(
        interval_secs = interval.as_secs(),
        concurrency = state.config.quality_concurrency,
        "quality probe worker started"
    );
    let mut ticker = tokio::time::interval(interval);
    ticker.set_missed_tick_behavior(MissedTickBehavior::Skip);
    loop {
        ticker.tick().await;
        let jitter = random_below(MAX_JITTER_SECS.min(interval.as_secs() as u32 / 4).max(1));
        tokio::time::sleep(Duration::from_secs(u64::from(jitter))).await;
        run_round(&state).await;
    }
}

async fn run_round(state: &Arc<MonitorState>) {
    let token = Uuid::new_v4().to_string();
    match acquire_lock(
        &state.redis,
        &token,
        state.config.quality_interval.as_secs(),
    )
    .await
    {
        Ok(true) => {}
        Ok(false) => {
            tracing::info!("another monitor instance holds the quality lock, skip");
            return;
        }
        Err(error) => {
            tracing::warn!(%error, "failed to acquire quality lock, skip");
            return;
        }
    }
    match probe_all(state).await {
        Ok(0) => {}
        Ok(count) => tracing::info!(count, "quality probe round finished"),
        Err(error) => tracing::warn!(%error, "quality probe round failed"),
    }
    if let Err(error) = sqlx::query(
        "DELETE FROM listing_quality_probes WHERE created_at < now() - make_interval(days => $1)",
    )
    .bind(state.config.quality_retention_days)
    .execute(&state.db)
    .await
    {
        tracing::warn!(%error, "failed to delete expired quality probes");
    }
    release_lock(&state.redis, &token).await;
}

async fn probe_all(state: &Arc<MonitorState>) -> Result<usize, sqlx::Error> {
    let rules: Vec<RuleRow> = sqlx::query_as(
        "SELECT id, kind, tier_id, model_ids, fallback_any, reasoning_effort,
                (last_run_at IS NULL
                 OR last_run_at <= now() - make_interval(secs => interval_secs)) AS due
         FROM quality_probe_rules WHERE enabled",
    )
    .fetch_all(&state.db)
    .await?;
    let rules: Vec<Rule> = rules
        .into_iter()
        .filter_map(|row| {
            Some(Rule {
                id: row.id,
                kind: QualityKind::parse(&row.kind)?,
                tier_id: row.tier_id,
                model_ids: row.model_ids,
                fallback_any: row.fallback_any,
                reasoning_effort: row.reasoning_effort,
                due: row.due,
            })
        })
        .collect();
    if !rules.iter().any(|r| r.due) {
        return Ok(0);
    }

    let targets: Vec<TargetRow> = sqlx::query_as(
        "SELECT l.id AS listing_id, l.channel_id, c.tier_id, l.base_model_id, l.upstream_model,
                c.protocol, c.base_url, c.api_key_ciphertext, c.api_key_nonce
         FROM listings l
         JOIN channels c ON c.id = l.channel_id
         JOIN merchants m ON m.id = l.merchant_id
         JOIN base_models b ON b.id = l.base_model_id
         WHERE l.status = 'active'
           AND c.status IN ('active', 'unhealthy')
           AND m.status = 'approved'
           AND b.is_active AND b.image_prices_micros IS NULL
         ORDER BY l.channel_id, l.base_model_id",
    )
    .fetch_all(&state.db)
    .await?;
    let mut channels: Vec<(Uuid, Vec<TargetRow>)> = Vec::new();
    for target in targets {
        match channels.last_mut() {
            Some((id, list)) if *id == target.channel_id => list.push(target),
            _ => channels.push((target.channel_id, vec![target])),
        }
    }

    let mut jobs: Vec<Job> = Vec::new();
    for (channel_id, listings) in &channels {
        let tier = listings.first().and_then(|t| t.tier_id.as_deref());
        for kind in QualityKind::ALL {
            let Some(rule) = resolve_rule(&rules, kind, tier).filter(|r| r.due) else {
                continue;
            };
            let available: Vec<&str> = listings.iter().map(|t| t.base_model_id.as_str()).collect();
            let candidates: Vec<(TargetRow, ModelSource)> = ordered_models(rule, &available)
                .into_iter()
                .filter_map(|(model, source)| {
                    listings
                        .iter()
                        .find(|t| t.base_model_id == model)
                        .map(|t| (t.clone(), source))
                })
                .take(MAX_MODEL_ATTEMPTS)
                .collect();
            if !candidates.is_empty() {
                jobs.push(Job {
                    channel_id: *channel_id,
                    rule: rule.clone(),
                    candidates,
                });
            }
        }
    }
    if jobs.is_empty() {
        return Ok(0);
    }
    let mut ran: Vec<Uuid> = jobs.iter().map(|j| j.rule.id).collect();
    ran.sort_unstable();
    ran.dedup();
    sqlx::query("UPDATE quality_probe_rules SET last_run_at = now() WHERE id = ANY($1)")
        .bind(&ran)
        .execute(&state.db)
        .await?;

    let count = jobs.len();
    let mut channels: HashMap<Uuid, Vec<Job>> = HashMap::new();
    for job in jobs {
        channels.entry(job.channel_id).or_default().push(job);
    }
    let semaphore = Arc::new(Semaphore::new(state.config.quality_concurrency));
    let mut tasks = JoinSet::new();
    for jobs in channels.into_values() {
        let state = state.clone();
        let semaphore = semaphore.clone();
        tasks.spawn(async move {
            let Ok(_permit) = semaphore.acquire_owned().await else {
                return;
            };
            for job in jobs {
                let _turn = state.channel_queue.background_turn(job.channel_id).await;
                run_job(&state, job).await;
            }
        });
    }
    while let Some(joined) = tasks.join_next().await {
        if let Err(error) = joined {
            tracing::error!(%error, "quality probe task panicked");
        }
    }
    Ok(count)
}

fn resolve_rule<'a>(rules: &'a [Rule], kind: QualityKind, tier: Option<&str>) -> Option<&'a Rule> {
    let specific = tier.and_then(|tier| {
        rules
            .iter()
            .find(|r| r.kind == kind && r.tier_id.as_deref() == Some(tier))
    });
    specific.or_else(|| rules.iter().find(|r| r.kind == kind && r.tier_id.is_none()))
}

fn ordered_models<'a>(rule: &'a Rule, available: &[&'a str]) -> Vec<(&'a str, ModelSource)> {
    let mut ordered: Vec<(&str, ModelSource)> = Vec::new();
    for (index, model) in rule.model_ids.iter().enumerate() {
        if available.contains(&model.as_str()) {
            let source = if index == 0 {
                ModelSource::Primary
            } else {
                ModelSource::Fallback
            };
            ordered.push((model.as_str(), source));
        }
    }
    if rule.fallback_any {
        let rest: Vec<&str> = available
            .iter()
            .copied()
            .filter(|m| !rule.model_ids.iter().any(|r| r == m))
            .collect();
        if !rest.is_empty() {
            let start = random_below(u32::try_from(rest.len()).unwrap_or(u32::MAX)) as usize;
            for offset in 0..rest.len() {
                ordered.push((rest[(start + offset) % rest.len()], ModelSource::Any));
            }
        }
    }
    ordered
}

fn is_model_missing(result: &ProbeResult) -> bool {
    result.error_kind == Some(ErrorKind::Http) && result.status_code == Some(404)
}

async fn run_job(state: &MonitorState, job: Job) {
    let nonce = random_nonce();
    let task = match job.rule.kind {
        QualityKind::Candy => Task::Candy(CandyPuzzle::generate()),
        QualityKind::Pelican => Task::Pelican(PelicanTask::random()),
    };
    let prompt = match &task {
        Task::Candy(puzzle) => puzzle.prompt(&nonce),
        Task::Pelican(pelican) => pelican.prompt(&nonce),
    };
    let mut attempt = None;
    for (index, (target, source)) in job.candidates.iter().enumerate() {
        let result = execute(state, &job.rule, target, &prompt).await;
        let retry = is_model_missing(&result) && index + 1 < job.candidates.len();
        if retry {
            tracing::info!(
                model = %target.base_model_id,
                "quality probe model missing upstream, trying next model"
            );
        }
        attempt = Some((target, *source, result));
        if !retry {
            break;
        }
    }
    let Some((target, source, result)) = attempt else {
        return;
    };
    let kind = match job.rule.kind {
        QualityKind::Candy => SubsidyKind::Candy,
        QualityKind::Pelican => SubsidyKind::Pelican,
    };
    subsidy::record(state, target.listing_id, kind, TokenSpend::of(&result)).await;
    let record = evaluate(&task, &nonce, &result);
    if let Err(error) = save(
        state, &job.rule, target, source, &nonce, &prompt, &result, &record,
    )
    .await
    {
        tracing::warn!(listing_id = %target.listing_id, %error, "failed to save quality probe");
    }
}

async fn execute(
    state: &MonitorState,
    rule: &Rule,
    target: &TargetRow,
    prompt: &str,
) -> ProbeResult {
    let Some(protocol) = Protocol::parse(&target.protocol) else {
        return ProbeResult::failure(ErrorKind::InvalidUrl, None, "渠道协议无效");
    };
    let api_key = match state
        .cipher
        .decrypt(&target.api_key_ciphertext, &target.api_key_nonce)
        .ok()
        .and_then(|plain| String::from_utf8(plain).ok())
    {
        Some(key) => key,
        None => return ProbeResult::failure(ErrorKind::Auth, None, "渠道密钥无法解密"),
    };
    let prober = match ChannelProber::connect(protocol, &target.base_url, api_key).await {
        Ok(prober) => prober,
        Err(failure) => return failure,
    };
    let spec = ChatSpec {
        prompt,
        max_tokens: None,
        timeout: state.config.quality_timeout,
        capture_limit: CAPTURE_LIMIT,
        reasoning_effort: rule.reasoning_effort.as_deref(),
        disable_thinking: false,
    };
    prober.probe(&target.upstream_model, spec).await
}

fn evaluate(task: &Task, nonce: &str, result: &ProbeResult) -> Record {
    let mut record = Record {
        verdict: "passed",
        reasons: Vec::new(),
        scene: None,
        expected_answer: None,
        answer: None,
        svg: None,
        svg_elements: None,
    };
    match task {
        Task::Candy(puzzle) => record.expected_answer = i32::try_from(puzzle.answer).ok(),
        Task::Pelican(pelican) => record.scene = Some(pelican.scene()),
    }
    if !result.ok() {
        record.verdict = "error";
        record.reasons = result.error_message.iter().cloned().collect();
        return record;
    }
    let output = result.output.as_deref().unwrap_or_default();
    match task {
        Task::Candy(puzzle) => {
            let grade = puzzle.grade(output, result.truncated);
            record.answer = grade.answer.and_then(|a| i32::try_from(a).ok());
            record.reasons = grade.reasons;
        }
        Task::Pelican(_) => {
            let grade = pelican::grade(output, nonce, result.truncated);
            record.svg = grade.svg;
            record.svg_elements = grade.elements;
            record.reasons = grade.reasons;
        }
    }
    if record.reasons.is_empty() {
        return record;
    }
    if result.truncated {
        record.verdict = "error";
        let reason = if output.trim().is_empty() {
            "达到上游的输出上限：思考过程用完了额度，没有写出回答"
        } else {
            "达到上游的输出上限，回答没有写完"
        };
        record.reasons = vec![reason.to_owned()];
    } else {
        record.verdict = "failed";
    }
    record
}

#[allow(clippy::too_many_arguments)]
async fn save(
    state: &MonitorState,
    rule: &Rule,
    target: &TargetRow,
    source: ModelSource,
    nonce: &str,
    prompt: &str,
    result: &ProbeResult,
    record: &Record,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO listing_quality_probes
            (listing_id, channel_id, base_model_id, upstream_model, kind, rule_id, model_source,
             reasoning_effort, verdict, reasons, error_kind, status_code, nonce, scene,
             expected_answer, answer, prompt, output, svg, svg_elements, truncated,
             ttft_ms, latency_ms, completion_tokens)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
                 $18, $19, $20, $21, $22, $23, $24)",
    )
    .bind(target.listing_id)
    .bind(target.channel_id)
    .bind(&target.base_model_id)
    .bind(&target.upstream_model)
    .bind(rule.kind.as_str())
    .bind(rule.id)
    .bind(source.as_str())
    .bind(rule.reasoning_effort.as_deref())
    .bind(record.verdict)
    .bind(&record.reasons)
    .bind(result.error_kind.map(ErrorKind::as_str))
    .bind(result.status_code)
    .bind(nonce)
    .bind(record.scene.as_deref())
    .bind(record.expected_answer)
    .bind(record.answer)
    .bind(prompt)
    .bind(result.output.as_deref())
    .bind(record.svg.as_deref())
    .bind(record.svg_elements)
    .bind(result.truncated)
    .bind(result.ttft_ms)
    .bind(result.latency_ms)
    .bind(result.completion_tokens)
    .execute(&state.db)
    .await?;
    Ok(())
}

pub(crate) fn random_below(bound: u32) -> u32 {
    if bound == 0 {
        return 0;
    }
    (Uuid::new_v4().as_u128() % u128::from(bound)) as u32
}

fn random_nonce() -> String {
    Uuid::new_v4().simple().to_string()[..8].to_ascii_uppercase()
}

pub(crate) fn regex_last_number(text: &str, marker: &str) -> Option<u32> {
    text.rmatch_indices(marker).find_map(|(index, _)| {
        let rest = text[index + marker.len()..]
            .trim_start_matches(|c: char| c.is_whitespace() || matches!(c, ':' | '：' | '*' | '`'));
        let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
        digits.parse().ok()
    })
}

async fn acquire_lock(pool: &RedisPool, token: &str, ttl_secs: u64) -> Result<bool, String> {
    let mut conn = pool.get().await.map_err(|e| e.to_string())?;
    let acquired: Option<String> = redis::cmd("SET")
        .arg(LOCK_KEY)
        .arg(token)
        .arg("NX")
        .arg("EX")
        .arg(ttl_secs.max(1))
        .query_async(&mut conn)
        .await
        .map_err(|e| e.to_string())?;
    Ok(acquired.is_some())
}

async fn release_lock(pool: &RedisPool, token: &str) {
    let result = match pool.get().await {
        Ok(mut conn) => redis::cmd("EVAL")
            .arg(RELEASE_LOCK_SCRIPT)
            .arg(1)
            .arg(LOCK_KEY)
            .arg(token)
            .query_async::<i64>(&mut conn)
            .await
            .map(|_| ())
            .map_err(|e| e.to_string()),
        Err(e) => Err(e.to_string()),
    };
    if let Err(error) = result {
        tracing::warn!(%error, "failed to release quality lock");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rule(kind: QualityKind, tier: Option<&str>, models: &[&str], any: bool) -> Rule {
        Rule {
            id: Uuid::nil(),
            kind,
            tier_id: tier.map(str::to_owned),
            model_ids: models.iter().map(|m| (*m).to_owned()).collect(),
            fallback_any: any,
            reasoning_effort: None,
            due: true,
        }
    }

    #[test]
    fn tier_rule_overrides_default() {
        let rules = vec![
            rule(QualityKind::Pelican, None, &["a"], false),
            rule(QualityKind::Pelican, Some("pro"), &["b"], false),
            rule(QualityKind::Candy, None, &["c"], false),
        ];
        let pro = resolve_rule(&rules, QualityKind::Pelican, Some("pro")).unwrap();
        assert_eq!(pro.model_ids, vec!["b".to_owned()]);
        let team = resolve_rule(&rules, QualityKind::Pelican, Some("team")).unwrap();
        assert_eq!(team.model_ids, vec!["a".to_owned()]);
        let none = resolve_rule(&rules, QualityKind::Candy, None).unwrap();
        assert_eq!(none.model_ids, vec!["c".to_owned()]);
        assert!(resolve_rule(&rules[..1], QualityKind::Candy, Some("pro")).is_none());
    }

    #[test]
    fn tier_rule_not_due_does_not_fall_back_to_default() {
        let mut tier = rule(QualityKind::Pelican, Some("pro"), &["b"], false);
        tier.due = false;
        let rules = vec![rule(QualityKind::Pelican, None, &["a"], false), tier];
        let resolved = resolve_rule(&rules, QualityKind::Pelican, Some("pro"));
        assert!(resolved.filter(|r| r.due).is_none());
    }

    #[test]
    fn ordered_primary_then_fallback_then_any() {
        let r = rule(
            QualityKind::Candy,
            None,
            &["gpt-6.3-astra", "gpt-6.2-astra"],
            false,
        );
        assert_eq!(
            ordered_models(&r, &["gpt-6.2-astra", "gpt-6.3-astra"]),
            vec![
                ("gpt-6.3-astra", ModelSource::Primary),
                ("gpt-6.2-astra", ModelSource::Fallback)
            ]
        );
        assert_eq!(
            ordered_models(&r, &["gpt-6.2-astra", "gpt-5.6-sol"]),
            vec![("gpt-6.2-astra", ModelSource::Fallback)]
        );
        assert!(ordered_models(&r, &["gpt-5.6-sol"]).is_empty());
        let any = rule(QualityKind::Candy, None, &["x", "y"], true);
        let picked = ordered_models(&any, &["y", "a", "b"]);
        assert_eq!(picked[0], ("y", ModelSource::Fallback));
        assert_eq!(picked.len(), 3);
        assert!(picked[1..].iter().all(|(_, s)| *s == ModelSource::Any));
        assert!(ordered_models(&any, &[]).is_empty());
    }

    #[test]
    fn model_missing_detection() {
        let mut not_found = ProbeResult::failure(ErrorKind::Http, None, "404");
        not_found.status_code = Some(404);
        assert!(is_model_missing(&not_found));
        let mut server = ProbeResult::failure(ErrorKind::Http, None, "500");
        server.status_code = Some(500);
        assert!(!is_model_missing(&server));
        assert!(!is_model_missing(&ProbeResult::failure(
            ErrorKind::Timeout,
            None,
            "t"
        )));
    }

    #[test]
    fn final_answer_extraction() {
        assert_eq!(regex_last_number("最终答案：21", "最终答案"), Some(21));
        assert_eq!(regex_last_number("最终答案: **29**", "最终答案"), Some(29));
        assert_eq!(
            regex_last_number("最终答案：12\n格式为 最终答案：<数字>", "最终答案"),
            Some(12)
        );
        assert_eq!(regex_last_number("答案 21", "最终答案"), None);
    }

    #[test]
    fn nonce_shape() {
        let nonce = random_nonce();
        assert_eq!(nonce.len(), 8);
        assert!(
            nonce
                .chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase())
        );
    }

    #[test]
    fn error_result_is_recorded_as_error() {
        let failure = ProbeResult::failure(ErrorKind::Timeout, None, "探测超时");
        let task = PelicanTask::random();
        let scene = task.scene();
        let record = evaluate(&Task::Pelican(task), "N", &failure);
        assert_eq!(record.verdict, "error");
        assert_eq!(record.reasons, vec!["探测超时".to_owned()]);
        assert_eq!(record.scene, Some(scene));
    }

    #[test]
    fn truncated_answers_are_inconclusive() {
        let evaluate_output = |output: &str, truncated| {
            let mut result = ProbeResult::failure(ErrorKind::Stream, None, "");
            result.error_kind = None;
            result.output = Some(output.to_owned());
            result.truncated = truncated;
            evaluate(&Task::Pelican(PelicanTask::random()), "N1", &result)
        };
        let empty = evaluate_output("", true);
        assert_eq!(empty.verdict, "error");
        assert!(empty.reasons[0].contains("思考过程"), "{:?}", empty.reasons);
        let partial = evaluate_output("<svg><g>", true);
        assert_eq!(partial.verdict, "error");
        assert!(partial.reasons[0].contains("没有写完"));
        assert_eq!(evaluate_output("我画不了", false).verdict, "failed");
    }
}
