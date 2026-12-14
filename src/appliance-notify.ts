import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import type {ApplianceAlert, ApplianceAlertKind} from './appliance-alerts';
import type {CameraAlertDuration} from './camera-alerts';

/**
 * 洗衣机 / 电饭锅完成气泡：同样走 Windows 系统通知，由 Rust 的
 * appliance_alert_notify 发 toast 并把点击回传挂上去。
 */

function bodyOf(kind: ApplianceAlertKind, keepingWarm: boolean): string {
  if (kind === 'laundry') return '洗涤已完成 · 点击查看设备';
  return keepingWarm ? '烹饪已完成，已进入保温 · 点击查看设备' : '烹饪已完成 · 点击查看设备';
}

/** 弹一个家电完成气泡。系统不允许通知时安静跳过，不打扰用户。 */
export async function notifyApplianceAlert(alert: ApplianceAlert, duration: CameraAlertDuration = 7): Promise<void> {
  await invoke('appliance_alert_notify', {
    title: `${alert.name} 工作完成`,
    body: bodyOf(alert.kind, alert.keepingWarm),
    did: alert.did,
    duration,
  });
}

interface ApplianceAlertClick {
  did: string;
}

/** 监听气泡点击：打开对应设备页。监听要一直挂着，通知中心里的旧气泡也能点回来。 */
export async function listenApplianceAlertClicks(open: (did: string) => void): Promise<() => void> {
  return listen<ApplianceAlertClick>('appliance-alert-click', (event) => {
    const {did} = (event.payload ?? {}) as Partial<ApplianceAlertClick>;
    if (typeof did === 'string' && did) open(did);
  });
}
