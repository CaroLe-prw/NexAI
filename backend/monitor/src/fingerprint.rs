pub mod worker;

use std::{collections::HashSet, fs, path::Path, sync::Arc, time::Duration};

use common::PgPool;
use lmfpd::{Analysis, Challenge, Decision, Detector, LoadOptions, Output, generate_challenges};
use serde::Deserialize;
use tokio::task::JoinSet;
use uuid::Uuid;

use crate::probe::{ChannelProber, ChatSpec, ErrorKind, ProbeResult};

const BANK: &[u8] = include_bytes!("../assets/fingerprint/unified_bank.json");
const DETECTOR: &[u8] = include_bytes!("../assets/fingerprint/shared_detector.bin");
const CHALLENGE_COUNT: usize = 3;
const MAX_ATTEMPTS: u32 = 2;
const RETRY_DELAY: Duration = Duration::from_secs(2);
const MAX_OUTPUT_TOKENS: u32 = 8192;
const CAPTURE_LIMIT: usize = 32 * 1024;
const REASONING_EFFORT: &str = "low";
const CONFIDENT: f64 = 0.75;
const MIN_VERSION_DIGITS: usize = 4;
const ALIASES: [(&str, &str); 1] = [("gpt-6-1-sol", "gpt-6-astra")];

type BoxError = Box<dyn std::error::Error + Send + Sync>;

#[derive(Deserialize)]
struct Bank {
    models: Vec<BankModel>,
}

#[derive(Deserialize)]
struct BankModel {
    id: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct Report {
    rank: i32,
    top_model: String,
    top_probability: f64,
}

impl Report {
    pub fn ensure_match(&self, base_model_id: &str) -> Result<(), String> {
        if self.rank == 1 {
            return Ok(());
        }
        let name = &self.top_model;
        let percent = self.top_probability * 100.0;
        if self.top_probability >= CONFIDENT {
            Err(format!(
                "模型指纹不符：所选标准模型为 {base_model_id}，实际检测为 {name}（置信度 {percent:.0}%）"
            ))
        } else {
            Err(format!(
                "无法确认模型指纹：所选标准模型为 {base_model_id}，检测结果最接近 {name}（置信度仅 {percent:.0}%），可重新检测"
            ))
        }
    }
}

pub struct Fingerprinter {
    detector: Detector,
    known: HashSet<String>,
}

impl Fingerprinter {
    pub fn load() -> Result<Self, BoxError> {
        let bank: Bank = serde_json::from_slice(BANK)?;
        let dir = std::env::temp_dir().join(format!("nexai-fingerprint-{}", Uuid::new_v4()));
        let detector = load_detector(&dir);
        if let Err(error) = fs::remove_dir_all(&dir) {
            tracing::warn!(%error, "failed to remove fingerprint temp dir");
        }
        Ok(Self {
            detector: detector?,
            known: bank.models.iter().map(|m| canonical(&m.id)).collect(),
        })
    }

    pub fn built_at(&self) -> &str {
        self.detector.built_at()
    }

    pub fn supports(&self, base_model_id: &str) -> bool {
        self.known.contains(&canonical(base_model_id))
    }

