use std::{cmp::Reverse, collections::HashSet};

use uuid::Uuid;

use common::billing::{ImagePrices, ImageSize, TimePriceMode};

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct RoutingPolicy {
    pub mode: String,
    pub smart_preset: String,
    pub smart_min_multiplier_bps: Option<i32>,
    pub smart_max_multiplier_bps: Option<i32>,
    pub smart_min_cache_hit_bps: Option<i32>,
    pub smart_min_success_rate_bps: Option<i32>,
    pub smart_max_ttft_ms: Option<i32>,
    pub smart_session_cache_margin_bps: Option<i32>,
    pub smart_session_success_margin_bps: Option<i32>,
    pub dispatch_strategy: String,
    pub max_acceptable_multiplier_bps: Option<i32>,
    pub auto_fallback: bool,
    pub fallback_min_multiplier_bps: Option<i32>,
    pub max_image_price_micros: Option<i64>,
}

#[derive(Debug, Clone, sqlx::FromRow)]
pub struct Candidate {
    pub listing_id: Uuid,
    pub base_model_id: String,
    pub channel_id: Uuid,
    pub merchant_id: Uuid,
    pub merchant_user_id: Uuid,
    pub protocol: String,
    pub upstream_model: String,
    pub base_url: String,
    pub api_key_ciphertext: Vec<u8>,
    pub api_key_nonce: Vec<u8>,
    pub multiplier_bps: i32,
    pub fee_bps: i32,
    pub image_prices: Option<ImagePrices>,
    #[sqlx(skip)]
    pub image_size: Option<ImageSize>,
    pub long_context_surcharge: bool,
    pub time_price_mode: TimePriceMode,
    #[sqlx(skip)]
    pub time_bps: i64,
    pub listing_rpm: Option<i32>,
    pub channel_rpm: Option<i32>,
    pub success_bps: Option<i32>,
    pub avg_ttft_ms: Option<i32>,
    pub cache_hit_bps: Option<i32>,
    pub position: Option<i32>,
    pub weight: Option<i32>,
}

impl Candidate {
    fn price(&self) -> i64 {
        match &self.image_prices {
            Some(prices) => prices.expected(self.image_size).unwrap_or(i64::MAX),
            None => i64::from(self.multiplier_bps) * self.time_bps,
        }
    }

    fn within(&self, min: Option<i32>, max: Option<i32>) -> bool {
        self.image_prices.is_some()
            || (min.is_none_or(|min| self.multiplier_bps >= min)
                && max.is_none_or(|max| self.multiplier_bps <= max))
    }

    fn within_image_cap(&self, max: Option<i64>) -> bool {
        self.image_prices
            .as_ref()
            .zip(max)
            .is_none_or(|(prices, max)| {
                prices
                    .highest(self.image_size)
                    .is_some_and(|price| price <= max)
            })
    }
}

#[derive(Debug, Clone)]
pub struct Route {
    pub candidate: Candidate,
    pub primary: bool,
}

pub struct Selection<'a> {
    pub sticky: Option<Uuid>,
    pub merchant_locked: bool,
    pub cooling: &'a HashSet<Uuid>,
    pub seed: u64,
}

pub fn select(
    policy: &RoutingPolicy,
    mut candidates: Vec<Candidate>,
    selection: &Selection<'_>,
) -> Vec<Route> {
    candidates.retain(|c| c.within_image_cap(policy.max_image_price_micros));
    let mut rng = Rng(selection.seed);
    shuffle(&mut candidates, &mut rng);
    let (primary, fallback) = if policy.mode == "channels" {
        select_channels(policy, candidates, selection, &mut rng)
    } else {
        select_smart(policy, candidates, selection)
    };
    let routes = primary
        .into_iter()
        .map(|candidate| Route {
            candidate,
            primary: true,
        })
        .chain(fallback.into_iter().map(|candidate| Route {
            candidate,
            primary: false,
        }));
    let (cooling, mut ready): (Vec<Route>, Vec<Route>) =
        routes.partition(|route| selection.cooling.contains(&route.candidate.listing_id));
    ready.extend(cooling);
    ready
}

