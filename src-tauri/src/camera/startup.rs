use super::*;
use std::collections::BTreeMap;
use tokio::sync::OwnedSemaphorePermit;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Route {
    Local,
    Relay,
    Punch,
}
/// Time to keep skipping the LAN route after a local session failed, so the next
/// reconnect prefers the signed remote relay instead of hanging on a broken LAN.
const LOCAL_RETRY_COOLDOWN: Duration = Duration::from_secs(60);
#[derive(Default)]
struct HintTable {
    routes: BTreeMap<String, Route>,
    local_retry_after: BTreeMap<String, Instant>,
}
#[derive(Clone, Default)]
pub(crate) struct Hints(Arc<Mutex<HintTable>>);
impl Hints {
    fn route(&self, did: &str) -> Option<Route> {
        self.0.lock().ok()?.routes.get(did).copied()
    }
    fn remember(&self, did: &str, route: Route) {
        if let Ok(mut table) = self.0.lock() {
            table.routes.insert(did.to_owned(), route);
            if route == Route::Local {
                table.local_retry_after.remove(did);
            }
        }
    }
    fn forget(&self, did: &str) {
        if let Ok(mut table) = self.0.lock() {
            table.routes.remove(did);
            table.local_retry_after.remove(did);
        }
    }
    fn local_failed(&self, did: &str) {
        if let Ok(mut table) = self.0.lock() {
            table.routes.remove(did);
            table
                .local_retry_after
                .insert(did.to_owned(), Instant::now() + LOCAL_RETRY_COOLDOWN);
        }
    }
    fn local_blocked(&self, did: &str) -> bool {
        let Ok(mut table) = self.0.lock() else {
            return false;
        };
        match table.local_retry_after.get(did).copied() {
            Some(until) if until > Instant::now() => true,
            Some(_) => {
                table.local_retry_after.remove(did);
                false
            }
            None => false,
        }
    }
}
#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Timings {
    pub cloud_start_ms: Option<u64>,
    pub cloud_ready_ms: Option<u64>,
    pub connect_start_ms: Option<u64>,
    pub connected_ms: Option<u64>,
    pub authenticated_ms: Option<u64>,
    pub first_packet_ms: Option<u64>,
    pub route: Option<&'static str>,
}
pub(crate) struct Startup {
    pub origin: Instant,
    pub timings: Arc<Mutex<Timings>>,
    pub permits: Vec<OwnedSemaphorePermit>,
    pub hints: Hints,
    pub did: String,
    pub background: Arc<AtomicBool>,
    pub preferred_quality: Arc<std::sync::atomic::AtomicU8>,
    pub lowest_quality: u8,
}
impl Startup {
    pub fn mark(&self, update: impl FnOnce(&mut Timings, u64)) {
        if let Ok(mut t) = self.timings.lock() {
            update(&mut t, self.origin.elapsed().as_millis() as u64);
        }
    }
    pub fn hint(&self) -> Option<Route> {
        self.hints.route(&self.did)
    }
    pub fn remember(&self, route: Route) {
        self.hints.remember(&self.did, route);
    }
    pub fn forget(&self) {
        self.hints.forget(&self.did);
    }
    pub fn local_failed(&self) {
        self.hints.local_failed(&self.did);
    }
    pub fn local_blocked(&self) -> bool {
        self.hints.local_blocked(&self.did)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_failure_cools_down_local_route_but_remember_remote_recovers() {
        let hints = Hints::default();
        hints.remember("did-a", Route::Local);
        assert_eq!(hints.route("did-a"), Some(Route::Local));
        assert!(!hints.local_blocked("did-a"));
        hints.local_failed("did-a");
        assert_eq!(hints.route("did-a"), None);
        assert!(hints.local_blocked("did-a"));
        hints.remember("did-a", Route::Relay);
        assert_eq!(hints.route("did-a"), Some(Route::Relay));
        assert!(hints.local_blocked("did-a"));
        hints.forget("did-a");
        assert_eq!(hints.route("did-a"), None);
        assert!(!hints.local_blocked("did-a"));
    }
}
