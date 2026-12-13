//! Legacy TUTK P2P transport for Xiaomi cameras whose firmware predates MISS/CS2
//! (vendor=1 on `miss_get_vendor`, e.g. `chuangmi.camera.ipc019`).
//!
//! Ported from go2rtc `pkg/tutk` (MIT) — the IOTC datagram obfuscation, the two
//! session layouts (16 and 25) and the AV frame layout are all reverse
//! engineered. TUTK has no public documentation, so every constant here is
//! tied to observed traffic rather than to a specification.
//!
//! Scope: LAN connections only. Reaching a device across the internet needs the
//! TUTK master-server rendezvous, which is keyed by the per-account SDK license
//! blob the cloud returns; that part is proprietary and is deliberately not
//! attempted here. When the camera is not on this subnet the caller must fail
//! with `videoNeedsLocalNetwork` so the UI can explain the constraint.

use crate::error::{AppError, Result};
use chacha20::cipher::{KeyIvInit, StreamCipher};
use std::collections::BTreeMap;
use std::net::{SocketAddr, UdpSocket};
use std::time::{Duration, Instant};

/// The 16 byte ASCII key every IOTC datagram is XORed with.
const CHARLIE: [u8; 16] = [
    b'C', b'h', b'a', b'r', b'l', b'i', b'e', b' ', b'i', b's', b' ', b't', b'h', b'e', b' ',
    b'd',
];
const HHR: usize = 28;
const CMD_HDR: usize = 24;
const CMD_HDR_25: usize = 28;
const LAN_PORT: u16 = 32761;

pub const CODEC_H264: u8 = 0x4e;
pub const CODEC_H265: u8 = 0x50;

fn err(kind: &str, message: &str, retryable: bool) -> AppError {
    AppError::new(kind, message, retryable)
}

/// Local socket failures: reported as transport, not as a cloud problem.
fn net() -> AppError {
    AppError::new("videoTransportUnavailable", "无法建立局域网视频连接。", true)
}

/// One decrypted AV packet pulled off the TUTK media channel.
pub struct Packet {
    pub codec: u8,
    pub keyframe: bool,
    pub payload: Vec<u8>,
}

fn permute(dst: &mut [u8], src: &[u8], n: usize) {
    match n {
        2 => {
            dst[0] = src[1];
            dst[1] = src[0];
        }
        4 => {
            dst[0] = src[2];
            dst[1] = src[3];
            dst[2] = src[0];
            dst[3] = src[1];
        }
        8 => {
            const ORDER: [usize; 8] = [7, 4, 3, 2, 1, 6, 5, 0];
            for (i, &o) in ORDER.iter().enumerate() {
                dst[i] = src[o];
            }
        }
        16 => {
            const ORDER: [usize; 16] = [11, 9, 8, 15, 13, 10, 12, 14, 2, 1, 5, 0, 6, 4, 7, 3];
            for (i, &o) in ORDER.iter().enumerate() {
                dst[i] = src[o];
            }
        }
        _ => dst[..n].copy_from_slice(&src[..n]),
    }
}

/// Client -> camera obfuscation (`TransCodePartial`).
pub fn encode(src: &[u8]) -> Vec<u8> {
    let n = src.len();
    let mut dst = vec![0u8; n];
    let mut tmp = vec![0u8; n];
    let mut off = 0usize;
    let mut left = n;
    while left >= 16 {
        for i in (0..16).step_by(4) {
            let x = u32::from_le_bytes([src[off + i], src[off + i + 1], src[off + i + 2], src[off + i + 3]]);
            tmp[off + i..off + i + 4].copy_from_slice(&x.rotate_right(i as u32 + 1).to_le_bytes());
        }
        for i in 0..16 {
            dst[off + i] = tmp[off + i] ^ CHARLIE[i];
        }
        let mut block = [0u8; 16];
        permute(&mut block, &dst[off..off + 16], 16);
        tmp[off..off + 16].copy_from_slice(&block);
        for i in (0..16).step_by(4) {
            let x = u32::from_le_bytes([
                tmp[off + i],
                tmp[off + i + 1],
                tmp[off + i + 2],
                tmp[off + i + 3],
            ]);
            dst[off + i..off + i + 4].copy_from_slice(&x.rotate_right(i as u32 + 3).to_le_bytes());
        }
        off += 16;
        left -= 16;
    }
    for i in 0..left {
        tmp[off + i] = src[off + i] ^ CHARLIE[i];
    }
    let mut tail = [0u8; 16];
    permute(&mut tail, &tmp[off..off + left], left);
    dst[off..off + left].copy_from_slice(&tail[..left]);
    dst
}

