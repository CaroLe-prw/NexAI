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
        .user_agent(concat!("nexai-gateway/", env!("CARGO_PKG_VERSION")))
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
