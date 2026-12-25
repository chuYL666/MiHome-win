import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';

/** 第三方智能 · 萤石 EZVIZ 云账号设备（Rust `ezviz.rs` 返回的结构）。 */
export interface EzvizDevice {
  id: string; name: string; category: string; categoryLabel: string;
  model: string; online: boolean; firmware: string;
}
export interface EzvizSnapshot {
  loggedIn: boolean; account?: string | null; connected: boolean; error?: string | null;
  devices: EzvizDevice[]; codeRequired: boolean;
}

export const emptyEzvizSnapshot = (): EzvizSnapshot => ({
  loggedIn: false, account: null, connected: false, error: null, devices: [], codeRequired: false,
});

function normalize(value: unknown): EzvizSnapshot {
  if (!value || typeof value !== 'object') return emptyEzvizSnapshot();
  const raw = value as Partial<EzvizSnapshot>;
  return {
    loggedIn: !!raw.loggedIn, account: raw.account ?? null, connected: !!raw.connected,
    error: raw.error ?? null, codeRequired: !!raw.codeRequired,
    devices: Array.isArray(raw.devices) ? raw.devices : [],
  };
}

export async function ezvizSnapshot(): Promise<EzvizSnapshot> {
  try { return normalize(await invoke('ezviz_snapshot')); } catch { return emptyEzvizSnapshot(); }
}
export async function ezvizLogin(account: string, password: string, code?: string): Promise<EzvizSnapshot> {
  return normalize(await invoke('ezviz_login', {account, password, code: code || null}));
}
export async function ezvizSendCode(): Promise<EzvizSnapshot> {
  return normalize(await invoke('ezviz_send_code'));
}
export async function ezvizLogout(): Promise<EzvizSnapshot> {
  return normalize(await invoke('ezviz_logout'));
}
export async function ezvizRefresh(): Promise<EzvizSnapshot> {
  return normalize(await invoke('ezviz_refresh'));
}
export async function listenEzvizChanged(changed: () => void): Promise<() => void> {
  return listen('ezviz-changed', () => changed());
}