//! Diagnostics for the desktop widget host.
//!
//! The host window lives under Explorer's wallpaper layer, where a failure is
//! completely invisible: the card simply never appears. Nothing on screen can
//! explain why, so each step that can fail writes one line here, next to the
//! app's other local state.

use std::io::Write;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

const MAX_BYTES: u64 = 1_048_576;

fn path() -> Option<PathBuf> {
    let base = std::env::var_os("LOCALAPPDATA")?;
    Some(
        PathBuf::from(base)
            .join("io.mijiadesktop.client")
            .join("logs")
            .join("desktop-widget.log"),
    )
}

pub fn write(line: impl AsRef<str>) {
    let Some(path) = path() else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if std::fs::metadata(&path).is_ok_and(|meta| meta.len() > MAX_BYTES) {
        let _ = std::fs::rename(&path, path.with_extension("log.1"));
    }
    let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(&path)
    else {
        return;
    };
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or_default();
    let _ = writeln!(file, "{stamp} {}", line.as_ref());
}