fn select_channels(
    policy: &RoutingPolicy,
    candidates: Vec<Candidate>,
    selection: &Selection<'_>,
    rng: &mut Rng,
) -> (Vec<Candidate>, Vec<Candidate>) {
    let affordable: Vec<Candidate> = candidates
        .into_iter()
        .filter(|c| c.within(None, policy.max_acceptable_multiplier_bps))
        .collect();
    if selection.merchant_locked {
        let mut locked = affordable;
        locked.sort_by_key(|c| (c.position.unwrap_or(i32::MAX), c.price()));
        promote(&mut locked, selection.sticky);
        return (locked, Vec::new());
    }
    let (mut bound, mut rest): (Vec<Candidate>, Vec<Candidate>) =
        affordable.into_iter().partition(|c| c.position.is_some());
    if policy.dispatch_strategy == "load_balance" {
        bound = weighted_order(bound, rng);
    } else {
        bound.sort_by_key(|c| c.position);
        promote(&mut bound, selection.sticky);
    }
    if policy.auto_fallback {
        rest.retain(|c| c.within(policy.fallback_min_multiplier_bps, None));
        rest.sort_by_key(cheapest_key);
    } else {
        rest.clear();
    }
    (bound, rest)
}

fn select_smart(
    policy: &RoutingPolicy,
    candidates: Vec<Candidate>,
    selection: &Selection<'_>,
) -> (Vec<Candidate>, Vec<Candidate>) {
    let mut priced: Vec<Candidate> = candidates
        .into_iter()
        .filter(|c| {
            c.within(
                policy.smart_min_multiplier_bps,
                policy.smart_max_multiplier_bps,
            )
        })
        .collect();
    priced.sort_by_key(|c| (missing_metrics(policy, c), preset_key(policy, c)));
    if selection.merchant_locked {
        promote(&mut priced, selection.sticky);
        return (priced, Vec::new());
    }
    let (mut matched, rest): (Vec<Candidate>, Vec<Candidate>) = priced.into_iter().partition(|c| {
        meets_quality(policy, c, false)
            || (selection.sticky == Some(c.listing_id) && meets_quality(policy, c, true))
    });
    promote(&mut matched, selection.sticky);
    let rest = if policy.auto_fallback {
        rest
    } else {
        Vec::new()
    };
    (matched, rest)
}

fn meets_quality(policy: &RoutingPolicy, c: &Candidate, in_session: bool) -> bool {
    let at_least = |value: Option<i32>, min: Option<i32>, margin: Option<i32>| {
        let margin = if in_session { margin.unwrap_or(0) } else { 0 };
        value
            .zip(min)
            .is_none_or(|(value, min)| value >= min - margin)
    };
    at_least(
        c.cache_hit_bps,
        policy.smart_min_cache_hit_bps,
        policy.smart_session_cache_margin_bps,
    ) && at_least(
        c.success_bps,
        policy.smart_min_success_rate_bps,
        policy.smart_session_success_margin_bps,
    ) && (in_session
        || c.avg_ttft_ms
            .zip(policy.smart_max_ttft_ms)
            .is_none_or(|(ttft, max)| ttft <= max))
}

fn missing_metrics(policy: &RoutingPolicy, c: &Candidate) -> bool {
    (policy.smart_min_cache_hit_bps.is_some_and(|min| min > 0) && c.cache_hit_bps.is_none())
        || (policy.smart_min_success_rate_bps.is_some_and(|min| min > 0) && c.success_bps.is_none())
        || (policy.smart_max_ttft_ms.is_some() && c.avg_ttft_ms.is_none())
}

type SortKey = (i64, i64, i64, i64);