    fn judge(&self, base_model_id: &str, outputs: &[Output]) -> Result<Report, String> {
        let analysis = self.detector.analyze(outputs, false).map_err(|error| {
            tracing::error!(%error, "fingerprint scoring failed");
            "模型指纹计算失败，请稍后重新检测".to_owned()
        })?;
        report(base_model_id, &analysis)
    }
}

fn load_detector(dir: &Path) -> Result<Detector, BoxError> {
    fs::create_dir_all(dir)?;
    fs::write(dir.join("unified_bank.json"), BANK)?;
    fs::write(dir.join("shared_detector.bin"), DETECTOR)?;
    let options = LoadOptions {
        sources: vec![dir.to_string_lossy().into_owned()],
        ..LoadOptions::default()
    };
    Detector::load(&options).map_err(|error| error.to_string().into())
}

pub async fn check(
    fingerprinter: &Arc<Fingerprinter>,
    prober: Arc<ChannelProber>,
    base_model_id: &str,
    upstream_model: &str,
    timeout: Duration,
) -> Result<Report, String> {
    let challenges = generate_challenges(CHALLENGE_COUNT).map_err(|error| {
        tracing::error!(%error, "failed to generate fingerprint challenges");
        "模型指纹出题失败，请稍后重新检测".to_owned()
    })?;
    let sampling = sample_all(
        prober,
        upstream_model,
        challenges,
        thinks_by_default(base_model_id),
        timeout,
    );
    let outputs = tokio::time::timeout(timeout, sampling)
        .await
        .map_err(|_| {
            format!(
                "模型指纹检测超过 {} 秒未完成，请稍后重新检测",
                timeout.as_secs()
            )
        })??;
    let fingerprinter = fingerprinter.clone();
    let base_model_id = base_model_id.to_owned();
    tokio::task::spawn_blocking(move || fingerprinter.judge(&base_model_id, &outputs))
        .await
        .map_err(|error| {
            tracing::error!(%error, "fingerprint scoring task failed");
            "模型指纹计算失败，请稍后重新检测".to_owned()
        })?
}

async fn sample_all(
    prober: Arc<ChannelProber>,
    upstream_model: &str,
    challenges: Vec<Challenge>,
    disable_thinking: bool,
    timeout: Duration,
) -> Result<Vec<Output>, String> {
    let mut tasks = JoinSet::new();
    for challenge in challenges {
        let prober = prober.clone();
        let model = upstream_model.to_owned();
        tasks.spawn(
            async move { sample(&prober, &model, &challenge, disable_thinking, timeout).await },
        );
    }
    let mut outputs = Vec::with_capacity(CHALLENGE_COUNT);
    while let Some(joined) = tasks.join_next().await {
        outputs.push(joined.map_err(|error| {
            tracing::error!(%error, "fingerprint sample task failed");
            "模型指纹检测异常中断，请稍后重新检测".to_owned()
        })??);
    }
    Ok(outputs)
}

async fn sample(
    prober: &ChannelProber,
    model: &str,
    challenge: &Challenge,
    disable_thinking: bool,
    timeout: Duration,
) -> Result<Output, String> {
    let mut attempt = 1;
    loop {
        let spec = ChatSpec {
            prompt: &challenge.prompt,
            max_tokens: Some(MAX_OUTPUT_TOKENS),
            timeout,
            capture_limit: CAPTURE_LIMIT,
            reasoning_effort: Some(REASONING_EFFORT),
            disable_thinking,
        };
        let result = prober.probe(model, spec).await;
        if result.ok() {
            return Ok(Output {
                text: result.output.unwrap_or_default(),
                expected_count: challenge.expected_count,
            });
        }
        if attempt >= MAX_ATTEMPTS || !is_transient(&result) {
            let detail = result.error_message.as_deref().unwrap_or("上游未正常响应");
            return Err(format!("模型指纹检测请求失败：{detail}"));
        }
        attempt += 1;
        tokio::time::sleep(RETRY_DELAY).await;
    }
}

fn thinks_by_default(base_model_id: &str) -> bool {
    canonical(base_model_id).starts_with("deepseek-")
}

fn is_transient(result: &ProbeResult) -> bool {
    match result.error_kind {
        Some(ErrorKind::RateLimited | ErrorKind::Connect | ErrorKind::Stream) => true,
        Some(ErrorKind::Http) => result.status_code.is_some_and(|status| status >= 500),
        _ => false,
    }
}

fn report(base_model_id: &str, analysis: &Analysis) -> Result<Report, String> {
    match analysis.decision {
        Decision::Scored => {}
        Decision::NotModel => {
            return Err(
                "模型指纹检测未通过：回答不像由模型直接生成，请检查渠道是否改写了回答或调用了工具"
                    .into(),
            );
        }
        Decision::Partial | Decision::Unscorable => {
            return Err(format!(
                "模型指纹检测未完成：3 次回答中只有 {} 次有效，请稍后重新检测",
                analysis.used_outputs
            ));
        }
    }
    let mut ranking: Vec<(String, f64)> = Vec::new();
    for result in &analysis.results {
        let id = canonical(&result.model);
        let probability = result.probability.unwrap_or_default();
        match ranking.iter_mut().find(|(known, _)| *known == id) {
            Some((_, total)) => *total += probability,
            None => ranking.push((id, probability)),
        }
    }
    let claimed = canonical(base_model_id);
    let position = ranking
        .iter()
        .position(|(id, _)| *id == claimed)
        .unwrap_or(ranking.len());
    Ok(Report {
        rank: i32::try_from(position + 1).unwrap_or(i32::MAX),
        top_model: analysis.prediction_name.clone(),
        top_probability: ranking.first().map_or(0.0, |(_, p)| p.min(1.0)),
    })
}

pub async fn save(
    db: &PgPool,
    listing_id: Uuid,
    upstream_model: &str,
    result: &Result<Report, String>,
) -> Result<(), sqlx::Error> {
    let report = result.as_ref().ok();
    sqlx::query(
        "INSERT INTO listing_fingerprints
            (listing_id, upstream_model, status, model_rank, top_model, top_probability, error)
         SELECT id, $2, $3, $4, $5, $6, $7 FROM listings WHERE id = $1
         FOR KEY SHARE",
    )
    .bind(listing_id)
    .bind(upstream_model)
    .bind(if report.is_some() { "scored" } else { "failed" })
    .bind(report.map(|r| r.rank))
    .bind(report.map(|r| r.top_model.as_str()))
    .bind(report.map(|r| r.top_probability))
    .bind(result.as_ref().err())
    .execute(db)
    .await?;
    Ok(())
}

async fn save_unsupported(
    db: &PgPool,
    listing_id: Uuid,
    upstream_model: &str,
) -> Result<(), sqlx::Error> {
    sqlx::query(
        "INSERT INTO listing_fingerprints (listing_id, upstream_model, status)
         SELECT id, $2, 'unsupported' FROM listings WHERE id = $1
         FOR KEY SHARE",
    )
    .bind(listing_id)
    .bind(upstream_model)
    .execute(db)
    .await?;
    Ok(())
}

fn canonical(id: &str) -> String {
    let name = id.rsplit('/').next().unwrap_or(id).to_ascii_lowercase();
    let name = name.replace('.', "-");
    let mut parts: Vec<&str> = name.split('-').collect();
    if parts.len() > 1 && parts.last() == Some(&"latest") {
        parts.pop();
    }
    if parts.len() > 3 && is_dashed_date(&parts[parts.len() - 3..]) {
        parts.truncate(parts.len() - 3);
    } else if parts.len() > 1
        && parts
            .last()
            .is_some_and(|part| part.len() >= MIN_VERSION_DIGITS && is_digits(part))
    {
        parts.pop();
    }
    let name = parts.join("-");
    ALIASES
        .iter()
        .find(|(alias, _)| *alias == name)
        .map_or(name, |(_, target)| (*target).to_owned())
}

fn is_dashed_date(parts: &[&str]) -> bool {
    matches!(parts, [year, month, day]
        if year.len() == 4 && month.len() == 2 && day.len() == 2
            && [year, month, day].iter().all(|part| is_digits(part)))
}

fn is_digits(part: &str) -> bool {
    !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit())
}

