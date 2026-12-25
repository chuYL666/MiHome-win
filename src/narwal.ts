import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';

/** 第三方智能 · 云鲸扫地机器人局域网接入（WebSocket 9002）。 */
export interface NarwalDevice {
  id: string; name: string; host: string; online: boolean;
  battery?: number | null; state: string; stateLabel: string; paused: boolean; charging: boolean;
  area?: number | null; elapsed?: number | null; error?: string | null;
}
export interface NarwalSnapshot { devices: NarwalDevice[]; error?: string | null; }
export type NarwalAction = 'start' | 'pause' | 'resume' | 'dock' | 'locate' | 'stop';

export const emptyNarwalSnapshot = (): NarwalSnapshot => ({devices: [], error: null});

function normalize(value: unknown): NarwalSnapshot {
  if (!value || typeof value !== 'object') return emptyNarwalSnapshot();
  const raw = value as Partial<NarwalSnapshot>;
  return {devices: Array.isArray(raw.devices) ? raw.devices : [], error: raw.error ?? null};
}

export async function narwalSnapshot(): Promise<NarwalSnapshot> {
  try { return normalize(await invoke('narwal_snapshot')); } catch { return emptyNarwalSnapshot(); }
}
export async function narwalRefresh(): Promise<NarwalSnapshot> {
  return normalize(await invoke('narwal_refresh'));
}
export async function narwalAdd(input: {host: string; name: string; port?: number}): Promise<NarwalSnapshot> {
  return normalize(await invoke('narwal_add', input));
}
export async function narwalRemove(id: string): Promise<NarwalSnapshot> {
  return normalize(await invoke('narwal_remove', {id}));
}
export async function narwalControl(id: string, action: NarwalAction): Promise<NarwalSnapshot> {
  return normalize(await invoke('narwal_control', {id, action}));
}
export async function listenNarwalChanged(changed: () => void): Promise<() => void> {
  return listen('narwal-changed', () => changed());
}