fn preset_key(policy: &RoutingPolicy, c: &Candidate) -> SortKey {
    let price = c.price();
    let cache = -i64::from(c.cache_hit_bps.unwrap_or(0));
    let success = -i64::from(c.success_bps.unwrap_or(0));
    let ttft = i64::from(c.avg_ttft_ms.unwrap_or(i32::MAX));
    match policy.smart_preset.as_str() {
        "cheapest" => cheapest_key(c),
        "cache" => (cache, price, success, ttft),
        "fastest" => (ttft, price, success, cache),
        _ => (price, cache, success, ttft),
    }
}

fn cheapest_key(c: &Candidate) -> SortKey {
    (
        c.price(),
        -i64::from(c.success_bps.unwrap_or(0)),
        i64::from(c.avg_ttft_ms.unwrap_or(i32::MAX)),
        -i64::from(c.cache_hit_bps.unwrap_or(0)),
    )
}

fn promote(candidates: &mut Vec<Candidate>, sticky: Option<Uuid>) {
    if let Some(index) = candidates.iter().position(|c| Some(c.listing_id) == sticky) {
        let candidate = candidates.remove(index);
        candidates.insert(0, candidate);
    }
}

fn weighted_order(mut pool: Vec<Candidate>, rng: &mut Rng) -> Vec<Candidate> {
    let mut ordered = Vec::with_capacity(pool.len());
    let weight = |c: &Candidate| u64::from(c.weight.unwrap_or(1).max(1).unsigned_abs());
    while !pool.is_empty() {
        let total: u64 = pool.iter().map(weight).sum();
        let mut pick = rng.below(total);
        let index = pool
            .iter()
            .position(|c| {
                let w = weight(c);
                if pick < w {
                    true
                } else {
                    pick -= w;
                    false
                }
            })
            .unwrap_or(0);
        ordered.push(pool.swap_remove(index));
    }
    ordered
}

fn shuffle(candidates: &mut [Candidate], rng: &mut Rng) {
    candidates.sort_by_key(|c| Reverse(c.listing_id));
    for i in (1..candidates.len()).rev() {
        let j = usize::try_from(rng.below(i as u64 + 1)).unwrap_or(0);
        candidates.swap(i, j);
    }
}

struct Rng(u64);

impl Rng {
    fn below(&mut self, bound: u64) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^= z >> 31;
        z % bound.max(1)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn policy(mode: &str) -> RoutingPolicy {
        RoutingPolicy {
            mode: mode.into(),
            smart_preset: "recommended".into(),
            smart_min_multiplier_bps: None,
            smart_max_multiplier_bps: None,
            smart_min_cache_hit_bps: None,
            smart_min_success_rate_bps: None,
            smart_max_ttft_ms: None,
            smart_session_cache_margin_bps: None,
            smart_session_success_margin_bps: None,
            dispatch_strategy: "session_first".into(),
            max_acceptable_multiplier_bps: None,
            auto_fallback: false,
            fallback_min_multiplier_bps: None,
            max_image_price_micros: None,
        }
    }

    fn candidate(id: u128, multiplier: i32) -> Candidate {
        Candidate {
            listing_id: Uuid::from_u128(id),
            base_model_id: "m".into(),
            channel_id: Uuid::from_u128(id + 1000),
            merchant_id: Uuid::nil(),
            merchant_user_id: Uuid::nil(),
            protocol: "openai".into(),
            upstream_model: "m".into(),
            base_url: String::new(),
            api_key_ciphertext: Vec::new(),
            api_key_nonce: Vec::new(),
            multiplier_bps: multiplier,
            fee_bps: 1000,
            image_prices: None,
            image_size: None,
            long_context_surcharge: true,
            time_price_mode: TimePriceMode::Platform,
            time_bps: 10_000,
            listing_rpm: None,
            channel_rpm: None,
            success_bps: Some(10_000),
            avg_ttft_ms: Some(500),
            cache_hit_bps: Some(9000),
            position: None,
            weight: None,
        }
    }

    fn bound(id: u128, multiplier: i32, position: i32, weight: i32) -> Candidate {
        Candidate {
            position: Some(position),
            weight: Some(weight),
            ..candidate(id, multiplier)
        }
    }

