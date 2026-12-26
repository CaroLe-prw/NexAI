use std::net::{IpAddr, SocketAddr};

use axum::http::HeaderMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IpRule {
    addr: IpAddr,
    prefix: u8,
}

impl IpRule {
    pub fn contains(&self, ip: IpAddr) -> bool {
        match (self.addr, ip.to_canonical()) {
            (IpAddr::V4(rule), IpAddr::V4(ip)) => {
                let shift = 32 - u32::from(self.prefix);
                u32::from(rule).checked_shr(shift) == u32::from(ip).checked_shr(shift)
            }
            (IpAddr::V6(rule), IpAddr::V6(ip)) => {
                let shift = 128 - u32::from(self.prefix);
                u128::from(rule).checked_shr(shift) == u128::from(ip).checked_shr(shift)
            }
            _ => false,
        }
    }
}

pub fn parse_rule(raw: &str) -> Option<IpRule> {
    let (addr, prefix) = match raw.split_once('/') {
        Some((addr, prefix)) => (addr.parse::<IpAddr>().ok()?, Some(prefix.parse().ok()?)),
        None => (raw.parse::<IpAddr>().ok()?, None),
    };
    let (addr, max) = match (addr, prefix) {
        (addr, None) => {
            let addr = addr.to_canonical();
            (addr, if addr.is_ipv4() { 32 } else { 128 })
        }
        (addr @ IpAddr::V4(_), Some(_)) => (addr, 32),
        (addr @ IpAddr::V6(_), Some(_)) => (addr, 128),
    };
    let prefix = prefix.unwrap_or(max);
    (prefix <= max).then_some(IpRule { addr, prefix })
}

pub fn allowed(ip: IpAddr, whitelist: &[String], blacklist: &[String]) -> bool {
    let matches = |rules: &[String]| {
        rules
            .iter()
            .filter_map(|raw| parse_rule(raw))
            .any(|rule| rule.contains(ip))
    };
    !matches(blacklist) && (whitelist.is_empty() || matches(whitelist))
}

pub fn client_ip(peer: SocketAddr, headers: &HeaderMap, trusted: &[IpRule]) -> IpAddr {
    let peer = peer.ip().to_canonical();
    let is_trusted = |ip: IpAddr| trusted.iter().any(|rule| rule.contains(ip));
    if !is_trusted(peer) {
        return peer;
    }
    let mut current = peer;
    let forwarded: Vec<&str> = headers
        .get_all("x-forwarded-for")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .collect();
    for raw in forwarded.iter().rev() {
        let Ok(ip) = raw.trim().parse::<IpAddr>() else {
            break;
        };
        current = ip.to_canonical();
        if !is_trusted(current) {
            break;
        }
    }
    current
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(raw: &str) -> IpAddr {
        raw.parse().unwrap()
    }

    #[test]
    fn rules_match_ip_and_cidr() {
        assert!(parse_rule("10.0.0.0/8").unwrap().contains(ip("10.9.8.7")));
        assert!(!parse_rule("10.0.0.0/8").unwrap().contains(ip("11.0.0.1")));
        assert!(parse_rule("0.0.0.0/0").unwrap().contains(ip("1.2.3.4")));
        assert!(parse_rule("::/0").unwrap().contains(ip("2606::1")));
        assert!(
            parse_rule("1.2.3.4")
                .unwrap()
                .contains(ip("::ffff:1.2.3.4"))
        );
        assert!(
            parse_rule("2606:4700::/32")
                .unwrap()
                .contains(ip("2606:4700:1::1"))
        );
        assert!(parse_rule("10.0.0.0/33").is_none());
        assert!(parse_rule("nope").is_none());
    }

    #[test]
    fn blacklist_wins() {
        let white = vec!["10.0.0.0/8".to_owned()];
        let black = vec!["10.0.0.5".to_owned()];
        assert!(allowed(ip("10.0.0.4"), &white, &black));
        assert!(!allowed(ip("10.0.0.5"), &white, &black));
        assert!(!allowed(ip("8.8.8.8"), &white, &black));
        assert!(allowed(ip("8.8.8.8"), &[], &black));
    }

    #[test]
    fn forwarded_header_only_trusted_from_proxies() {
        let mut headers = HeaderMap::new();
        headers.insert(
            "x-forwarded-for",
            "6.6.6.6, 9.9.9.9, 10.0.0.2".parse().unwrap(),
        );
        let trusted = vec![parse_rule("10.0.0.0/8").unwrap()];
        let proxy: SocketAddr = "10.0.0.1:1".parse().unwrap();
        let direct: SocketAddr = "7.7.7.7:1".parse().unwrap();
        assert_eq!(client_ip(proxy, &headers, &trusted), ip("9.9.9.9"));
        assert_eq!(client_ip(direct, &headers, &trusted), ip("7.7.7.7"));
        assert_eq!(client_ip(proxy, &headers, &[]), ip("10.0.0.1"));
    }
}