/// Camera -> client de-obfuscation (`ReverseTransCodePartial`).
pub fn decode(src: &[u8]) -> Vec<u8> {
    let n = src.len();
    let mut dst = vec![0u8; n];
    let mut tmp = vec![0u8; n];
    let mut off = 0usize;
    let mut left = n;
    while left >= 16 {
        for i in (0..16).step_by(4) {
            let x = u32::from_le_bytes([src[off + i], src[off + i + 1], src[off + i + 2], src[off + i + 3]]);
            tmp[off + i..off + i + 4].copy_from_slice(&x.rotate_left(i as u32 + 3).to_le_bytes());
        }
        let mut block = [0u8; 16];
        permute(&mut block, &tmp[off..off + 16], 16);
        dst[off..off + 16].copy_from_slice(&block);
        for i in 0..16 {
            tmp[off + i] = dst[off + i] ^ CHARLIE[i];
        }
        for i in (0..16).step_by(4) {
            let x = u32::from_le_bytes([
                tmp[off + i],
                tmp[off + i + 1],
                tmp[off + i + 2],
                tmp[off + i + 3],
            ]);
            dst[off + i..off + i + 4].copy_from_slice(&x.rotate_left(i as u32 + 1).to_le_bytes());
        }
        off += 16;
        left -= 16;
    }
    let mut head = [0u8; 16];
    permute(&mut head, &src[off..off + left], left);
    for i in 0..left {
        dst[off + i] = head[i] ^ CHARLIE[i];
    }
    dst
}

fn put16(buf: &mut [u8], off: usize, value: u16) {
    buf[off..off + 2].copy_from_slice(&value.to_le_bytes());
}

fn get16(buf: &[u8], off: usize) -> u16 {
    u16::from_le_bytes([buf[off], buf[off + 1]])
}