#[cfg(test)]
mod tests {
    use std::sync::LazyLock;

    use super::*;

    static FINGERPRINTER: LazyLock<Fingerprinter> =
        LazyLock::new(|| Fingerprinter::load().expect("embedded fingerprint data is valid"));

    #[derive(Deserialize)]
    struct Fixture {
        model: String,
        replies: Vec<Output>,
    }

    fn replies(model: &str) -> Vec<Output> {
        let fixtures: Vec<Fixture> =
            serde_json::from_slice(include_bytes!("../assets/fingerprint/test_replies.json"))
                .unwrap();
        fixtures
            .into_iter()
            .find(|fixture| fixture.model == model)
            .unwrap()
            .replies
    }

    #[test]
    fn canonical_ignores_versions_and_prefixes() {
        for (raw, expected) in [
            ("GPT-6.2-Astra", "gpt-6-2-astra"),
            ("openai/gpt-6-astra", "gpt-6-astra"),
            ("gpt-6-astra-2026-12-01", "gpt-6-astra"),
            ("gpt-6.1-sol", "gpt-6-astra"),
            ("deepseek-v4.1-flash-1214", "deepseek-v4-1-flash"),
            ("claude-haiku-4-5-20251001", "claude-haiku-4-5"),
            ("claude-haiku-4.5", "claude-haiku-4-5"),
            ("claude-opus-5-latest", "claude-opus-5"),
            ("qwen3.8-27b", "qwen3-8-27b"),
            ("kimi-k3", "kimi-k3"),
        ] {
            assert_eq!(canonical(raw), expected, "{raw}");
        }
        assert_ne!(canonical("gpt-6-astra"), canonical("gpt-6.2-astra"));
        assert_ne!(canonical("hy4"), canonical("hy4-preview"));
    }

