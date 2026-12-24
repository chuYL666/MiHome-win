import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';

/** 第三方智能 · 海尔智家设备模型（Rust `haier.rs` 返回的结构）。 */
export interface HaierOption { value: unknown; label: string; }
export interface HaierAttribute {
  name: string; desc: string; value: unknown; readable: boolean; writable: boolean;
  kind: 'switch' | 'number' | 'select' | 'button' | 'sensor' | 'other';
  min?: number | null; max?: number | null; step?: number | null;
  options: HaierOption[];
}
export interface HaierDevice {
  id: string; name: string; productName: string; productCode: string; deviceType: string;
  online: boolean; attributes: HaierAttribute[];
}
export interface HaierSnapshot {
  loggedIn: boolean; phone?: string | null; connected: boolean; error?: string | null; devices: HaierDevice[];
}

export const emptyHaierSnapshot = (): HaierSnapshot => ({loggedIn: false, phone: null, connected: false, error: null, devices: []});

function normalize(value: unknown): HaierSnapshot {
  if (!value || typeof value !== 'object') return emptyHaierSnapshot();
  const raw = value as Partial<HaierSnapshot>;
  return {
    loggedIn: !!raw.loggedIn, phone: raw.phone ?? null, connected: !!raw.connected, error: raw.error ?? null,
    devices: Array.isArray(raw.devices) ? raw.devices.map(device => ({...device, attributes: Array.isArray(device.attributes) ? device.attributes : []})) : [],
  };
}

export async function haierSnapshot(): Promise<HaierSnapshot> {
  try { return normalize(await invoke('haier_snapshot')); } catch { return emptyHaierSnapshot(); }
}
export async function haierLogin(phone: string, password: string): Promise<HaierSnapshot> {
  return normalize(await invoke('haier_login', {phone, password}));
}
export async function haierLogout(): Promise<HaierSnapshot> {
  return normalize(await invoke('haier_logout'));
}
export async function haierRefresh(): Promise<HaierSnapshot> {
  return normalize(await invoke('haier_refresh'));
}
export async function haierSet(deviceId: string, values: Record<string, unknown>): Promise<void> {
  await invoke('haier_set', {deviceId, values});
}
/** 后端设备状态/网关连接变化时触发（无载荷，调用方重新取快照）。 */
export async function listenHaierChanged(changed: () => void): Promise<() => void> {
  return listen('haier-changed', () => changed());
}

/** 属性当前值是否算「开」：海尔返回的布尔可能是 true/false 或 "true"/"false"。 */
export function haierSwitchOn(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  return ['true', '1', 'on'].includes(String(value ?? '').trim().toLowerCase());
}

/** 把属性值显示成文字：枚举值翻译成中文描述。 */
export function haierValueText(attribute: HaierAttribute): string {
  const value = attribute.value;
  if (attribute.options.length) {
    const hit = attribute.options.find(option => String(option.value) === String(value));
    if (hit) return hit.label;
  }
  if (typeof value === 'boolean') return value ? '开' : '关';
  if (attribute.kind === 'switch') return haierSwitchOn(value) ? '开' : '关';
  if (value === null || value === undefined || value === '') return '--';
  return String(value);
}