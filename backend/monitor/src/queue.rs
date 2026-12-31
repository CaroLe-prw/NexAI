use std::{
    collections::HashMap,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicUsize, Ordering},
    },
};

use tokio::sync::OwnedMutexGuard;
use uuid::Uuid;

#[derive(Default)]
pub struct ChannelQueue {
    channels: Mutex<HashMap<Uuid, Arc<Channel>>>,
}

#[derive(Default)]
struct Channel {
    turn: Arc<tokio::sync::Mutex<()>>,
    urgent: AtomicUsize,
}

pub struct Turn {
    _guard: OwnedMutexGuard<()>,
}

struct Urgent(Arc<Channel>);

impl Urgent {
    fn announce(channel: Arc<Channel>) -> Self {
        channel.urgent.fetch_add(1, Ordering::SeqCst);
        Self(channel)
    }
}

impl Drop for Urgent {
    fn drop(&mut self) {
        self.0.urgent.fetch_sub(1, Ordering::SeqCst);
    }
}

impl ChannelQueue {
    fn channel(&self, id: Uuid) -> Arc<Channel> {
        self.channels
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .entry(id)
            .or_default()
            .clone()
    }

    pub async fn urgent_turn(&self, channel_id: Uuid) -> Turn {
        let urgent = Urgent::announce(self.channel(channel_id));
        Turn {
            _guard: urgent.0.turn.clone().lock_owned().await,
        }
    }

    pub async fn background_turn(&self, channel_id: Uuid) -> Turn {
        let channel = self.channel(channel_id);
        loop {
            let guard = channel.turn.clone().lock_owned().await;
            if channel.urgent.load(Ordering::SeqCst) == 0 {
                return Turn { _guard: guard };
            }
            drop(guard);
            tokio::task::yield_now().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::*;

    async fn settle() {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    #[tokio::test]
    async fn one_turn_per_channel_and_channels_are_independent() {
        let queue = Arc::new(ChannelQueue::default());
        let (a, b) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let running = queue.background_turn(a).await;
        let waiting = tokio::spawn({
            let queue = queue.clone();
            async move { queue.urgent_turn(a).await }
        });
        settle().await;
        assert!(!waiting.is_finished());
        drop(queue.urgent_turn(b).await);
        drop(running);
        drop(waiting.await.unwrap());
        drop(queue.background_turn(a).await);
    }

    #[tokio::test]
    async fn urgent_turn_overtakes_waiting_background_work() {
        let queue = Arc::new(ChannelQueue::default());
        let id = Uuid::from_u128(1);
        let order = Arc::new(Mutex::new(Vec::new()));
        let running = queue.background_turn(id).await;
        let mut tasks = Vec::new();
        for name in ["background-1", "background-2", "urgent"] {
            let (queue, order) = (queue.clone(), order.clone());
            tasks.push(tokio::spawn(async move {
                let turn = if name == "urgent" {
                    queue.urgent_turn(id).await
                } else {
                    queue.background_turn(id).await
                };
                order.lock().unwrap().push(name);
                settle().await;
                drop(turn);
            }));
            settle().await;
        }
        drop(running);
        for task in tasks {
            task.await.unwrap();
        }
        let order = order.lock().unwrap();
        assert_eq!(order[0], "urgent");
        assert_eq!(order.len(), 3);
    }

    #[tokio::test]
    async fn cancelled_urgent_wait_does_not_block_background_work() {
        let queue = Arc::new(ChannelQueue::default());
        let id = Uuid::from_u128(1);
        let running = queue.background_turn(id).await;
        let waiting = tokio::spawn({
            let queue = queue.clone();
            async move { queue.urgent_turn(id).await }
        });
        settle().await;
        waiting.abort();
        assert!(waiting.await.is_err());
        drop(running);
        tokio::time::timeout(Duration::from_secs(1), queue.background_turn(id))
            .await
            .unwrap();
    }
}
