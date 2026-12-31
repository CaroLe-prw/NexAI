use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use axum::http::HeaderMap;

const CONNECTING_IP: &str = "cf-connecting-ip";

const V4: [(Ipv4Addr, u32); 15] = [
    (Ipv4Addr::new(173, 245, 48, 0), 20),
    (Ipv4Addr::new(103, 21, 244, 0), 22),
    (Ipv4Addr::new(103, 22, 200, 0), 22),
    (Ipv4Addr::new(103, 31, 4, 0), 22),
    (Ipv4Addr::new(141, 101, 64, 0), 18),
    (Ipv4Addr::new(108, 162, 192, 0), 18),
    (Ipv4Addr::new(190, 93, 240, 0), 20),
    (Ipv4Addr::new(188, 114, 96, 0), 20),
    (Ipv4Addr::new(197, 234, 240, 0), 22),
    (Ipv4Addr::new(198, 41, 128, 0), 17),
    (Ipv4Addr::new(162, 158, 0, 0), 15),
    (Ipv4Addr::new(104, 16, 0, 0), 13),
    (Ipv4Addr::new(104, 24, 0, 0), 14),
    (Ipv4Addr::new(172, 64, 0, 0), 13),
    (Ipv4Addr::new(131, 0, 72, 0), 22),
];

const V6: [(Ipv6Addr, u32); 7] = [
    (Ipv6Addr::new(0x2400, 0xcb00, 0, 0, 0, 0, 0, 0), 32),
    (Ipv6Addr::new(0x2606, 0x4700, 0, 0, 0, 0, 0, 0), 32),
    (Ipv6Addr::new(0x2803, 0xf800, 0, 0, 0, 0, 0, 0), 32),
    (Ipv6Addr::new(0x2405, 0xb500, 0, 0, 0, 0, 0, 0), 32),
    (Ipv6Addr::new(0x2405, 0x8100, 0, 0, 0, 0, 0, 0), 32),
    (Ipv6Addr::new(0x2a06, 0x98c0, 0, 0, 0, 0, 0, 0), 29),
    (Ipv6Addr::new(0x2c0f, 0xf248, 0, 0, 0, 0, 0, 0), 32),
];

pub fn is_edge(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(ip) => V4
            .iter()
            .any(|(net, prefix)| (ip.to_bits() ^ net.to_bits()) >> (32 - prefix) == 0),
        IpAddr::V6(ip) => V6
            .iter()
            .any(|(net, prefix)| (ip.to_bits() ^ net.to_bits()) >> (128 - prefix) == 0),
    }
}

pub fn visitor(headers: &HeaderMap) -> Option<IpAddr> {
    let raw = headers.get(CONNECTING_IP)?.to_str().ok()?;
    raw.trim()
        .parse::<IpAddr>()
        .ok()
        .map(|ip| ip.to_canonical())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edge_ranges_match_their_boundaries() {
        for ip in [
            "104.16.0.0",
            "104.27.255.255",
            "162.159.255.255",
            "172.71.255.255",
            "173.245.63.255",
            "2606:4700::1",
            "2a06:98c7:ffff::1",
        ] {
            assert!(is_edge(ip.parse().unwrap()), "{ip}");
        }
        for ip in [
            "104.15.255.255",
            "104.28.0.0",
            "162.160.0.0",
            "172.72.0.0",
            "173.245.64.0",
            "1.2.3.4",
            "2606:4701::1",
            "2a06:98c8::1",
        ] {
            assert!(!is_edge(ip.parse().unwrap()), "{ip}");
        }
    }
}
