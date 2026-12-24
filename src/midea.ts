import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';

/** 第三方智能 · 美的美居设备模型（Rust `midea.rs` 返回的结构）。 */
export interface MideaOption { value: string; label: string; }
export interface MideaControl {
  name: string; label: string; kind: 'switch' | 'select' | 'number';
  value?: unknown; on?: boolean;
  options?: MideaOption[];
  min?: number | null; max?: number | null; step?: number | null;
}
export interface MideaReading { name: string; label: string; value: string; }
export interface MideaDevice {
  id: string; name: string; model: string; sn8?: string; kind: string;
  host?: string | null; online: boolean; supported: boolean;
  controls: MideaControl[]; readings: MideaReading[]; error?: string | null;
}
export interface MideaSnapshot {
  loggedIn: boolean; username?: string | null; error?: string | null; devices: MideaDevice[];
}

export const emptyMideaSnapshot = (): MideaSnapshot => ({loggedIn: false, username: null, error: null, devices: []});

function normalize(value: unknown): MideaSnapshot {
  if (!value || typeof value !== 'object') return emptyMideaSnapshot();
  const raw = value as Partial<MideaSnapshot>;
  return {
    loggedIn: !!raw.loggedIn, username: raw.username ?? null, error: raw.error ?? null,
    devices: Array.isArray(raw.devices) ? raw.devices.map(device => ({
      ...device,
      controls: Array.isArray(device.controls) ? device.controls : [],
      readings: Array.isArray(device.readings) ? device.readings : [],
    })) : [],
  };
}

export async function mideaSnapshot(): Promise<MideaSnapshot> {
  try { return normalize(await invoke('midea_snapshot')); } catch { return emptyMideaSnapshot(); }
}
export async function mideaLogin(username: string, password: string): Promise<MideaSnapshot> {
  return normalize(await invoke('midea_login', {username, password}));
}
export async function mideaLogout(): Promise<MideaSnapshot> {
  return normalize(await invoke('midea_logout'));
}
export async function mideaRefresh(): Promise<MideaSnapshot> {
  return normalize(await invoke('midea_refresh'));
}
export async function mideaSet(deviceId: string, values: Record<string, unknown>): Promise<MideaSnapshot | void> {
  const result = await invoke('midea_set', {deviceId, values});
  return result === undefined ? undefined : normalize(result);
}
/** 后端设备状态变化时触发（无载荷，调用方重新取快照）。 */
export async function listenMideaChanged(changed: () => void): Promise<() => void> {
  return listen('midea-changed', () => changed());
}