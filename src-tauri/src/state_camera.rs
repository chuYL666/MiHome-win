use super::*;
impl AppState {
    /// Decode only bytes obtained by an existing GUI camera context. This does
    /// not open a device, fetch a URL or grant any control permission.
    pub(crate) async fn validate_camera_decoder(&self, home: &str, generation: u64, did: &str) -> Result<usize> {
        let scoped=self.monitor_camera_context(home,generation,did).await?;
        let owner=scoped.as_ref().unwrap_or(self);
        let (cloud,device)=owner.device(home,generation,did).await?;
        if !crate::camera::category_supported(&device){return Err(AppError::invalid("此设备不是摄像机。"));}
        Ok(Arc::as_ptr(&cloud) as usize)
    }
    pub async fn camera_auxiliary(
        &self,
        home_id: String,
        generation: u64,
        did: String,
    ) -> Result<crate::camera::auxiliary::Snapshot> {
        let (cloud, device) = self.device(&home_id, generation, &did).await?;
        if !crate::camera::category_supported(&device) {
            return Err(AppError::invalid("此设备不是摄像机。"));
        }
        let schema = self.specs.panel(&device).await?;
        let result = self
            .handle(
                &cloud,
                crate::camera::auxiliary::read(
                    &cloud,
                    &schema,
                    device.shared_read_only,
                    device.online,
                )
                .await,
            )
            .await?;
        self.device(&home_id, generation, &did).await?;
        Ok(result)
    }
    pub async fn change_camera_auxiliary(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        kind: crate::camera::auxiliary::Kind,
        active: bool,
        expected_active: bool,
    ) -> Result<crate::camera::auxiliary::Changed> {
        use crate::camera::auxiliary::{self, Kind, Prepared};
        let _guard = self.camera_power_write.lock().await;
        let (cloud, device) = self.device(&home_id, generation, &did).await?;
        if !crate::camera::category_supported(&device) {
            return Err(AppError::invalid("此设备不是摄像机。"));
        }
        let schema = self.specs.panel(&device).await?;
        // 先按描述符确认这项控制能不能写，不再先云端预读一次状态：
        // 警报响的时候摄像机读属性容易超时，旧流程会卡在读状态这一步直接报错，
        // 表现就是「打开了关不掉、点关闭没反应」。能力和可写性只取决于描述符与在线状态，
        // 实际结果交给写入后的读回确认。
        let local = auxiliary::snapshot(&schema, device.shared_read_only, device.online);
        let control = match kind {
            Kind::Alarm => &local.alarm,
            Kind::Light => &local.light,
        };
        if !control.supported || !control.writable {
            return Err(AppError::new(
                "unavailable",
                control.reason.as_deref().unwrap_or("尚未确认实际状态。"),
                true,
            ));
        }
        // expected_active 只用于前端表达「它以为现在是什么状态」；这里不再用它拒绝写入，
        // 避免状态刚变过或预读失败时把用户的关闭操作直接挡掉。
        let _ = expected_active;
        let Prepared::Property { siid, piid, value } = auxiliary::prepare(
            &schema,
            kind,
            active,
            device.shared_read_only,
            device.online,
        )?;
        self.inner
            .lock()
            .await
            .check_control(&home_id, generation, &schema)?;
        let sent = self
            .handle(
                &cloud,
                cloud
                    .write_panel_property(&schema, siid, piid, value.clone())
                    .await,
            )
            .await;
        if let Err(error) = sent {
            if !write_error_is_uncertain(&error) {
                return Err(error);
            }
        }
        let mut report = local;
        for round in 0..2 {
            for delay in crate::state::ui_control::delays(&[350, 800, 1500]) {
                tokio::time::sleep(Duration::from_millis(delay)).await;
                match self
                    .camera_auxiliary(home_id.clone(), generation, did.clone())
                    .await
                {
                    Ok(actual) => {
                        report = actual;
                        let current = match kind {
                            Kind::Alarm => &report.alarm,
                            Kind::Light => &report.light,
                        };
                        if current.active == Some(active) {
                            return Ok(auxiliary::Changed {
                                report,
                                confirmed: true,
                            });
                        }
                    }
                    Err(error)
                        if matches!(error.kind.as_str(), "authExpired" | "staleContext") =>
                    {
                        return Err(error)
                    }
                    Err(_) => {}
                }
            }
            if round == 0 {
                // 第一轮读回还没到目标状态：设备忙时可能丢掉一次写入，再补发一次同样的命令。
                let retry = self
                    .handle(
                        &cloud,
                        cloud
                            .write_panel_property(&schema, siid, piid, value.clone())
                            .await,
                    )
                    .await;
                if let Err(error) = retry {
                    if !write_error_is_uncertain(&error) {
                        return Err(error);
                    }
                }
            }
        }
        self.inner
            .lock()
            .await
            .check_control(&home_id, generation, &schema)?;
        Ok(auxiliary::Changed {
            report,
            confirmed: false,
        })
    }
    pub async fn camera_power(
        &self,
        home_id: String,
        generation: u64,
        did: String,
    ) -> Result<crate::camera::power::Snapshot> {
        let (cloud, device) = self.device(&home_id, generation, &did).await?;
        if !crate::camera::category_supported(&device) {
            return Err(AppError::invalid("此设备不是摄像机。"));
        }
        let schema = self.specs.panel(&device).await?;
        let result = if let Some(p) =
            crate::camera::power::binding(&schema).filter(|_| device.online)
        {
            let mut actual = self
                .read_property_panel(&cloud, &home_id, generation, &schema, p.siid, p.piid)
                .await?;
            let mut state = crate::camera::power::snapshot(&actual, device.shared_read_only, true);
            if state.awake == Some(false) {
                actual = self
                    .read_property_panel(&cloud, &home_id, generation, &schema, p.siid, p.piid)
                    .await?;
                state = crate::camera::power::snapshot(&actual, device.shared_read_only, true);
            }
            if state.awake.is_none() {
                return Err(AppError::new(
                    "cameraStateUnknown",
                    "暂时无法读取摄像机休眠状态。",
                    true,
                ));
            }
            state
        } else {
            crate::camera::power::snapshot(&schema, device.shared_read_only, device.online)
        };
        self.device(&home_id, generation, &did).await?;
        Ok(result)
    }
    pub async fn change_camera_power(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        awake: bool,
        expected_awake: bool,
    ) -> Result<crate::camera::power::Changed> {
        let _guard = self.camera_power_write.lock().await;
        let state = self
            .camera_power(home_id.clone(), generation, did.clone())
            .await?;
        if !state.writable {
            return Err(AppError::new(
                "permissionDenied",
                state
                    .reason
                    .unwrap_or_else(|| "此设备不可控制休眠。".into()),
                false,
            ));
        }
        if state.awake == Some(awake) && !ui_control::dispatch_only() {
            self.monitors
                .power_changed(&home_id, generation, &did, awake)?;
            return Ok(crate::camera::power::Changed {
                report: state,
                confirmed: true,
            });
        }
        if state.awake != Some(expected_awake) && !ui_control::dispatch_only() {
            return Err(AppError::new(
                "stateChanged",
                "摄像机状态已经改变，请重新选择。",
                true,
            ));
        }
        let (_, device) = self.device(&home_id, generation, &did).await?;
        let schema = self.specs.panel(&device).await?;
        let p = crate::camera::power::binding(&schema)
            .ok_or_else(|| AppError::invalid("未找到摄像机休眠属性。"))?;
        let result = self
            .set_property(
                home_id.clone(),
                generation,
                did.clone(),
                p.siid,
                p.piid,
                Value::Bool(awake),
            )
            .await?;
        let report =
            crate::camera::power::snapshot(&result.panel, device.shared_read_only, device.online);
        if result.verified {
            self.monitors
                .power_changed(&home_id, generation, &did, awake)?;
        }
        Ok(crate::camera::power::Changed {
            report,
            confirmed: result.verified,
        })
    }
    pub(crate) async fn validate_cloud_media_event(
        &self,
        home: &str,
        generation: u64,
        did: &str,
        date: &str,
        id: &str,
    ) -> Result<()> {
        let (cloud, device) = self.device(home, generation, did).await?;
        crate::camera::events::record(&cloud, &device, date, id).await?;
        self.device(home, generation, did).await?;
        Ok(())
    }
    pub async fn camera_cloud_save(
        &self,
        home: String,
        generation: u64,
        did: String,
        date: String,
        id: String,
        destination: std::path::PathBuf,
    ) -> Result<crate::camera::saved_media::SavedMedia> {
        let (cloud, device) = self.device(&home, generation, &did).await?;
        let segments = self.handle(&cloud, crate::camera::cloud_media::download(&cloud, &device, &date, &id).await).await?;
        self.check_cloud_video_context(&home, generation, &did, &cloud, &device).await?;
        let exports = self.camera_exports.clone();
        tokio::task::spawn_blocking(move || exports.cloud_recording_stream(
            &home, generation, &did, &destination,
            |write| crate::camera::cloud_mp4::join_to(segments, write),
        )).await.map_err(|_| AppError::protocol())?
    }
    pub async fn camera_care_video(
        &self,
        owner: String,
        home_id: String,
        generation: u64,
        did: String,
        date: String,
        event_id: String,
    ) -> Result<crate::camera::cloud_media::Video> {
        let (cloud, device) = self.device(&home_id, generation, &did).await?;
        let manifest = self
            .handle(
                &cloud,
                crate::camera::cloud_media::prepare(&cloud, &device, &date, &event_id).await,
            )
            .await?;
        self.check_cloud_video_context(&home_id, generation, &did, &cloud, &device).await?;
        self.cloud_playbacks.open(owner, home_id, generation, device.control_did().to_owned(), cloud, manifest)
    }
    pub async fn camera_care_video_part(
        &self, owner: &str, home: &str, generation: u64, did: &str, session: &str,
        index: usize, prefetch: bool, sequence: u32,
    ) -> Result<Vec<u8>> {
        let (cloud, device) = self.device(home, generation, did).await?;
        let playback = self.cloud_playbacks.get(session, owner, home, generation, &device, &cloud)?;
        let data = self.handle(&cloud, playback.part(&device, index, prefetch, sequence).await).await?;
        self.check_cloud_video_context(home, generation, did, &cloud, &device).await?;
        self.cloud_playbacks.get(session, owner, home, generation, &device, &cloud)?;
        Ok(data)
    }
    async fn check_cloud_video_context(
        &self, home: &str, generation: u64, did: &str, cloud: &Arc<Cloud>, device: &Device,
    ) -> Result<()> {
        let (current, selected) = self.device(home, generation, did).await?;
        if !Arc::ptr_eq(cloud, &current) || selected.control_did() != device.control_did() {
            return Err(AppError::stale());
        }
        Ok(())
    }
    pub async fn camera_care_thumbnail(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        date: String,
        event_id: String,
    ) -> Result<String> {
        use base64::Engine;
        let (cloud, device) = self.device(&home_id, generation, &did).await?;
        let bytes = self
            .handle(
                &cloud,
                crate::camera::cloud_media::thumbnail(&cloud, &device, &date, &event_id).await,
            )
            .await?;
        let (current, selected) = self.device(&home_id, generation, &did).await?;
        if !Arc::ptr_eq(&cloud, &current) || selected.control_did() != device.control_did() {
            return Err(AppError::stale());
        }
        let mime = if bytes.starts_with(&[255, 216, 255]) {
            "image/jpeg"
        } else if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            "image/png"
        } else {
            return Err(AppError::protocol());
        };
        Ok(format!(
            "data:{mime};base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))
    }
    pub async fn doorbell_cloud(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        date: String,
    ) -> Result<crate::camera::doorbell_cloud::Report> {
        let (cloud, device) = self.device(&home_id, generation, &did).await?;
        crate::camera::doorbell_cloud::validate_device(&device)?;
        // Cloud history remains readable while this battery device is asleep;
        // no live session or wakeup is requested by this path.
        let report = self
            .handle(
                &cloud,
                crate::camera::doorbell_cloud::read_report(&cloud, &device, &date).await,
            )
            .await?;
        let (current, selected) = self.device(&home_id, generation, &did).await?;
        if !Arc::ptr_eq(&cloud, &current)
            || selected.model != device.model
            || selected.control_did() != device.control_did()
        {
            return Err(AppError::stale());
        }
        Ok(report)
    }
    pub(crate) async fn validate_camera_media_session(
        &self,
        home_id: &str,
        generation: u64,
        did: &str,
        session_id: &str,
    ) -> Result<()> {
        self.device(home_id, generation, did).await?;
        self.cameras.owns(home_id, generation, did, session_id)
    }
    pub async fn camera_care(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        date: String,
    ) -> Result<crate::camera::events::CareReport> {
        let (cloud, device) = self.device(&home_id, generation, &did).await?;
        if !crate::camera::profiles::care(&device.model) {
            return Err(AppError::invalid("此型号的看家助手云端协议尚未核实。"));
        }
        let report = self
            .handle(
                &cloud,
                crate::camera::events::read_report(&cloud, &device, &date).await,
            )
            .await?;
        self.inner.lock().await.check(&home_id, generation)?;
        Ok(report)
    }
    pub async fn finish_camera_sessions(&self) {
        let _ = self.close_camera_sessions().await;
    }
    pub(crate) async fn close_camera_sessions(&self) -> Result<()> {
        self.cloud_playbacks.clear();
        let mut done = self.monitors.stop_all();
        self.cameras.stop_all_request();
        done.extend(self.cameras.pending_stops());
        if !done.is_empty() {
            for _ in 0..100 {
                if done
                    .iter()
                    .all(|d| d.load(std::sync::atomic::Ordering::Acquire))
                {
                    return Ok(());
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        }
        if done
            .iter()
            .any(|d| !d.load(std::sync::atomic::Ordering::Acquire))
        {
            return Err(AppError::new(
                "videoStopping",
                "视频连接尚未完成关闭，请稍后重试。",
                true,
            ));
        }
        Ok(())
    }
    pub async fn camera_features(
        &self,
        home_id: String,
        generation: u64,
        did: String,
    ) -> Result<crate::camera::media_control::Features> {
        let (_, device) = self.device(&home_id, generation, &did).await?;
        if !crate::camera::category_supported(&device) {
            return Err(AppError::invalid("此设备没有视频能力。"));
        }
        Ok(crate::camera::media_control::device_features(&device))
    }
    /// Write the camera's zoom ratio through the standard MIoT property (6.23).
    /// Detail pages and monitor tiles share this path; `self` must be the state that
    /// owns `device` so member-home (shared) cameras validate against their own scope.
    /// 面板里是否存在标准 MIoT 变焦属性 6.23（zoom-ratio，10–90）。
    /// CW700S 等机型有，cw701 等机型没有，只能走 MISS 0x212。
    pub(crate) async fn zoom_supported_by_panel(&self, device: &Device) -> Result<bool> {
        let schema = self.specs.panel(device).await?;
        Ok(schema
            .services
            .iter()
            .any(|s| s.siid == 6 && s.properties.iter().any(|p| p.piid == 23)))
    }
    pub(crate) async fn apply_camera_zoom(
        &self,
        home_id: &str,
        generation: u64,
        cloud: &Arc<Cloud>,
        device: &Device,
        value: f64,
    ) -> Result<crate::camera::media_control::Reply> {
        if device.shared_read_only {
            return Err(AppError::invalid("此共享设备仅有读取权限。"));
        }
        if !crate::camera::media_control::device_features(device).zoom {
            return Err(AppError::invalid("此型号不支持变焦。"));
        }
        if !value.is_finite() {
            return Err(AppError::invalid("无效变焦倍率。"));
        }
        let tenths = ((value.clamp(1.0, 9.0)) * 10.0).round() as i64;
        let schema = self.specs.panel(device).await?;
        self.inner
            .lock()
            .await
            .check_control(home_id, generation, &schema)?;
        self.handle(
            cloud,
            cloud
                .write_panel_property(&schema, 6, 23, serde_json::json!(tenths))
                .await,
        )
        .await?;
        self.inner.lock().await.check(home_id, generation)?;
        Ok(crate::camera::media_control::Reply {
            state: "zoomed",
            ..crate::camera::media_control::Reply::default()
        })
    }
    pub async fn camera_command(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        session_id: String,
        operation: crate::camera::media_control::Operation,
        destination: Option<std::path::PathBuf>,
    ) -> Result<crate::camera::media_control::Reply> {
        let (cloud, device) = self.device(&home_id, generation, &did).await?;
        if device.shared_read_only
            && matches!(
                operation,
                crate::camera::media_control::Operation::Talk { enabled: true }
                    | crate::camera::media_control::Operation::Ptz { .. }
                    | crate::camera::media_control::Operation::Zoom { .. }
            )
        {
            return Err(AppError::invalid("此共享设备仅有读取权限。"));
        }
        // 面板有 6.23（zoom-ratio，10–90 对应 1×–9×）的机型走 MIoT 属性；
        // 没有该属性的机型（cw701）走 MISS 0x212，交给摄像头会话发送。
        if let crate::camera::media_control::Operation::Zoom { value } = operation {
            if self.zoom_supported_by_panel(&device).await? {
                return self
                    .apply_camera_zoom(&home_id, generation, &cloud, &device, value)
                    .await;
            }
        }
        let recording = destination.map(|path| crate::camera::media_control::RecordSettings {
            path,
            home: home_id.clone(),
            generation,
            did: did.clone(),
            exports: self.camera_exports.clone(),
        });
        let reply = self
            .cameras
            .command(
                &home_id,
                generation,
                &did,
                &session_id,
                operation,
                recording,
            )
            .await?;
        self.inner.lock().await.check(&home_id, generation)?;
        Ok(reply)
    }
    pub async fn camera_probe(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        cmd: u32,
        payload: String,
    ) -> Result<crate::camera::media_control::Reply> {
        let session_id = self.cameras.active_id(&home_id, generation, &did)?;
        let reply = self
            .cameras
            .command(
                &home_id,
                generation,
                &did,
                &session_id,
                crate::camera::media_control::Operation::Probe { cmd, payload },
                None,
            )
            .await?;
        self.inner.lock().await.check(&home_id, generation)?;
        Ok(reply)
    }
    pub async fn camera_microphone(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        session_id: String,
        packet: String,
    ) -> Result<()> {
        use base64::Engine;
        let (_, device) = self.device(&home_id, generation, &did).await?;
        self.cameras.owns(&home_id, generation, &did, &session_id)?;
        if !crate::camera::media_control::device_features(&device).talk {
            return Err(AppError::invalid("此设备没有可用的对讲发送权限或协议。"));
        }
        if packet.len() > 1700 {
            return Err(AppError::invalid("麦克风音频包过大。"));
        }
        let packet = base64::engine::general_purpose::STANDARD
            .decode(packet)
            .map_err(|_| AppError::invalid("麦克风音频包无效。"))?;
        self.cameras
            .command(
                &home_id,
                generation,
                &did,
                &session_id,
                crate::camera::media_control::Operation::Microphone { packet },
                None,
            )
            .await
            .map(|_| ())
    }
    pub async fn camera_screenshot(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        session_id: String,
        png: String,
        destination: std::path::PathBuf,
    ) -> Result<crate::camera::saved_media::SavedMedia> {
        use base64::Engine;
        self.device(&home_id, generation, &did).await?;
        self.cameras.owns(&home_id, generation, &did, &session_id)?;
        if png.len() > 44 * 1024 * 1024 {
            return Err(AppError::invalid("截图数据过大。"));
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(png)
            .map_err(|_| AppError::invalid("截图数据无效。"))?;
        self.camera_exports
            .screenshot(&home_id, generation, &did, &destination, &bytes)
    }
    pub async fn camera_media_folder(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        export_id: String,
    ) -> Result<()> {
        self.device(&home_id, generation, &did).await?;
        let directory = self
            .camera_exports
            .folder(&home_id, generation, &did, &export_id)?;
        crate::platform_paths::open_directory(&directory)
    }
    pub fn stop_camera_sessions(&self) {
        self.cloud_playbacks.clear();
        self.monitors.clear_hints();
        self.cameras.stop_all();
        self.monitors.stop_all();
    }
    pub async fn start_camera(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        quality: Option<String>,
    ) -> Result<String> {
        let _lifecycle = self.camera_lifecycle.lock().await;
        let (cloud, device) = self.device(&home_id, generation, &did).await?;
        self.close_camera_sessions().await?;
        let panel = self.specs.panel(&device).await?;
        if crate::camera::power::binding(&panel).is_some()
            && crate::camera::power::read(&cloud, &panel, device.shared_read_only, device.online)
                .await?
                .awake
                == Some(false)
        {
            return Err(AppError::new("cameraOff", "摄像机休眠中", false));
        }
        let ticket = self.cameras.begin();
        let home = {
            let inner = self.inner.lock().await;
            inner
                .homes
                .iter()
                .find(|h| h.id == home_id)
                .cloned()
                .or_else(|| {
                    // 单台共享设备的施主家庭不在真实家庭列表里，只有 `shared:<uid>`
                    // 这个虚拟 id。为视频协商补一个等价的家庭描述，否则单独打开
                    // 会在协商成功后被这里判成「设备信息已更新」。
                    home_id.strip_prefix("shared:").map(|owner| Home {
                        id: home_id.clone(),
                        name: "共享设备".into(),
                        owner_id: owner.to_owned(),
                        rooms: Vec::new(),
                        shared: true,
                        room_devices: std::collections::HashMap::new(),
                    })
                })
                .ok_or_else(AppError::stale)?
        };
        let mut config = self
            .handle(
                &cloud,
                crate::camera::negotiate(&cloud, &home, &device).await,
            )
            .await?;
        config.select_quality(quality.as_deref().unwrap_or("auto"))?;
        // Hold the identity lock through session registration; a family switch
        // or logout cannot leave a just-negotiated stream behind.
        let inner = self.inner.lock().await;
        inner.check(&home_id, generation)?;
        // 共享摄像头不在当前家庭的 devices 里，走 find_device 才能找到它；
        // 否则刚协商好的会话会被这里的家庭列表校验误判成过期。
        if !inner.cloud.as_ref().is_some_and(|c| Arc::ptr_eq(c, &cloud))
            || !inner
                .find_device(&did)
                .is_some_and(|d| d.model == device.model && d.online)
        {
            return Err(AppError::stale());
        }
        self.cameras
            .start_reserved(home_id, generation, did, config, ticket)
    }
    pub async fn read_camera(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        session_id: String,
    ) -> Result<Vec<crate::camera::Event>> {
        let inner = self.inner.lock().await;
        inner.check(&home_id, generation)?;
        // 共享摄像头不在当前家庭的 devices 里，find_device 才会落到账号级共享设备；
        // 否则单独打开时视频已经连上，读帧却报「设备信息已更新」。
        if !inner
            .find_device(&did)
            .is_some_and(|d| crate::camera::category_supported(&d))
        {
            return Err(AppError::stale());
        }
        self.cameras.read(&home_id, generation, &did, &session_id)
    }
    pub async fn stop_camera(
        &self,
        home_id: String,
        generation: u64,
        did: String,
        session_id: String,
    ) -> Result<()> {
        // A stale viewer may stop only its own opaque session, never the newer one.
        let _lifecycle = self.camera_lifecycle.lock().await;
        if let Some(done) = self
            .cameras
            .stop_request(&home_id, generation, &did, &session_id)?
        {
            for _ in 0..100 {
                if done.load(std::sync::atomic::Ordering::Acquire) {
                    return Ok(());
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            return Err(AppError::new(
                "videoStopping",
                "视频连接尚未完成关闭，请返回后重试。",
                true,
            ));
        }
        Ok(())
    }
}