    fn run(
        policy: &RoutingPolicy,
        candidates: Vec<Candidate>,
        sticky: Option<u128>,
        cooling: &[u128],
    ) -> Vec<(u128, bool)> {
        let cooling = cooling.iter().map(|id| Uuid::from_u128(*id)).collect();
        select(
            policy,
            candidates,
            &Selection {
                sticky: sticky.map(Uuid::from_u128),
                merchant_locked: false,
                cooling: &cooling,
                seed: 7,
            },
        )
        .into_iter()
        .map(|route| (route.candidate.listing_id.as_u128(), route.primary))
        .collect()
    }

    #[test]
    fn bound_channels_follow_position_and_price_cap() {
        let mut p = policy("channels");
        p.max_acceptable_multiplier_bps = Some(10_000);
        let list = vec![
            bound(1, 9000, 1, 1),
            bound(2, 8000, 0, 1),
            bound(3, 12_000, 2, 1),
            candidate(4, 5000),
        ];
        assert_eq!(run(&p, list.clone(), None, &[]), [(2, true), (1, true)]);
        assert_eq!(run(&p, list.clone(), Some(1), &[]), [(1, true), (2, true)]);
        assert_eq!(run(&p, list, Some(4), &[2]), [(1, true), (2, true)]);
    }

    #[test]
    fn fallback_respects_price_range() {
        let mut p = policy("channels");
        p.max_acceptable_multiplier_bps = Some(10_000);
        p.fallback_min_multiplier_bps = Some(5000);
        p.auto_fallback = true;
        let list = vec![
            bound(1, 9000, 0, 1),
            candidate(2, 4000),
            candidate(3, 7000),
            candidate(4, 6000),
            candidate(5, 11_000),
        ];
        assert_eq!(
            run(&p, list, None, &[]),
            [(1, true), (4, false), (3, false)]
        );
    }

    #[test]
    fn load_balance_follows_weights() {
        let mut p = policy("channels");
        p.dispatch_strategy = "load_balance".into();
        let mut first = 0;
        for seed in 0..4000 {
            let routes = select(
                &p,
                vec![bound(1, 1, 0, 3), bound(2, 1, 1, 1)],
                &Selection {
                    sticky: Some(Uuid::from_u128(2)),
                    merchant_locked: false,
                    cooling: &HashSet::new(),
                    seed,
                },
            );
            assert_eq!(routes.len(), 2);
            first += usize::from(routes[0].candidate.listing_id.as_u128() == 1);
        }
        assert!((2800..3200).contains(&first), "{first}");
    }

    #[test]
    fn smart_filters_and_ranks() {
        let mut p = policy("smart");
        p.smart_max_multiplier_bps = Some(10_000);
        p.smart_min_cache_hit_bps = Some(8500);
        p.smart_min_success_rate_bps = Some(9800);
        let mut low_cache = candidate(1, 5000);
        low_cache.cache_hit_bps = Some(7000);
        let mut unknown = candidate(2, 4000);
        unknown.cache_hit_bps = None;
        let list = vec![
            low_cache,
            unknown,
            candidate(3, 9000),
            candidate(4, 8000),
            candidate(5, 11_000),
        ];
        assert_eq!(
            run(&p, list.clone(), None, &[]),
            [(4, true), (3, true), (2, true)]
        );
        p.auto_fallback = true;
        assert_eq!(
            run(&p, list, None, &[]),
            [(4, true), (3, true), (2, true), (1, false)]
        );
    }

    #[test]
    fn smart_fallback_relaxes_quality_but_not_price() {
        let mut p = policy("smart");
        p.smart_max_multiplier_bps = Some(10_000);
        p.smart_min_success_rate_bps = Some(9800);
        p.smart_max_ttft_ms = Some(300);
        let mut unstable = candidate(1, 8000);
        unstable.success_bps = Some(5000);
        let list = vec![unstable, candidate(2, 9000), candidate(3, 11_000)];
        assert_eq!(run(&p, list.clone(), None, &[]), []);
        p.auto_fallback = true;
        assert_eq!(run(&p, list, None, &[]), [(1, false), (2, false)]);
    }

