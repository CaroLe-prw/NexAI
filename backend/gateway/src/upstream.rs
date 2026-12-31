use std::{
    collections::HashMap,
    sync::{Mutex, PoisonError},
    time::{Duration, Instant},
};

use common::upstream::{PinnedAddrs, ResolveError, resolve_public};
use reqwest::{Client, Url, redirect::Policy};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(60);
const RESOLVE_TTL: Duration = Duration::from_secs(60);
const MAX_CLIENTS: usize = 2048;
const FALLBACK_USER_AGENT: &str = "Mozilla/5.0 (compatible; ApiClient/1.0)";

struct Entry {
    client: Client,
    pinned: PinnedAddrs,
    checked_at: Instant,
}

#[derive(Default)]
pub struct ClientPool {
    entries: Mutex<HashMap<String, Entry>>,
}

impl ClientPool {
    pub async fn get(&self, url: &Url) -> Result<Client, String> {
        let origin = url.origin().ascii_serialization();
        if let Some(client) = self.fresh(&origin) {
            return Ok(client);
        }
        let mut pinned = resolve_public(url).await.map_err(|error| match error {
            ResolveError::NotPublic(detail) => detail.to_owned(),
            ResolveError::Unreachable(detail) => detail,
        })?;
        if let Some((_, addrs)) = &mut pinned {
            addrs.sort_unstable();
        }
        let mut entries = self.entries.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(entry) = entries.get_mut(&origin)
            && entry.pinned == pinned
        {
            entry.checked_at = Instant::now();
            return Ok(entry.client.clone());
        }
        let client = build(&pinned)?;
        if entries.len() >= MAX_CLIENTS {
            entries.retain(|_, entry| entry.checked_at.elapsed() < RESOLVE_TTL);
        }
        entries.insert(
            origin,
            Entry {
                client: client.clone(),
                pinned,
                checked_at: Instant::now(),
            },
        );
        Ok(client)
    }

    fn fresh(&self, origin: &str) -> Option<Client> {
        let entries = self.entries.lock().unwrap_or_else(PoisonError::into_inner);
        entries
            .get(origin)
            .filter(|entry| entry.checked_at.elapsed() < RESOLVE_TTL)
            .map(|entry| entry.client.clone())
    }
}

fn build(pinned: &PinnedAddrs) -> Result<Client, String> {
    let mut builder = Client::builder()
        .user_agent(FALLBACK_USER_AGENT)
        .connect_timeout(CONNECT_TIMEOUT)
        .pool_idle_timeout(POOL_IDLE_TIMEOUT)
        .redirect(Policy::none());
    if let Some((host, addrs)) = pinned {
        builder = builder.resolve_to_addrs(host, addrs);
    }
    builder
        .build()
        .map_err(|error| format!("创建 HTTP 客户端失败: {error}"))
}

#[cfg(test)]
mod tests {
    use reqwest::header::USER_AGENT;
    use tokio::{
        io::{AsyncReadExt, AsyncWriteExt},
        net::TcpListener,
    };

    use super::*;

    async fn received(user_agent: Option<&str>) -> Vec<String> {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}/", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut head = Vec::new();
            while !head.windows(4).any(|end| end == b"\r\n\r\n") {
                assert_ne!(socket.read_buf(&mut head).await.unwrap(), 0);
            }
            socket
                .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 0\r\nconnection: close\r\n\r\n")
                .await
                .unwrap();
            String::from_utf8(head).unwrap()
        });
        let mut request = build(&None).unwrap().post(url);
        if let Some(value) = user_agent {
            request = request.header(USER_AGENT, value);
        }
        request.send().await.unwrap();
        let head = server.await.unwrap();
        head.lines()
            .filter_map(|line| line.split_once(": "))
            .filter(|(name, _)| name.eq_ignore_ascii_case("user-agent"))
            .map(|(_, value)| value.to_owned())
            .collect()
    }

    #[tokio::test]
    async fn the_callers_user_agent_replaces_the_fallback() {
        let codex = "codex_cli_rs/0.180.0 (Ubuntu 22.4.0; x86_64)";
        assert_eq!(received(Some(codex)).await, [codex]);
        assert_eq!(received(None).await, [FALLBACK_USER_AGENT]);
    }
}
