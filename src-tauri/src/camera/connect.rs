//! Race transport acquisition only. Exactly one returned socket performs MISS auth/video start.
use super::{startup::Route, transport::Connection, *};
use std::sync::mpsc;
pub(super) fn race(
    config: &Config,
    stop: &AtomicBool,
    hint: Option<Route>,
    avoid_local: bool,
) -> Result<(Connection, Route)> {
    race_routes(config, stop, hint, true, avoid_local)
}
pub(super) fn race_remote(config: &Config, stop: &AtomicBool) -> Result<(Connection, Route)> {
    race_routes(config, stop, None, false, false)
}
/// A camera address belongs to "local" only when it falls inside one of this
/// machine's IPv4 subnets. A private address from another home (e.g. the same
/// 192.168.x.x range at a different location) still falls through the LAN
/// attempt and is validated before use; a clearly foreign subnet skips the
/// pointless 15 s UDP wait and goes straight to the remote relay.
fn same_ipv4_subnet(a: Ipv4Addr, b: Ipv4Addr, mask: Ipv4Addr) -> bool {
    let mask = u32::from(mask);
    mask != 0 && (u32::from(a) & mask) == (u32::from(b) & mask)
}
fn host_in_local_subnet(host: Ipv4Addr) -> bool {
    match if_addrs::get_if_addrs() {
        Ok(list) => {
            let mut any_v4 = false;
            for addr in list {
                if let if_addrs::IfAddr::V4(info) = addr.addr {
                    if info.ip.is_loopback() || info.ip.is_unspecified() {
                        continue;
                    }
                    let mask = u32::from(info.netmask);
                    if mask == 0 {
                        continue;
                    }
                    any_v4 = true;
                    if same_ipv4_subnet(info.ip, host, info.netmask) {
                        return true;
                    }
                }
            }
            !any_v4
        }
        Err(_) => true,
    }
}
fn local_candidate(config: &Config, allow_local: bool, avoid_local: bool) -> Option<Ipv4Addr> {
    if !allow_local || avoid_local {
        return None;
    }
    let host = config.host?;
    if host.is_loopback() || host.is_unspecified() || !host_in_local_subnet(host) {
        return None;
    }
    Some(host)
}
fn connect_remote_route(
    config: &Config,
    route: Route,
    cancel: &AtomicBool,
) -> Result<Connection> {
    let uid = config
        .uid
        .as_ref()
        .ok_or_else(|| AppError::stale())?;
    match route {
        Route::Relay => Connection::from_relay(super::relay_list::connect(
            uid,
            &config.servers,
            cancel,
        )?),
        Route::Punch => Connection::from_relay(super::relay::connect(
            uid,
            &config.servers,
            cancel,
        )?),
        Route::Local => Err(AppError::stale()),
    }
}
fn race_remote_only(
    config: &Config,
    stop: &AtomicBool,
    hint: Option<Route>,
) -> Result<(Connection, Route)> {
    race_candidates(&[Route::Relay, Route::Punch], stop, |route, cancel| {
        let delay = if route == Route::Punch && hint != Some(Route::Punch) {
            1000
        } else if route == Route::Relay && hint == Some(Route::Punch) {
            250
        } else {
            0
        };
        wait_cancel(cancel, delay)?;
        connect_remote_route(config, route, cancel)
    })
}
fn wait_cancel(cancel: &AtomicBool, millis: u64) -> Result<()> {
    let until = Instant::now() + Duration::from_millis(millis);
    while Instant::now() < until {
        if cancel.load(Ordering::Acquire) {
            return Err(AppError::stale());
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    if cancel.load(Ordering::Acquire) {
        return Err(AppError::stale());
    }
    Ok(())
}
/// LAN first with an immediate signed-remote fallback. The local handshake
/// gets a short head start; if it errors we start the relay immediately, and
/// if it merely hangs the relay starts too and whichever succeeds first wins.
const LOCAL_PREFERENCE: Duration = Duration::from_millis(1200);
fn race_local_preferred(
    host: Ipv4Addr,
    config: &Config,
    stop: &AtomicBool,
    hint: Option<Route>,
) -> Result<(Connection, Route)> {
    let local_cancel = AtomicBool::new(false);
    let remote_cancels = [AtomicBool::new(false), AtomicBool::new(false)];
    let started = Instant::now();
    std::thread::scope(|scope| {
        let (tx, rx) = mpsc::channel::<(Route, Result<Connection>)>();
        let local_tx = tx.clone();
        let local_ref = &local_cancel;
        scope.spawn(move || {
            let result = Connection::connect(host, local_ref);
            let _ = local_tx.send((Route::Local, result));
        });
        let mut local_pending = true;
        let mut remote_pending = 0usize;
        let mut remote_started = false;
        let mut last = AppError::protocol();
        loop {
            if stop.load(Ordering::Acquire) {
                local_cancel.store(true, Ordering::Release);
                for cancel in &remote_cancels {
                    cancel.store(true, Ordering::Release);
                }
                return Err(AppError::stale());
            }
            if !remote_started && (!local_pending || started.elapsed() >= LOCAL_PREFERENCE) {
                remote_started = true;
                remote_pending = 2;
                let relay_tx = tx.clone();
                let relay_cancel = &remote_cancels[0];
                scope.spawn(move || {
                    let result = connect_remote_route(config, Route::Relay, relay_cancel);
                    let _ = relay_tx.send((Route::Relay, result));
                });
                let punch_tx = tx.clone();
                let punch_cancel = &remote_cancels[1];
                let punch_delay = if hint == Some(Route::Punch) { 0 } else { 1000 };
                scope.spawn(move || {
                    let result = if wait_cancel(punch_cancel, punch_delay).is_err() {
                        Err(AppError::stale())
                    } else {
                        connect_remote_route(config, Route::Punch, punch_cancel)
                    };
                    let _ = punch_tx.send((Route::Punch, result));
                });
            }
            match rx.recv_timeout(Duration::from_millis(20)) {
                Ok((route, Ok(connection))) => {
                    local_cancel.store(true, Ordering::Release);
                    for cancel in &remote_cancels {
                        cancel.store(true, Ordering::Release);
                    }
                    return Ok((connection, route));
                }
                Ok((route, Err(error))) => {
                    if route == Route::Local {
                        local_pending = false;
                    } else {
                        remote_pending = remote_pending.saturating_sub(1);
                    }
                    last = error;
                    if !local_pending && (!remote_started || remote_pending == 0) {
                        return Err(last);
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        local_cancel.store(true, Ordering::Release);
        for cancel in &remote_cancels {
            cancel.store(true, Ordering::Release);
        }
        Err(last)
    })
}
fn race_routes(
    config: &Config,
    stop: &AtomicBool,
    hint: Option<Route>,
    allow_local: bool,
    avoid_local: bool,
) -> Result<(Connection, Route)> {
    let local_host = local_candidate(config, allow_local, avoid_local);
    let remote_available = config.uid.is_some();
    match (local_host, remote_available) {
        (Some(host), false) => Connection::connect(host, stop).map(|c| (c, Route::Local)),
        (Some(host), true) => race_local_preferred(host, config, stop, hint),
        (None, true) => race_remote_only(config, stop, hint),
        (None, false) => Err(err(
            "videoTransportUnavailable",
            "没有可用的视频连接路径。",
        )),
    }
}
/// A private address can belong to a different home on the current LAN.
/// Validate one transport at a time; a rejected local peer never suppresses the signed remote route.
pub(super) fn authenticated<T>(
    primary: impl FnOnce() -> Result<(T, Route)>,
    remote: impl FnOnce() -> Result<(T, Route)>,
    mut validate: impl FnMut(&mut T, Route) -> Result<()>,
    has_remote: bool,
    stop: &AtomicBool,
) -> Result<(T, Route)> {
    let (mut value, route) = primary()?;
    match validate(&mut value, route) {
        Ok(()) => Ok((value, route)),
        Err(error) => {
            if route != Route::Local || !has_remote || stop.load(Ordering::Acquire) {
                return Err(error);
            }
            drop(value);
            let (mut value, route) = remote()?;
            validate(&mut value, route)?;
            Ok((value, route))
        }
    }
}
fn race_candidates<T: Send>(
    routes: &[Route],
    stop: &AtomicBool,
    connect: impl Fn(Route, &AtomicBool) -> Result<T> + Sync,
) -> Result<(T, Route)> {
    if routes.is_empty() {
        return Err(err("videoTransportUnavailable", "没有可用的视频连接路径。"));
    }
    let cancels = routes
        .iter()
        .map(|_| AtomicBool::new(false))
        .collect::<Vec<_>>();
    std::thread::scope(|scope| {
        let (tx, rx) = mpsc::channel();
        for (&route, cancel) in routes.iter().zip(&cancels) {
            let tx = tx.clone();
            let connect = &connect;
            scope.spawn(move || {
                let result = connect(route, cancel);
                let _ = tx.send((route, result));
            });
        }
        drop(tx);
        let mut remaining = routes.len();
        let mut last = AppError::protocol();
        let result = loop {
            if stop.load(Ordering::Acquire) {
                break Err(AppError::stale());
            }
            match rx.recv_timeout(Duration::from_millis(20)) {
                Ok((route, Ok(value))) => break Ok((value, route)),
                Ok((_, Err(error))) => {
                    last = error;
                    remaining -= 1;
                    if remaining == 0 {
                        break Err(last);
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break Err(last),
            }
        };
        for cancel in &cancels {
            cancel.store(true, Ordering::Release);
        }
        result
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejected_foreign_local_address_falls_back_to_signed_remote_once() {
        let stop = AtomicBool::new(false);
        let mut calls = vec![];
        let result = authenticated(
            || Ok((0, Route::Local)),
            || Ok((1, Route::Relay)),
            |value, route| {
                calls.push(route);
                if *value == 0 {
                    Err(err("videoAuthRejected", "foreign local peer"))
                } else {
                    Ok(())
                }
            },
            true,
            &stop,
        )
        .unwrap();
        assert_eq!(result, (1, Route::Relay));
        assert_eq!(calls, vec![Route::Local, Route::Relay]);
    }
    #[test]
    fn remote_auth_rejection_does_not_repeat_commands() {
        let stop = AtomicBool::new(false);
        let result = authenticated(
            || Ok((1, Route::Relay)),
            || panic!("no repeat"),
            |_, _| Err(err("videoAuthRejected", "rejected")),
            true,
            &stop,
        );
        assert_eq!(result.unwrap_err().kind, "videoAuthRejected");
    }
    #[test]
    fn cancelled_local_auth_never_opens_a_remote_session() {
        let stop = AtomicBool::new(true);
        let result = authenticated(
            || Ok((1, Route::Local)),
            || panic!("cancelled"),
            |_, _| Err(AppError::stale()),
            true,
            &stop,
        );
        assert!(result.is_err());
    }
    #[test]
    fn fast_route_does_not_wait_for_slow_timeout() {
        let stop = AtomicBool::new(false);
        let started = Instant::now();
        let result = race_candidates(&[Route::Local, Route::Relay], &stop, |r, c| {
            if r == Route::Local {
                return Ok(7);
            }
            while !c.load(Ordering::Acquire) {
                std::thread::sleep(Duration::from_millis(1));
            }
            Err(AppError::stale())
        })
        .unwrap();
        assert_eq!(result, (7, Route::Local));
        assert!(started.elapsed() < Duration::from_secs(1));
    }
    #[test]
    fn failures_do_not_cancel_another_viable_route() {
        let stop = AtomicBool::new(false);
        assert_eq!(
            race_candidates(&[Route::Local, Route::Relay], &stop, |r, _| {
                if r == Route::Local {
                    Err(AppError::protocol())
                } else {
                    Ok(2)
                }
            })
            .unwrap(),
            (2, Route::Relay)
        );
    }
    #[test]
    fn stop_cancels_every_candidate() {
        let stop = AtomicBool::new(true);
        assert!(
            race_candidates::<()>(&[Route::Local, Route::Relay], &stop, |_, c| {
                while !c.load(Ordering::Acquire) {
                    std::thread::sleep(Duration::from_millis(1));
                }
                Err(AppError::stale())
            })
            .is_err()
        );
    }

    #[test]
    fn subnet_match_detects_lan_vs_foreign_private_range() {
        let mask = Ipv4Addr::new(255, 255, 255, 0);
        assert!(same_ipv4_subnet(
            Ipv4Addr::new(192, 168, 31, 23),
            Ipv4Addr::new(192, 168, 31, 45),
            mask
        ));
        assert!(!same_ipv4_subnet(
            Ipv4Addr::new(192, 168, 31, 23),
            Ipv4Addr::new(192, 168, 1, 45),
            mask
        ));
        assert!(!same_ipv4_subnet(
            Ipv4Addr::new(10, 0, 0, 2),
            Ipv4Addr::new(10, 0, 0, 3),
            Ipv4Addr::UNSPECIFIED
        ));
    }
}
