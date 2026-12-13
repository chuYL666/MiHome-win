//! Platform directories only; never derive private paths from frontend input.
use crate::error::{AppError, Result};
use std::path::{Path, PathBuf};

pub(crate) fn local_data_dir() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    }
    #[cfg(not(windows))]
    {
        dirs::data_local_dir()
    }
}

pub(crate) fn media_dir() -> Result<PathBuf> {
    let base = dirs::video_dir()
        .or_else(|| dirs::home_dir().map(|home| home.join("Videos")))
        .ok_or_else(|| AppError::new("mediaStorage", "无法取得本机视频目录。", true))?;
    let current = base.join("MiHome-win");
    // 旧版本把截图/录像存在「米家Desktop」目录：新目录还没建立时继续沿用旧目录，
    // 否则用户升级后会以为历史文件全丢了。用户在新目录存过一次后就走新目录。
    let legacy = base.join("米家Desktop");
    if !current.is_dir() && legacy.is_dir() {
        return Ok(legacy);
    }
    Ok(current)
}

pub(crate) fn open_directory(directory: &Path) -> Result<()> {
    if !directory.is_absolute() || !directory.is_dir() {
        return Err(AppError::new("mediaStorage", "无法打开保存目录。", true));
    }
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let mut command = std::process::Command::new("explorer.exe");
        command.creation_flags(0x08000000);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("open");
    #[cfg(target_os = "linux")]
    let mut command = std::process::Command::new("xdg-open");
    command
        .arg(directory)
        .spawn()
        .map(|_| ())
        .map_err(|_| AppError::new("mediaStorage", "无法打开保存目录。", true))
}

#[cfg(feature = "desktop")]
pub(crate) fn open_browser(url: &str) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use windows_sys::{w, Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL}};
        let target: Vec<u16> = url.encode_utf16().chain(std::iter::once(0)).collect();
        let result = unsafe {
            ShellExecuteW(std::ptr::null_mut(), w!("open"), target.as_ptr(), std::ptr::null(),
                std::ptr::null(), SW_SHOWNORMAL)
        };
        if result as isize <= 32 { return Err(std::io::Error::other("browser launch failed")); }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let program = if cfg!(target_os = "macos") { "open" } else { "xdg-open" };
        std::process::Command::new(program).arg(url).spawn().map(|_| ())
    }
}
