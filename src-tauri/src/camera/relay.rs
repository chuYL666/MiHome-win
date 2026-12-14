//! CS2 rendezvous + direct UDP punch, ported from go2rtc PR #2264 (MIT).
//! Endpoint pool and opaque auth flags are observed protocol constants, not user input.
use super::{err, relay_table::TABLE, AppError, Result};
use std::{
    net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
const SERVERS: [Ipv4Addr; 3] = [
    Ipv4Addr::new(47, 236, 156, 107),
    Ipv4Addr::new(47, 88, 30, 183),
    Ipv4Addr::new(47, 88, 30, 225),
];
pub(super) fn uid(id: &str) -> Result<[u8; 20]> {
    let parts: Vec<_> = id.split('-').collect();
    if parts.len() != 3
        || parts[0].is_empty()
        || parts[0].len() > 8
        || parts[2].is_empty()
        || parts[2].len() > 8
        || !id.is_ascii()
    {
        return Err(AppError::protocol());
    }
    let num = parts[1].parse::<u32>().map_err(|_| AppError::protocol())?;
    let mut out = [0u8; 20];
    out[..parts[0].len()].copy_from_slice(parts[0].as_bytes());
    out[8..12].copy_from_slice(&num.to_be_bytes());
    out[12..12 + parts[2].len()].copy_from_slice(parts[2].as_bytes());
    Ok(out)
}
fn packet(kind: u8, body: &[u8]) -> Vec<u8> {
    let mut out = vec![0xf1, kind];
    out.extend_from_slice(&(body.len() as u16).to_be_bytes());
    out.extend_from_slice(body);
    out
}
fn encrypt(data: &[u8]) -> Vec<u8> {
    let mut key = [0u8; 4];
    for b in b"SSD@cs2-network." {
        key[0] = key[0].wrapping_add(*b);
        key[1] = key[1].wrapping_sub(*b);
        key[2] = key[2].wrapping_add(*b / 3);
        key[3] ^= *b;
    }
    let mut prev = 0u8;
    data.iter()
        .map(|b| {
            prev = *b ^ TABLE[prev.wrapping_add(key[(prev & 3) as usize]) as usize];
            prev
        })
        .collect()
}
fn auth(uid: &[u8; 20], local: SocketAddr) -> Vec<u8> {
    let mut body = [0u8; 84];
    body[..20].copy_from_slice(uid);
    body[20..36].copy_from_slice(&[0, 0, 0, 6, 0, 20, 0, 1, 0, 136, 0, 0, 122, 0, 0, 0]);
    if let IpAddr::V4(ip) = local.ip() {
        for offset in [36, 52] {
            body[offset + 2..offset + 4].copy_from_slice(&local.port().to_le_bytes());
            body[offset + 4..offset + 8].copy_from_slice(&u32::from(ip).to_le_bytes());
        }
    }
    packet(0xf9, &encrypt(&body))
}
/// 0x21 ACK 里的结果码：0 成功，0xfd 该服务器不认这个 p2p 前缀（说明地区服务器选错），
/// 0xfe 是 `DEVICE_OFFLINE`——摄像机此刻没有在小米视频服务器上注册（对端离线/休眠）。
fn ack_error(len: usize, packet: &[u8]) -> Option<AppError> {
    if len < 8 || packet[0] != 0xf1 || packet[1] != 0x21 {
        return None;
    }
    match packet[4] {
        0 => None,
        0xfd => Some(err(
            "videoRelayRejected",
            "当前视频服务器不识别这台摄像机，请稍后重试。",
        )),
        0xfe => Some(err(
            "videoDeviceOffline",
            "摄像机在小米远程视频服务器上显示离线，暂时连不上远程画面。请确认摄像机端网络和休眠状态后重试。",
        )),
        _ => Some(err(
            "videoRelayRejected",
            "小米远程视频服务器拒绝了本次视频连接。",
        )),
    }
}
/// 0x40 打洞信息里相机地址是小端：端口在 [6..8]，IP 在 [8..12] 逆序。
fn nat_info(len: usize, packet: &[u8]) -> Option<SocketAddr> {
    if len < 12 || packet[0] != 0xf1 || packet[1] != 0x40 {
        return None;
    }
    let ip = Ipv4Addr::new(packet[11], packet[10], packet[9], packet[8]);
    let port = u16::from_le_bytes(packet[6..8].try_into().ok()?);
    (!ip.is_unspecified() && !ip.is_multicast() && !ip.is_loopback() && port > 0)
        .then(|| SocketAddr::new(ip.into(), port))
}
/// CS2 云端中继握手：向设备 `init_string` 里的中继服务器发 0x20 连接请求 + 0xF9 会话认证，
/// 从 0x40 拿摄像机候选地址（WAN 与 LAN 都会返回），再带 p2p_id 块发 0x41 打洞。
/// 共享摄像头和没有局域网端口的机型（如小白全景球机 Q1）的服务器不响应旧的 0x67 发现，
/// 只能走这条路径；服务地址必须用这台设备自己的 init_string，而不是写死的旧 IP。
pub(super) fn connect(
    id: &str,
    provisioned: &[Ipv4Addr],
    stop: &AtomicBool,
) -> Result<(UdpSocket, SocketAddr)> {
    if stop.load(Ordering::Acquire) {
        return Err(AppError::stale());
    }
    let uid = uid(id)?;
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))
        .map_err(|_| err("videoNetwork", "无法建立远程视频连接。"))?;
    socket
        .set_read_timeout(Some(Duration::from_millis(150)))
        .map_err(|_| AppError::protocol())?;
    let port = socket
        .local_addr()
        .map_err(|_| AppError::protocol())?
        .port();
    let mut body = [0u8; 36];
    body[..20].copy_from_slice(&uid);
    body[22..26].copy_from_slice(&(crate::models::epoch_secs() as u32).to_be_bytes());
    let request = packet(0x20, &body);
    let fallback = SERVERS;
    let servers: &[Ipv4Addr] = if provisioned.is_empty() {
        &fallback
    } else {
        provisioned
    };
    let mut requests = Vec::new();
    for ip in servers {
        let route =
            UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|_| AppError::protocol())?;
        let peer = SocketAddr::new((*ip).into(), 32100);
        route.connect(peer).map_err(|_| AppError::protocol())?;
        let local = SocketAddr::new(
            route.local_addr().map_err(|_| AppError::protocol())?.ip(),
            port,
        );
        requests.push((peer, auth(&uid, local)));
    }
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut last_request = Instant::now() - Duration::from_secs(3);
    let mut auth_due: Option<Instant> = None;
    let mut candidates: Vec<SocketAddr> = Vec::new();
    let mut buf = [0u8; 2048];
    while Instant::now() < deadline && !stop.load(Ordering::Acquire) {
        if last_request.elapsed() >= Duration::from_secs(2) {
            for (address, _) in &requests {
                let _ = socket.send_to(&request, *address);
            }
            last_request = Instant::now();
            auth_due = Some(Instant::now() + Duration::from_millis(130));
        }
        if auth_due.is_some_and(|due| Instant::now() >= due) {
            for (address, auth) in &requests {
                let _ = socket.send_to(auth, *address);
            }
            auth_due = None;
        }
        let Ok((len, from)) = socket.recv_from(&mut buf) else {
            continue;
        };
        if !requests.iter().any(|(s, _)| s.ip() == from.ip()) {
            continue;
        }
        if let Some(error) = ack_error(len, &buf[..len]) {
            return Err(error);
        }
        if let Some(candidate) = nat_info(len, &buf[..len]) {
            if !candidates.contains(&candidate) {
                candidates.push(candidate);
            }
            // 中继服务器会同时给出摄像机的 WAN 与 LAN 地址；收到两个就够，不必等 20 秒。
            if candidates.len() >= 2 {
                break;
            }
        }
    }
    if candidates.is_empty() {
        return Err(err(
            "videoRelayTimeout",
            "远程视频服务器未返回摄像机连接信息。",
        ));
    }
    // 云端打洞帧必须携带 20 字节 p2p_id 块；所有候选地址并行打洞，哪个先回 0x42 用哪个。
    let mut punch = packet(0x41, &uid);
    let deadline = Instant::now() + Duration::from_secs(15);
    last_request = Instant::now() - Duration::from_secs(2);
    let mut ready = None;
    while Instant::now() < deadline && !stop.load(Ordering::Acquire) {
        if last_request.elapsed() >= Duration::from_millis(500) {
            for peer in &candidates {
                let _ = socket.send_to(&punch, *peer);
            }
            last_request = Instant::now();
        }
        let Ok((len, from)) = socket.recv_from(&mut buf) else {
            continue;
        };
        if len < 4 || buf[0] != 0xf1 || !candidates.contains(&from) {
            continue;
        }
        match buf[1] {
            0x42 => {
                ready = Some(from);
                break;
            }
            0x41 => {
                // 摄像机回显打洞帧：立刻用 0x42 应答，把它钉在 UDP 模式，避免切到 TCP。
                let _ = socket.send_to(&packet(0x42, &[]), from);
                punch = buf[..len].to_vec();
            }
            _ => {}
        }
    }
    if let Some(peer) = ready {
        return Ok((socket, peer));
    }
    if stop.load(Ordering::Acquire) {
        return Err(AppError::stale());
    }
    Err(err("videoPunchTimeout", "摄像机未完成远程视频握手。"))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identifiers_are_canonical_and_bounded() {
        assert_eq!(
            &uid("ABCDEF-123456-GHIJK").unwrap()[8..12],
            &123456u32.to_be_bytes()
        );
        assert!(uid("TOOLONGID-1-ABC").is_err());
        assert!(uid("A-4294967296-B").is_err());
    }
    #[test]
    fn auth_has_fixed_size_without_identifier_leak() {
        let p = auth(
            &uid("ABCDEF-123456-GHIJK").unwrap(),
            "192.168.1.2:1234".parse().unwrap(),
        );
        assert_eq!(p.len(), 88);
        assert_eq!(&p[..4], &[0xf1, 0xf9, 0, 84]);
        assert!(!p.windows(6).any(|s| s == b"ABCDEF"));
    }
    #[test]
    fn relay_ack_reports_offline_and_invalid_prefix_instead_of_timing_out() {
        // 0x21 的载荷首字节：0 成功，0xfd 服务器不认这个前缀，0xfe（DEVICE_OFFLINE）摄像机没在服务器上注册。
        let ack = |code: u8| [0xf1, 0x21, 0x00, 0x04, code, 0, 0, 0];
        assert!(ack_error(8, &ack(0)).is_none());
        assert_eq!(ack_error(8, &ack(0xfe)).unwrap().kind, "videoDeviceOffline");
        assert_eq!(ack_error(8, &ack(0xfd)).unwrap().kind, "videoRelayRejected");
        assert_eq!(ack_error(8, &ack(0x7f)).unwrap().kind, "videoRelayRejected");
        assert!(ack_error(8, &[0xf1, 0x40, 0, 0, 0, 0, 0, 0]).is_none());
    }
    #[test]
    fn nat_info_reads_little_endian_camera_addresses() {
        // 真机 0x40：端口 LE 0x29a8、IP 反序 54 a0 2e 3a → 58.46.160.84；另一条是相机内网地址。
        let wan = [
            0xf1, 0x40, 0x00, 0x10, 0x00, 0x02, 0xa8, 0x29, 0x54, 0xa0, 0x2e, 0x3a,
        ];
        assert_eq!(nat_info(12, &wan).unwrap().to_string(), "58.46.160.84:10664");
        let lan = [
            0xf1, 0x40, 0x00, 0x10, 0x00, 0x02, 0xa8, 0x29, 0xb0, 0x1f, 0xa8, 0xc0,
        ];
        assert_eq!(nat_info(12, &lan).unwrap().to_string(), "192.168.31.176:10664");
        assert!(nat_info(11, &wan).is_none());
    }
}