    #[test]
    fn thinking_is_disabled_for_deepseek_only() {
        assert!(thinks_by_default("deepseek-v4.1-flash"));
        assert!(thinks_by_default("deepseek/deepseek-v4-pro"));
        assert!(!thinks_by_default("gpt-6-astra"));
        assert!(!thinks_by_default("claude-opus-5-6"));
    }

    #[test]
    fn supports_only_known_models() {
        for model in [
            "deepseek-v4.1-flash",
            "gpt-6-astra",
            "gpt-6-luna",
            "gpt-6-sol",
            "gpt-6.1-sol",
            "gpt-6.1-terra",
            "gpt-6.2-astra",
            "gpt-6.2-sol",
            "deepseek-v3.2",
            "deepseek-v4-flash",
            "deepseek-v4-pro",
            "claude-fable-5.2",
            "claude-haiku-4-5-20251001",
            "claude-haiku-5-5",
            "claude-opus-5-5",
            "claude-opus-5-6",
            "claude-sonnet-5-5",
            "claude-sonnet-5-6",
        ] {
            assert!(FINGERPRINTER.supports(model), "{model}");
        }
        assert!(!FINGERPRINTER.supports("my-private-model"));
    }

    #[test]
    fn genuine_replies_pass() {
        for model in ["gpt-6-astra", "gpt-6.1-sol", "gpt-6.2-astra"] {
            let report = FINGERPRINTER.judge(model, &replies(model)).unwrap();
            assert_eq!(report.rank, 1);
            assert!((0.5..=1.0).contains(&report.top_probability));
            assert_eq!(report.ensure_match(model), Ok(()));
        }
    }

    #[test]
    fn swapped_model_is_rejected_with_reason() {
        let report = FINGERPRINTER
            .judge("gpt-6.2-astra", &replies("gpt-6-astra"))
            .unwrap();
        assert!(report.rank > 1);
        let error = report.ensure_match("gpt-6.2-astra").unwrap_err();
        assert!(error.starts_with("模型指纹不符"), "{error}");
        assert!(error.contains("gpt-6-astra"), "{error}");
        assert!(
            FINGERPRINTER
                .judge("gpt-6-astra", &replies("gpt-6.2-astra"))
                .unwrap()
                .ensure_match("gpt-6-astra")
                .is_err()
        );
    }

    #[test]
    fn incomplete_or_generated_replies_are_rejected() {
        let mut short = replies("gpt-6-astra");
        short[0].text = "抱歉，我无法完成".into();
        let error = FINGERPRINTER.judge("gpt-6-astra", &short).unwrap_err();
        assert!(error.contains("只有 2 次有效"), "{error}");

        let sorted: Vec<Output> = (0..3)
            .map(|_| Output {
                text: (1..=300)
                    .map(|n| n.to_string())
                    .collect::<Vec<_>>()
                    .join(", "),
                expected_count: 300,
            })
            .collect();
        let error = FINGERPRINTER.judge("gpt-6-astra", &sorted).unwrap_err();
        assert!(error.contains("不像由模型直接生成"), "{error}");
    }

    #[test]
    fn only_temporary_failures_are_retried() {
        let http = |status| {
            let mut result = ProbeResult::failure(ErrorKind::Http, None, "x");
            result.status_code = Some(status);
            result
        };
        assert!(is_transient(&http(502)));
        assert!(!is_transient(&http(400)));
        assert!(is_transient(&ProbeResult::failure(
            ErrorKind::RateLimited,
            None,
            "x"
        )));
        assert!(!is_transient(&ProbeResult::failure(
            ErrorKind::Auth,
            None,
            "x"
        )));
    }
}
