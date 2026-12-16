<div align="center">

# MiHome-win

**在 Windows 上管理米家设备：一屏看全屋数据，一窗看多路监控。**

<a href="https://github.com/chuYL666/MiHome-win/releases/latest"><img alt="最新版本" src="https://img.shields.io/github/v/release/chuYL666/MiHome-win?style=for-the-badge&label=release&color=2563eb"></a>
<a href="https://github.com/chuYL666/MiHome-win/releases"><img alt="累计下载量" src="https://img.shields.io/github/downloads/chuYL666/MiHome-win/total?style=for-the-badge&label=downloads&color=0e7490"></a>
<a href="LICENSE"><img alt="许可" src="https://img.shields.io/badge/license-MIT-2ea44f?style=for-the-badge"></a>

[下载 Windows 版](https://github.com/chuYL666/MiHome-win/releases/latest) ·
[官网](https://chuyl666.github.io/MiHome-win/) ·
[更新日志](CHANGELOG.md) ·
[MCP 指南](docs/MCP.md) ·
[反馈](https://github.com/chuYL666/MiHome-win/issues)

</div>

> 正式版支持 **Windows 10 / 11（x64）**，运行需要 Microsoft Edge WebView2 Runtime。

![MiHome-win 首页：家庭与房间切换、设备卡片](docs/screenshots/home.webp)

---

## 数据看板：全屋状态，一屏读完

不用逐张卡片翻，首页顶部就是一块会自己更新的看板：温度、湿度、用电、用水、各类设备的工作数量，全在同一屏里。

![数据看板：在线设备、灯光/空调/插座/监控计数，温湿度与用电用水曲线](docs/screenshots/dashboard.webp)

- **分类计数直接可点**：在线设备、灯光、空调、插座、监控各有多少台在工作，点一下展开清单，在清单里就能开关，不必回到卡片。
- **温湿度带曲线**：接了温湿度计就显示实时值与最近 3 天的走势；没接也能读其他房间的传感器。
- **用电与用水分开统计**：主数值是「此刻所有计量设备的功率合计」，今日与本月用量在下方；曲线按每天的总用量画，近 14 天连着看。
- **功率即时刷新**：打开任何有功率读数的设备页，读到的实时功率会立刻计入合计，不用等定时轮询。
- **只认实时功率的设备也算数**：部分空调伴侣没有按天电量历史，以前会被整台跳过，现在照样进合计。

![看板分类清单：插座逐台显示在线状态、所在房间和当前功率，可直接开关](docs/screenshots/dashboard-sheet.webp)

清单里每台设备都带着房间、在线状态和当前功率；分享给你的设备会标「共享」，离线的排在最后并置灰。看板上的卡片也能按需勾选——只留下你关心的那几张。

---

## 监控墙：多路画面同屏

摄像头不再一个一个点开。监控窗口把当前家庭的画面铺成墙，2×2、3×3、4×4 到 6×6 多档分屏，画面随窗口拉伸铺满，不留大黑边。

![监控墙：四路摄像机画面两行两列排列，底部为截图、录像、对讲等工具](docs/screenshots/monitor.webp)

- **独立窗口**：监控开着也能回主窗口操作设备，互不打断。
- **支持多家庭**：把几个家的摄像头放进同一面墙，门口、院子、车库一眼扫过。
- **不只是看**：支持的型号可以回看云端录像、双向对讲、一键截图、直接录像，文件默认存到「视频／MiHome-win」，可在设置里改路径。
- **断流有提示**：某一路掉线只影响那一格，其余画面照常，状态在格子上标出来。

截图使用模拟设备与合成监控画面。

---

## 桌面小组件：把设备和监控钉在桌面上

喜欢盯着的几块信息可以直接放到 Windows 桌面，贴在壁纸之上、普通窗口之下，不需要时窗口透明穿透，不挡桌面操作。

- **数据看板卡片**：首页数据看板里的温度、湿度、用电统计、用水统计四张卡都能点图钉固定到桌面，和首页看板共用同一份云端统计，自动刷新。
- **监控画面卡片**：任意摄像头（含分享给你的共享摄像头）都可以固定成桌面监控卡片，小/中/大三档尺寸都按 16:9 完整显示监控画面、不留黑边；卡片上的截图、录像、声音、对讲、云台、变焦按钮只在鼠标移入时出现，移出自动隐藏；支持在家庭内所有摄像头之间切换、重新连接和打开设备详情。
- **设备卡片**：设备右键菜单即可固定到桌面，点开仍是完整设备页；支持每屏独立的 6×4 或 8×6 栅格、四边留白、拖动、交换与三档尺寸。
- **多显示器**：按显示器独立开关和摆放，混合 DPI 下保持拖动预览连续，布局随账号保存。

完整说明见[桌面卡片指南](docs/DESKTOP_WIDGETS.md)。

---

## 还有这些

| 功能 | 说明 |
| --- | --- |
| **设备卡片** | 按家庭和房间浏览，卡片直接控制；可拖动排序，支持快捷项或读数的型号可放大卡片。 |
| **桌面卡片** | 按显示器独立启用，各自设置栅格、留白和布局。[桌面卡片指南](docs/DESKTOP_WIDGETS.md) |
| **智能家居 MCP** | 让兼容的 AI 助手查询读数、控制设备、启动场景，设备匹配与执行由米家云端处理。[MCP 接入说明](docs/MCP.md) |
| **共享设备** | 别人分享给你的单台设备与摄像头，和自家设备一起显示、统计、排序。 |

设备功能取决于型号、固件和账号权限，详见[设备适配与控件](docs/DEVICE_COVERAGE.md)与[平台支持与数据说明](docs/PLATFORMS.md)。

---

## 下载与安装

发布页提供 Windows x64 便携版：[最新 Release](https://github.com/chuYL666/MiHome-win/releases/latest)

1. 下载 `MiHome-win-*-便携版.zip`，**完整解压**到任意目录。
2. 运行目录里的 `mijia-desktop.exe`。
3. 用手机米家 App 扫码确认登录，再选择家庭。

包内附「更新MiHome-win.cmd」，把新包路径交给它就能一键换版，账号、布局和偏好都会保留。[应用内更新](docs/APP_UPDATES.md)

## 从源码运行

[![构建状态](https://github.com/chuYL666/MiHome-win/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/chuYL666/MiHome-win/actions/workflows/ci.yml)

客户端基于 Tauri 2、Rust 和 TypeScript。装好 Git、Node.js、Rust 及 [Tauri 系统依赖](https://v2.tauri.app/start/prerequisites/)后：

```bash
git clone https://github.com/chuYL666/MiHome-win.git
cd MiHome-win
npm ci
npm run tauri -- dev
```

Windows 上要编出可用的便携版（x86_64-pc-windows-gnu + MSYS2），有两个容易踩的坑：MSYS2 的 `bin` 必须排在 Rust 工具链目录**之前**，否则 `gcc` 会加载错的 `libgcc_s_seh-1.dll` 静默退出；`~/.rustup` 缺少 `toolchains` 时 `cargo.exe` 只是会联网同步的代理，会卡住不动。仓库里的 [`docs/cloud-setup`](docs/cloud-setup/README.md) 提供三个脚本，自动检查环境、安装依赖并编译：

```powershell
powershell -ExecutionPolicy Bypass -File .\docs\cloud-setup\1-check-env.ps1
```

## 反馈与许可

发现问题请到 [GitHub Issues](https://github.com/chuYL666/MiHome-win/issues) 提交版本号、系统版本和脱敏后的复现步骤，**不要附账号令牌、密钥或家庭画面**。

MiHome-win 是独立第三方客户端，与小米或米家无隶属关系。原创代码采用 [MIT 许可](LICENSE)。第三方素材、字体及依赖遵循各自许可，详见[第三方声明](docs/THIRD_PARTY_NOTICES.md)。
