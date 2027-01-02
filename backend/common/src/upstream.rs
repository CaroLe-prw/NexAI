use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr};

use reqwest::{RequestBuilder, Response, Url};

pub const ANTHROPIC_VERSION: &str = "2023-06-01";
pub const CHECK_USER_AGENT: &str = "Mozilla/5.0 (compatible; HealthCheck/1.0)";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protocol {
    OpenAi,
    Anthropic,
    Gemini,
}

impl Protocol {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim() {
            "openai" => Some(Self::OpenAi),
            "anthropic" => Some(Self::Anthropic),
            "gemini" => Some(Self::Gemini),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::OpenAi => "openai",
            Self::Anthropic => "anthropic",
            Self::Gemini => "gemini",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ResolveError {
    NotPublic(&'static str),
    Unreachable(String),
}

pub type PinnedAddrs = Option<(String, Vec<SocketAddr>)>;

pub fn authorize(request: RequestBuilder, protocol: Protocol, api_key: &str) -> RequestBuilder {
    match protocol {
        Protocol::OpenAi => request.bearer_auth(api_key),
        Protocol::Anthropic => request
            .header("x-api-key", api_key)
            .header("anthropic-version", ANTHROPIC_VERSION),
        Protocol::Gemini => request.header("x-goog-api-key", api_key),
    }
}

pub fn endpoint(protocol: Protocol, base_url: &str, model: &str, stream: bool) -> Option<Url> {
    let base = base_url.trim_end_matches('/');
    match protocol {
        Protocol::OpenAi => Url::parse(&format!("{base}/chat/completions")).ok(),
        Protocol::Anthropic => Url::parse(&format!("{base}/messages")).ok(),
        Protocol::Gemini => {
            let action = if stream {
                "streamGenerateContent"
            } else {
                "generateContent"
            };
            let mut url = Url::parse(&format!("{base}/models")).ok()?;
            url.path_segments_mut()
                .ok()?
                .pop_if_empty()
                .push(&format!("{model}:{action}"));
            if stream {
                url.query_pairs_mut().append_pair("alt", "sse");
            }
            Some(url)
        }
    }
}

pub fn responses_endpoint(base_url: &str) -> Option<Url> {
    Url::parse(&format!("{}/responses", base_url.trim_end_matches('/'))).ok()
}

pub fn codex_search_endpoint(base_url: &str) -> Option<Url> {
    Url::parse(&format!("{}/alpha/search", base_url.trim_end_matches('/'))).ok()
}

pub fn images_endpoint(base_url: &str, action: &str) -> Option<Url> {
    Url::parse(&format!(
        "{}/images/{action}",
        base_url.trim_end_matches('/')
    ))
    .ok()
}

pub async fn read_limited(response: &mut Response, limit: usize) -> Vec<u8> {
    let mut body = Vec::new();
    while body.len() < limit {
        match response.chunk().await {
            Ok(Some(chunk)) => body.extend_from_slice(&chunk),
            _ => break,
        }
    }
    body.truncate(limit);
    body
}

pub async fn resolve_public(url: &Url) -> Result<PinnedAddrs, ResolveError> {
    let host = url
        .host_str()
        .ok_or(ResolveError::NotPublic("接口地址缺少主机名"))?;
    if let Some(ip) = parse_ip_host(host) {
        return if is_public_ip(ip) {
            Ok(None)
        } else {
            Err(ResolveError::NotPublic("接口地址指向内网或本机"))
        };
    }
    let port = url.port_or_known_default().unwrap_or(443);
    let addrs: Vec<SocketAddr> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|error| ResolveError::Unreachable(format!("域名解析失败: {error}")))?
        .collect();
    if addrs.is_empty() {
        return Err(ResolveError::Unreachable("域名没有可用的解析记录".into()));
    }
    if addrs.iter().any(|addr| !is_public_ip(addr.ip())) {
        return Err(ResolveError::NotPublic("接口地址解析到内网或本机地址"));
    }
    Ok(Some((host.to_owned(), addrs)))
}

pub fn parse_ip_host(host: &str) -> Option<IpAddr> {
    host.trim_start_matches('[')
        .trim_end_matches(']')
        .parse()
        .ok()
}

pub fn is_public_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_public_v4(v4),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_public_v4(v4),
            None => is_public_v6(v6),
        },
    }
}

fn is_public_v4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_documentation()
        || ip.is_multicast()
        || a == 0
        || a >= 240
        || (a == 100 && (64..=127).contains(&b))
        || (a == 192 && b == 0 && c == 0))
}

fn is_public_v6(ip: Ipv6Addr) -> bool {
    let segments = ip.segments();
    !(ip.is_unspecified()
        || ip.is_loopback()
        || ip.is_multicast()
        || (segments[0] & 0xfe00) == 0xfc00
        || (segments[0] & 0xffc0) == 0xfe80
        || (segments[0] == 0x2001 && segments[1] == 0x0db8)
        || (segments[0] == 0x0064 && segments[1] == 0xff9b)
        || segments[..6].iter().all(|s| *s == 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn public_ip_checks() {
        assert!(is_public_ip("1.1.1.1".parse().unwrap()));
        assert!(is_public_ip("198.18.5.18".parse().unwrap()));
        assert!(is_public_ip("2606:4700::1111".parse().unwrap()));
        for raw in [
            "0.0.0.0",
            "127.0.0.1",
            "10.1.2.3",
            "172.20.0.1",
            "192.168.0.1",
            "169.254.1.1",
            "100.100.0.1",
            "224.0.0.1",
            "255.255.255.255",
            "::",
            "::1",
            "fc00::1",
            "fe80::1",
            "2001:db8::1",
            "64:ff9b::a00:1",
            "::ffff:10.0.0.1",
        ] {
            assert!(!is_public_ip(raw.parse().unwrap()), "{raw}");
        }
    }

    #[test]
    fn endpoints_per_protocol() {
        let url = |protocol, base, model, stream| {
            endpoint(protocol, base, model, stream)
                .map(String::from)
                .unwrap_or_default()
        };
        assert_eq!(
            url(Protocol::OpenAi, "https://a.example.com/v1/", "m", true),
            "https://a.example.com/v1/chat/completions"
        );
        assert_eq!(
            responses_endpoint("https://a.example.com/v1/").map(String::from),
            Some("https://a.example.com/v1/responses".into())
        );
        assert_eq!(
            url(Protocol::Anthropic, "https://a.example.com/v1", "m", false),
            "https://a.example.com/v1/messages"
        );
        assert_eq!(
            url(Protocol::Gemini, "https://g.example.com/v1beta", "m", false),
            "https://g.example.com/v1beta/models/m:generateContent"
        );
        assert_eq!(
            url(
                Protocol::Gemini,
                "https://g.example.com/v1beta",
                "../e?x=1",
                true
            ),
            "https://g.example.com/v1beta/models/..%2Fe%3Fx=1:streamGenerateContent?alt=sse"
        );
    }

    #[test]
    fn protocol_round_trip() {
        for p in [Protocol::OpenAi, Protocol::Anthropic, Protocol::Gemini] {
            assert_eq!(Protocol::parse(p.as_str()), Some(p));
        }
        assert_eq!(Protocol::parse("azure"), None);
    }
}
