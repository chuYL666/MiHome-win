import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';

/** 第三方智能 · 松下电视（VIERA）局域网 SOAP 控制。 */
export interface PanasonicTvDevice {
  id: string; name: string; host: string; online: boolean; model: string;
  volume?: number | null; muted: boolean; mac: string; error?: string | null;
}
export interface PanasonicTvSnapshot { devices: PanasonicTvDevice[]; error?: string | null; }
export type PanasonicTvAction =
  | 'power' | 'on' | 'off' | 'volume_up' | 'volume_down' | 'mute' | 'set_volume'
  | 'home' | 'back' | 'up' | 'down' | 'left' | 'right' | 'ok' | 'menu' | 'play' | 'pause' | 'input';

export const emptyPanasonicTvSnapshot = (): PanasonicTvSnapshot => ({devices: [], error: null});

function normalize(value: unknown): PanasonicTvSnapshot {
  if (!value || typeof value !== 'object') return emptyPanasonicTvSnapshot();
  const raw = value as Partial<PanasonicTvSnapshot>;
  return {devices: Array.isArray(raw.devices) ? raw.devices : [], error: raw.error ?? null};
}

export async function panasonicTvSnapshot(): Promise<PanasonicTvSnapshot> {
  try { return normalize(await invoke('panasonic_tv_snapshot')); } catch { return emptyPanasonicTvSnapshot(); }
}
export async function panasonicTvRefresh(): Promise<PanasonicTvSnapshot> {
  return normalize(await invoke('panasonic_tv_refresh'));
}
export async function panasonicTvAdd(input: {host: string; name: string; port?: number}): Promise<PanasonicTvSnapshot> {
  return normalize(await invoke('panasonic_tv_add', input));
}
export async function panasonicTvRemove(id: string): Promise<PanasonicTvSnapshot> {
  return normalize(await invoke('panasonic_tv_remove', {id}));
}
export async function panasonicTvControl(id: string, action: PanasonicTvAction, value?: number): Promise<PanasonicTvSnapshot> {
  return normalize(await invoke('panasonic_tv_control', {id, action, value}));
}
export async function listenPanasonicTvChanged(changed: () => void): Promise<() => void> {
  return listen('panasonic-tv-changed', () => changed());
}