    #[test]
    fn smart_session_uses_margin() {
        let mut p = policy("smart");
        p.smart_min_cache_hit_bps = Some(8500);
        p.smart_session_cache_margin_bps = Some(2000);
        let mut sticky = candidate(1, 9000);
        sticky.cache_hit_bps = Some(7000);
        let list = vec![sticky, candidate(2, 5000)];
        assert_eq!(run(&p, list.clone(), None, &[]), [(2, true)]);
        assert_eq!(run(&p, list.clone(), Some(1), &[]), [(1, true), (2, true)]);
        p.smart_session_cache_margin_bps = Some(1000);
        assert_eq!(run(&p, list, Some(1), &[]), [(2, true)]);
    }

    #[test]
    fn ranking_uses_time_adjusted_price_but_caps_do_not() {
        let mut p = policy("smart");
        p.smart_preset = "cheapest".into();
        p.smart_max_multiplier_bps = Some(1000);
        let mut always_peak = candidate(1, 900);
        always_peak.time_price_mode = TimePriceMode::Peak;
        always_peak.time_bps = 20_000;
        let list = vec![always_peak, candidate(2, 1000), candidate(3, 1100)];
        assert_eq!(run(&p, list, None, &[]), [(2, true), (1, true)]);
    }

    #[test]
    fn images_compare_the_requested_size_and_ignore_multiplier_limits() {
        let image = |id, prices: [Option<i64>; 4], size| Candidate {
            image_prices: Some(ImagePrices(prices.to_vec())),
            image_size: size,
            ..candidate(id, 10_000)
        };
        let list = |size| {
            vec![
                image(1, [Some(10), Some(90), Some(80), None], size),
                image(2, [Some(20), Some(30), Some(40), None], size),
            ]
        };
        for mode in ["smart", "channels"] {
            let mut p = policy(mode);
            p.auto_fallback = true;
            p.smart_max_multiplier_bps = Some(5000);
            p.max_acceptable_multiplier_bps = Some(5000);
            p.fallback_min_multiplier_bps = Some(20_000);
            let ids = |p: &RoutingPolicy, size| -> Vec<u128> {
                run(p, list(size), None, &[])
                    .into_iter()
                    .map(|(id, _)| id)
                    .collect()
            };
            assert_eq!(ids(&p, None), [1, 2]);
            assert_eq!(ids(&p, Some(ImageSize::K4)), [2, 1]);
            p.max_image_price_micros = Some(80);
            assert_eq!(ids(&p, Some(ImageSize::K4)), [2]);
            assert_eq!(ids(&p, None), [2]);
            assert_eq!(ids(&p, Some(ImageSize::K1)), [1, 2]);
        }
    }

    #[test]
    fn presets_change_order() {
        let mut p = policy("smart");
        let mut fast = candidate(1, 9000);
        fast.avg_ttft_ms = Some(100);
        let mut cached = candidate(2, 8000);
        cached.cache_hit_bps = Some(9900);
        let list = vec![fast, cached, candidate(3, 7000)];
        for (preset, first) in [("cheapest", 3), ("cache", 2), ("fastest", 1), ("custom", 3)] {
            p.smart_preset = preset.into();
            assert_eq!(run(&p, list.clone(), None, &[])[0].0, first, "{preset}");
        }
    }

    #[test]
    fn locked_merchant_ignores_bindings_but_keeps_price_cap() {
        let mut p = policy("channels");
        p.max_acceptable_multiplier_bps = Some(10_000);
        let routes = select(
            &p,
            vec![candidate(1, 9000), candidate(2, 11_000)],
            &Selection {
                sticky: None,
                merchant_locked: true,
                cooling: &HashSet::new(),
                seed: 1,
            },
        );
        assert_eq!(routes.len(), 1);
        assert_eq!(routes[0].candidate.listing_id.as_u128(), 1);
    }
}