fn get32(buf: &[u8], off: usize) -> u32 {
    u32::from_le_bytes([buf[off], buf[off + 1], buf[off + 2], buf[off + 3]])
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Legacy `ICAM` command frame used by the Dafang/Aqara firmware family.
fn icam(command: u32, args: &[u8]) -> Vec<u8> {
    let mut buf = vec![0u8; 23 + args.len()];
    buf[..4].copy_from_slice(b"ICAM");
    buf[4..8].copy_from_slice(&command.to_le_bytes());
    buf[15] = args.len() as u8;
    buf[23..].copy_from_slice(args);
    buf
}

/// Everything a TUTK live session needs after `miss_get_vendor`.
#[derive(Clone)]
pub struct Endpoint {
    /// Known LAN address from the home inventory. `None` means the device is
    /// shared with this account (no inventory row), so the address is resolved
    /// by a TUTK LAN search broadcast instead.
    pub host: Option<std::net::Ipv4Addr>,
    pub uid: String,
    pub sign: String,
    pub public: String,
    pub key: [u8; 32],
    pub model: String,
}

pub struct Session {
    socket: UdpSocket,
    addr: SocketAddr,
    sid: [u8; 16],
    version: u8,
    seq_send_ch0: u16,
    seq_send_ch1: u16,
    seq_send_cmd1: u16,
    seq_send_cmd2: u16,
    seq_send_cnt: u16,
    seq_recv_pkt0: u16,
    seq_recv_pkt1: u16,
    seq_recv_cmd2: u16,
    reorder: BTreeMap<u16, Vec<u8>>,
    reorder_seq: u16,
    wait_frame: u16,
    wait_chunk: u16,
    wait_size: usize,
    wait_data: Vec<u8>,
    frames: Vec<Packet>,
    key: [u8; 32],
    started: Instant,
}

impl Session {
    /// LAN handshake: broadcast JOIN, direct CONNECT, then client start.
    ///
    /// The camera answers on `host:32761` only when both endpoints share a
    /// subnet; a timeout here means "you are not on the camera's network",
    /// which is a different failure from "the camera rejected us".
    pub fn connect(endpoint: &Endpoint, sign_only: bool) -> Result<Self> {
        let broadcast = endpoint.host.is_none();
        let addr = match endpoint.host {
            Some(host) => SocketAddr::from((host, LAN_PORT)),
            None => SocketAddr::from(([255, 255, 255, 255], LAN_PORT)),
        };
        let socket = UdpSocket::bind("0.0.0.0:0").map_err(|_| net())?;
        socket
            .set_read_timeout(Some(Duration::from_millis(800)))
            .map_err(|_| net())?;
        if broadcast {
            socket.set_broadcast(true).map_err(|_| net())?;
        }
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0);
        let sid8 = nanos.to_le_bytes();
        let mut sid = [0u8; 16];
        sid[..2].copy_from_slice(&sid8[..2]);
        sid[4] = 0x0c;
        sid[8..].copy_from_slice(&sid8);

        let mut session = Self {
            socket,
            addr,
            sid,
            version: 0,
            seq_send_ch0: 0,
            seq_send_ch1: 0,
            seq_send_cmd1: 0,
            seq_send_cmd2: 0,
            seq_send_cnt: 0,
            seq_recv_pkt0: 0,
            seq_recv_pkt1: 0,
            seq_recv_cmd2: 0,
            reorder: BTreeMap::new(),
            reorder_seq: 0,
            wait_frame: 0,
            wait_chunk: 0,
            wait_size: 0,
            wait_data: Vec::new(),
            frames: Vec::new(),
            key: endpoint.key,
            started: Instant::now(),
        };

        session.join(&endpoint.uid, broadcast)?;
        session.connect_bytes(&endpoint.uid, 2)?;

        let started = if sign_only {
            session.client_start(
                &format!(
                    "{{\"public_key\":\"{}\",\"sign\":\"{}\",\"account\":\"admin\"}}",
                    endpoint.public, endpoint.sign
                ),
                "",
            )?
        } else {
            session.client_start("admin", "")?
        };
        if !started {
            return Err(err("videoAuthRejected", "摄像机拒绝了本次实时请求。", false));
        }
        session.socket.set_read_timeout(Some(Duration::from_millis(150))).ok();
        Ok(session)
    }

    fn write(&self, packet: &[u8]) -> Result<()> {
        self.socket
            .send_to(packet, self.addr)
            .map(|_| ())
            .map_err(|_| net())
    }

    fn msg(&self, size: usize) -> Vec<u8> {
        let mut buf = vec![0u8; size];
        buf[0] = 0x04;
        buf[1] = 0x02;
        buf[2] = 0x19;
        buf[3] = 0x0a;
        put16(&mut buf, 4, (size - 16) as u16);
        buf[8..11].copy_from_slice(&[0x07, 0x04, 0x21]);
        buf[12..28].copy_from_slice(&self.sid);
        buf
    }

    /// Resolve the camera and learn its TUTK version.
    ///
    /// With a known LAN address this is a directed JOIN. A shared camera has no
    /// inventory row, so the JOIN goes to the broadcast address and the reply
    /// itself tells us where the camera is. Either way a timeout means the
    /// camera is not reachable from this subnet.
    fn join(&mut self, uid: &str, broadcast: bool) -> Result<()> {
        let mut probe = vec![0u8; 68];
        probe[0] = 0x04;
        probe[1] = 0x02;
        probe[2] = 0x19;
        probe[3] = 0x02;
        put16(&mut probe, 4, 52);
        let uid_bytes = uid.as_bytes();
        let take = uid_bytes.len().min(32);
        probe[16..16 + take].copy_from_slice(&uid_bytes[..take]);
        probe[8..11].copy_from_slice(&[0x01, 0x06, 0x21]);
        probe[52..56].copy_from_slice(&[0x06, 0x00, 0x03, 0x03]);
        probe[56..64].copy_from_slice(&self.sid[8..16]);
        probe[64] = 1;
        let packet = encode(&probe);

        let mut targets = vec![self.addr];
        if broadcast {
            for ip in directed_broadcasts() {
                targets.push(ip);
            }
        }

        let mut buf = [0u8; 1400];
        let deadline = Instant::now() + Duration::from_secs(3);
        let mut last_send = Instant::now() - Duration::from_secs(5);
        while Instant::now() < deadline {
            if last_send.elapsed() >= Duration::from_millis(700) {
                for target in &targets {
                    let _ = self.socket.send_to(&packet, target);
                }
                last_send = Instant::now();
            }
            let Ok((n, from)) = self.socket.recv_from(&mut buf) else {
                continue;
            };
            let plain = decode(&buf[..n]);
            if plain.len() > 12 && plain[8..12] == [0x02, 0x06, 0x12, 0x00] {
                self.addr = from;
                self.version = plain[2];
                return Ok(());
            }
        }
        Err(err(
            "videoNeedsLocalNetwork",
            "这台旧款摄像机只能在同一 Wi-Fi 下预览，当前电脑不在它的局域网内。",
            true,
        ))
    }

    fn connect_bytes(&mut self, uid: &str, stage: u8) -> Result<()> {
        let mut buf = vec![0u8; 68];
        buf[0] = 0x04;
        buf[1] = 0x02;
        buf[2] = 0x19;
        buf[3] = 0x02;
        put16(&mut buf, 4, 52);
        let uid = uid.as_bytes();
        let take = uid.len().min(32);
        buf[16..16 + take].copy_from_slice(&uid[..take]);
        buf[8..11].copy_from_slice(&[0x01, 0x06, 0x21]);
        buf[52..56].copy_from_slice(&[0x06, 0x00, 0x03, 0x03]);
        buf[56..64].copy_from_slice(&self.sid[8..16]);
        buf[64] = stage;
        let packet = encode(&buf);
        self.write(&packet)
    }

    fn client_start(&mut self, username: &str, password: &str) -> Result<bool> {
        let mut packets = Vec::new();
        for index in 0..2u8 {
            let size = 566 + 32;
            let mut msg = self.msg(size);
            let cmd = &mut msg[HHR..];
            cmd[0] = 0x00;
            cmd[1] = if index == 0 { 0x00 } else { 0x20 };
            cmd[2] = 0x0b;
            cmd[3] = 0x00;
            put16(cmd, 16, (size - 52) as u16);
            if index == 0 {
                cmd[18] = 1;
            }
            let millis = now_ms() as u32;
            cmd[20..24].copy_from_slice(&millis.to_le_bytes());
            let data = &mut cmd[CMD_HDR..];
            let user = username.as_bytes();
            data[..user.len().min(256)].copy_from_slice(&user[..user.len().min(256)]);
            let pass = password.as_bytes();
            data[257..257 + pass.len().min(256)].copy_from_slice(&pass[..pass.len().min(256)]);
            let cfg = &mut data[514..];
            cfg[4] = 4;
            cfg[8..12].copy_from_slice(&[0xfb, 0x07, 0x1f, 0x00]);
            cfg[22] = 3;
            packets.push(msg);
        }
        let mut buf = [0u8; 1400];
        let deadline = Instant::now() + Duration::from_secs(6);
        let mut last_send = Instant::now() - Duration::from_secs(5);
        while Instant::now() < deadline {
            if last_send.elapsed() >= Duration::from_millis(900) {
                for packet in &packets {
                    let _ = self.write(&encode(packet));
                }
                last_send = Instant::now();
            }
            let Ok((n, _)) = self.socket.recv_from(&mut buf) else {
                continue;
            };
            let plain = decode(&buf[..n]);
            if plain.len() >= 84 && plain[HHR] == 0 && matches!(plain[HHR + 1], 0x14 | 0x21) {
                return Ok(true);
            }
            if plain.len() >= HHR + 2 && plain[HHR] == 0x00 && plain[HHR + 1] == 0x71 {
                return Ok(false);
            }
        }
        Err(err(
            "videoAuthTimeout",
            "摄像机未回应实时请求，请确认设备在线后重试。",
            true,
        ))
    }

    /// Send on channel 0 with the next channel sequence number.
    fn write0(&mut self, mut msg: Vec<u8>) -> Result<()> {
        put16(&mut msg, 6, self.seq_send_ch0);
        self.seq_send_ch0 = self.seq_send_ch0.wrapping_add(1);
        let encoded = encode(&msg);
        self.write(&encoded)
    }

    fn seq_write(&mut self, channel: u8, msg: &mut [u8]) {
        if channel == 0 {
            put16(msg, 6, self.seq_send_ch0);
            self.seq_send_ch0 = self.seq_send_ch0.wrapping_add(1);
        } else {
            put16(msg, 6, self.seq_send_ch1);
            self.seq_send_ch1 = self.seq_send_ch1.wrapping_add(1);
            msg[14] = 1;
        }
    }

    fn io_ctrl(&self, ctrl_type: u32, body: &[u8]) -> Vec<u8> {
        if self.version >= 25 {
            let size = HHR + CMD_HDR_25 + 4 + body.len();
            let mut msg = self.msg(size);
            let cmd = &mut msg[HHR..];
            cmd[0] = 0x00;
            cmd[1] = 0x70;
            cmd[2] = 0x0b;
            cmd[3] = 0x00;
            put16(cmd, 4, self.seq_send_cmd1);
            cmd[9] = 0x70;
            cmd[12] = 1;
            put16(cmd, 16, (size - 52) as u16);
            put16(cmd, 10, self.seq_send_cmd2);
            put16(cmd, 20, self.seq_send_cmd2);
            let data = &mut cmd[CMD_HDR_25..];
            data[..4].copy_from_slice(&ctrl_type.to_le_bytes());
            data[4..].copy_from_slice(body);
            msg
        } else {
            let size = HHR + CMD_HDR + 4 + body.len();
            let mut msg = self.msg(size);
            let cmd = &mut msg[HHR..];
            cmd[0] = 0x00;
            cmd[1] = 0x70;
            cmd[2] = 0x0b;
            cmd[3] = 0x00;
            put16(cmd, 4, self.seq_send_cmd1);
            put16(cmd, 16, (4 + body.len()) as u16);
            let millis = now_ms() as u32;
            cmd[20..24].copy_from_slice(&millis.to_le_bytes());
            let data = &mut cmd[CMD_HDR..];
            data[..4].copy_from_slice(&ctrl_type.to_le_bytes());
            data[4..].copy_from_slice(body);
            msg
        }
    }

    /// Send an IO control command. TUTK acknowledges commands, but the live
    /// path does not need those ACKs, so retransmission is time based.
    pub fn command(&mut self, ctrl_type: u32, body: &[u8]) -> Result<()> {
        self.seq_send_cmd1 = self.seq_send_cmd1.wrapping_add(1);
        if self.version >= 25 {
            self.seq_send_cmd2 = self.seq_send_cmd2.wrapping_add(1);
        }
        let mut packet = self.io_ctrl(ctrl_type, body);
        put16(&mut packet, 6, self.seq_send_ch0);
        self.seq_send_ch0 = self.seq_send_ch0.wrapping_add(1);
        let encoded = encode(&packet);
        self.write(&encoded)?;
        // UDP can drop either copy; two sends 60 ms apart is what the
        // reference client does when it cannot wait for the ACK.
        std::thread::sleep(Duration::from_millis(60));
        self.write(&encoded)
    }

    /// Ask the camera to start video. The command set differs per model family;
    /// `chuangmi` bodies mirror the IMILAB A1 branch of go2rtc.
    pub fn start_media(&mut self, quality: &str) -> Result<()> {
        let level = match quality {
            "sd" => "1",
            "auto" => "0",
            _ => "3",
        };
        self.command(0x0300, b"{}")?;
        self.command(0x01ff, b"{}")?;
        self.command(0x0320, format!("{{\"videoquality\":{level}}}").as_bytes())?;
        Ok(())
    }

    /// Fallback start sequences. Firmware revisions disagree about how video is
    /// armed: the IMILAB family answers the JSON triple above, older Dafang
    /// builds want an ICAM bitrate command, and Aqara builds want a channel
    /// JSON. Trying them in turn costs three small datagrams and turns a black
    /// tile into a picture on models the cloud does not tell us apart.
    pub fn start_media_fallback(&mut self, attempt: usize) -> Result<()> {
        match attempt {
            1 => {
                let body = icam(0x040195, &[0xd2, 4, 0, 0, 0x5a, 7]);
                self.command(0x0100, &body)
            }
            2 => self.command(0x0605, b"{\"channel\":\"1\"}"),
            _ => self.start_media("hd"),
        }
    }

    pub fn stop_media(&mut self) {
        let _ = self.command(0x02ff, b"{}");
    }

    fn ack_command(&mut self, cmd: &[u8]) -> Result<()> {
        let mut msg = self.msg(HHR + CMD_HDR);
        let body = &mut msg[HHR..];
        body[0] = 0x00;
        body[1] = 0x71;
        body[2..6].copy_from_slice(&cmd[2..6]);
        body[20..24].copy_from_slice(&cmd[20..24]);
        self.write0(msg)
    }

    /// Read and process one datagram. Returns `true` when a frame was decoded.
    pub fn poll(&mut self) -> Result<bool> {
        let mut buf = [0u8; 2048];
        let (n, from) = match self.socket.recv_from(&mut buf) {
            Ok(v) => v,
            Err(error) => {
                return match error.kind() {
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut => Ok(false),
                    _ => Err(net()),
                }
            }
        };
        if from.ip() != self.addr.ip() || n < 16 {
            return Ok(false);
        }
        if from.port() != self.addr.port() {
            self.addr.set_port(from.port());
        }
        let plain = decode(&buf[..n]);
        let before = self.frames.len();
        self.handle(&plain)?;
        Ok(self.frames.len() > before)
    }

    fn handle(&mut self, msg: &[u8]) -> Result<()> {
        if msg.len() < HHR {
            return Ok(());
        }
        match msg[8] {
            0x08 => {
                let channel = msg[14];
                match channel {
                    0 | 1 => {
                        let body = msg[HHR..].to_vec();
                        self.session_read(channel, &body)?;
                    }
                    5 if msg.len() == 48 => {
                        let mut ack = msg[..48].to_vec();
                        ack[8] = 0x07;
                        ack[10] = 0x21;
                        ack[32] = 0x41;
                        self.write(&encode(&ack))?;
                    }
                    _ => {}
                }
            }
            0x28 if msg.len() == 24 => {
                let mut ack = msg[..24].to_vec();
                ack[8] = 0x27;
                ack[10] = 0x21;
                self.write(&encode(&ack))?;
            }
            _ => {}
        }
        Ok(())
    }

    fn session_read(&mut self, channel: u8, cmd: &[u8]) -> Result<()> {
        if cmd.is_empty() {
            return Ok(());
        }
        if channel == 1 {
            return self.channel_one(cmd);
        }
        if self.version >= 25 {
            return self.read25(cmd);
        }
        self.read16(cmd)
    }

    fn read16(&mut self, cmd: &[u8]) -> Result<()> {
        if cmd.len() < CMD_HDR {
            return Ok(());
        }
        match cmd[0] {
            0x01 => {
                if cmd[1] == 0x03 {
                    if cmd.len() < CMD_HDR {
                        return Ok(());
                    }
                    let frame = get16(cmd, 4);
                    let chunk = get16(cmd, 12);
                    let payload = get32(cmd, 8) as usize;
                    let header = get16(cmd, 14) as usize;
                    if chunk == 0 {
                        self.wait_frame = frame;
                        self.wait_chunk = 0;
                        self.wait_data.clear();
                        self.wait_size = payload.saturating_add(header);
                    } else if frame != self.wait_frame || chunk != self.wait_chunk {
                        self.wait_chunk = 0;
                        return Ok(());
                    }
                    self.wait_data.extend_from_slice(&cmd[CMD_HDR..]);
                    if self.wait_data.len() < self.wait_size {
                        self.wait_chunk = self.wait_chunk.wrapping_add(1);
                        return Ok(());
                    }
                    self.wait_chunk = 0;
                    let total = payload.saturating_add(header);
                    if total != self.wait_size || total != self.wait_data.len() || payload > total {
                        self.wait_data.clear();
                        return Ok(());
                    }
                    let data = std::mem::take(&mut self.wait_data);
                    let header = data[payload..].to_vec();
                    let body = data[..payload].to_vec();
                    self.emit(header, body);
                } else if cmd[1] == 0x04 {
                    let header = get16(cmd, 14) as usize;
                    let data = &cmd[CMD_HDR..];
                    if header > data.len() {
                        return Ok(());
                    }
                    self.emit(data[..header].to_vec(), data[header..].to_vec());
                }
            }
            0x00 => match cmd[1] {
                0x70 => {
                    if cmd.len() < CMD_HDR + 4 {
                        return Ok(());
                    }
                    self.ack_command(cmd)?;
                }
                0x12 => {
                    let mut msg = self.msg(HHR + CMD_HDR + 20);
                    let body = &mut msg[HHR..];
                    body[0] = 0x00;
                    body[1] = 0x13;
                    body[2] = 0x0b;
                    body[16] = 20;
                    if cmd.len() >= CMD_HDR + 20 {
                        body[CMD_HDR..].copy_from_slice(&cmd[CMD_HDR..CMD_HDR + 20]);
                    }
                    self.write0(msg)?;
                }
                _ => {}
            },
            _ => {}
        }
        Ok(())
    }

    fn read25(&mut self, cmd: &[u8]) -> Result<()> {
        match cmd[0] {
            0x03 | 0x05 | 0x07 => {
                let mut current = Some(cmd.to_vec());
                let mut first = true;
                while let Some(block) = current {
                    self.chunk25(&block, first)?;
                    first = false;
                    current = self.pop_reorder();
                }
            }
            0x00 => {
                let ack = self.counters();
                self.write0(ack)?;
                if cmd.len() >= 4 {
                    self.seq_recv_cmd2 = get16(cmd, 2);
                }
                if cmd[1] == 0x70 && cmd.len() > 28 {
                    self.ack_command(cmd)?;
                }
            }
            0x0a => {
                if cmd.len() >= 10 {
                    let mut msg = self.msg(HHR + 20);
                    let body = &mut msg[HHR..];
                    body[0] = 0x0b;
                    body[1] = 0x00;
                    body[2] = 0x0b;
                    body[8..10].copy_from_slice(&cmd[8..10]);
                    self.write0(msg)?;
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn chunk25(&mut self, cmd: &[u8], check_seq: bool) -> Result<()> {
        if cmd.len() < 20 {
            return Ok(());
        }
        let flags = cmd[1];
        let body = if flags & 0b1000 == 0 { &cmd[8..] } else { &cmd[16..] };
        if body.len() < 20 {
            return Ok(());
        }
        let seq = get16(body, 2);
        if check_seq {
            if seq == self.reorder_seq {
                self.reorder_seq = self.reorder_seq.wrapping_add(1);
            } else {
                self.reorder.insert(seq, cmd.to_vec());
                return Ok(());
            }
        }
        if get16(body, 6) == 0 || get16(body, 4) == 1 {
            self.wait_data.clear();
            self.wait_chunk = seq;
        } else if seq != self.wait_chunk {
            return Ok(());
        }
        self.wait_data.extend_from_slice(&body[20..]);
        if flags & 0b0001 == 0 {
            self.wait_chunk = self.wait_chunk.wrapping_add(1);
            return Ok(());
        }
        self.seq_recv_pkt1 = seq;
        let ack = self.counters();
        self.write0(ack)?;
        let data = std::mem::take(&mut self.wait_data);
        if data.len() < 32 {
            return Ok(());
        }
        let split = data.len() - 32;
        let header = data[split..].to_vec();
        let payload = data[..split].to_vec();
        self.emit(header, payload);
        Ok(())
    }

    fn pop_reorder(&mut self) -> Option<Vec<u8>> {
        loop {
            if let Some(block) = self.reorder.remove(&self.reorder_seq) {
                self.reorder_seq = self.reorder_seq.wrapping_add(1);
                return Some(block);
            }
            if self.reorder.len() < 5 {
                return None;
            }
            self.reorder_seq = self.reorder_seq.wrapping_add(1);
        }
    }

    fn counters(&mut self) -> Vec<u8> {
        let mut msg = self.msg(HHR + CMD_HDR);
        let body = &mut msg[HHR..];
        body[0] = 0x09;
        body[1] = 0x00;
        body[2] = 0x0b;
        put16(body, 4, self.seq_send_cmd1);
        self.seq_send_cmd1 = self.seq_send_cmd1.wrapping_add(1);
        put16(body, 8, self.seq_recv_pkt0);
        self.seq_recv_pkt0 = self.seq_recv_pkt1;
        put16(body, 10, self.seq_recv_pkt1);
        put16(body, 12, self.seq_recv_cmd2);
        put16(body, 18, self.seq_send_cnt);
        self.seq_send_cnt = self.seq_send_cnt.wrapping_add(1);
        put16(body, 20, now_ms() as u16);
        msg
    }

    fn channel_one(&mut self, cmd: &[u8]) -> Result<()> {
        if cmd.len() < 2 {
            return Ok(());
        }
        match (cmd[0], cmd[1]) {
            (0x00, 0x00) => {
                if cmd.len() < CMD_HDR + 32 || self.version >= 25 {
                    return Ok(());
                }
                let mut msg = self.msg(HHR + CMD_HDR + 32);
                let body = &mut msg[HHR..];
                body[0] = 0x00;
                body[1] = 0x14;
                body[2] = 0x0b;
                body[16] = 32;
                body[20..24].copy_from_slice(&cmd[20..24]);
                body[CMD_HDR..].copy_from_slice(&cmd[cmd.len() - 32..]);
                self.seq_write(1, &mut msg);
                self.write(&encode(&msg))?;

                let mut info = self.msg(HHR + CMD_HDR + 12);
                let body = &mut info[HHR..];
                body[0] = 0x00;
                body[1] = 0x12;
                body[2] = 0x0b;
                body[16] = 12;
                let data = &mut body[CMD_HDR..];
                data[0] = 2;
                data[4] = 1;
                data[9] = 1;
                self.seq_write(1, &mut info);
                self.write(&encode(&info))?;
            }
            (0x00, 0x20) => {
                if self.version < 25 || cmd.len() < CMD_HDR_25 {
                    return Ok(());
                }
                let mut msg = self.msg(HHR + CMD_HDR_25 + 36);
                let body = &mut msg[HHR..];
                body[0] = 0x00;
                body[1] = 0x21;
                body[2] = 0x0b;
                body[16] = 36;
                body[20..24].copy_from_slice(&cmd[20..24]);
                let data = &mut body[CMD_HDR_25..];
                data[5] = 1;
                data[7] = 1;
                data[8] = 1;
                data[12] = 4;
                data[16..20].copy_from_slice(&[0xfb, 0x07, 0x1f, 0x00]);
                data[30] = 3;
                data[32] = 1;
                self.seq_write(1, &mut msg);
                self.write(&encode(&msg))?;
            }
            (0x00, 0x07) => {
                let mut msg = self.msg(HHR + 28);
                let body = &mut msg[HHR..];
                body[0] = 0x01;
                body[1] = 0x0a;
                body[2] = 0x0b;
                body[20] = 1;
                self.seq_write(1, &mut msg);
                self.write(&encode(&msg))?;
            }
            (0x00, 0x08) => {
                let mut msg = self.msg(HHR + 28);
                let body = &mut msg[HHR..];
                body[0] = 0x01;
                body[1] = 0x09;
                body[2] = 0x0b;
                if cmd.len() >= 22 {
                    body[20..22].copy_from_slice(&cmd[20..22]);
                }
                self.seq_write(1, &mut msg);
                self.write(&encode(&msg))?;
            }
            _ => {}
        }
        Ok(())
    }

    /// Decrypt the AV payload and queue it for the caller.
    fn emit(&mut self, header: Vec<u8>, payload: Vec<u8>) {
        if header.is_empty() || payload.len() < 4 {
            return;
        }
        let codec = header[0];
        if !matches!(codec, CODEC_H264 | CODEC_H265) {
            return;
        }
        let keyframe = header.len() > 2 && header[2] & 0x01 == 1;
        let mut clear = payload;
        if clear.len() > 8 {
            let mut iv = [0u8; 12];
            iv[4..].copy_from_slice(&clear[..8]);
            let mut body = clear[8..].to_vec();
            chacha20::ChaCha20::new((&self.key).into(), (&iv).into()).apply_keystream(&mut body);
            if body.starts_with(&[0, 0, 0, 1]) || body.starts_with(&[0, 0, 1]) {
                clear = body;
            }
        }
        if !clear.starts_with(&[0, 0, 0, 1]) && !clear.starts_with(&[0, 0, 1]) {
            return;
        }
        self.frames.push(Packet {
            codec,
            keyframe,
            payload: clear,
        });
    }

    pub fn take_frames(&mut self) -> Vec<Packet> {
        std::mem::take(&mut self.frames)
    }

    pub fn elapsed_ms(&self) -> u64 {
        self.started.elapsed().as_millis() as u64
    }
}

/// Subnet-directed broadcast addresses. A limited broadcast to 255.255.255.255
/// is dropped by some Windows network stacks, so the local /24 broadcast is
/// probed alongside it.
fn directed_broadcasts() -> Vec<SocketAddr> {
    let mut out = Vec::new();
    if let Ok(probe) = UdpSocket::bind("0.0.0.0:0") {
        if probe.connect("8.8.8.8:80").is_ok() {
            if let Ok(local) = probe.local_addr() {
                if let std::net::IpAddr::V4(ip) = local.ip() {
                    let o = ip.octets();
                    out.push(SocketAddr::from(([o[0], o[1], o[2], 255], LAN_PORT)));
                }
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn obfuscation_roundtrips_every_length_class() {
        for len in [1usize, 4, 15, 16, 17, 32, 68, 112, 598] {
            let mut data = Vec::with_capacity(len);
            for i in 0..len {
                data.push((i * 37 % 251) as u8);
            }
            let encoded = encode(&data);
            assert_eq!(encoded.len(), len);
            assert_eq!(decode(&encoded), data, "len={len}");
        }
    }

    #[test]
    fn a_join_packet_matches_the_documented_layout() {
        let uid = "KW46P9761BMWXPCS111A";
        let mut buf = vec![0u8; 68];
        buf[0] = 0x04;
        buf[1] = 0x02;
        buf[2] = 0x19;
        buf[3] = 0x02;
        put16(&mut buf, 4, 52);
        buf[16..16 + uid.len()].copy_from_slice(uid.as_bytes());
        buf[8..11].copy_from_slice(&[0x01, 0x06, 0x21]);
        buf[64] = 1;
        let round = decode(&encode(&buf));
        assert_eq!(round, buf);
        assert_eq!(&round[16..36], uid.as_bytes());
        assert_eq!(get16(&round, 4), 52);
    }
}
