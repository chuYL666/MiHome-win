import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';

/** 第三方智能 · 大金空调局域网直连。 */
export interface DaikinDevice {
  id: string; name: string; host: string; online: boolean; power: boolean;
  mode: string; modeLabel: string; target?: number | null; current?: number | null; error?: string | null;
}
export interface DaikinSnapshot { devices: DaikinDevice[]; error?: string | null; }
export interface DiscoveredDaikin { host: string; port: number; name: string; mac: string; }

export const emptyDaikinSnapshot = (): DaikinSnapshot => ({devices: [], error: null});

function normalize(value: unknown): DaikinSnapshot {
  if (!value || typeof value !== 'object') return emptyDaikinSnapshot();
  const raw = value as Partial<DaikinSnapshot>;
  return {devices: Array.isArray(raw.devices) ? raw.devices : [], error: raw.error ?? null};
}

export async function daikinSnapshot(): Promise<DaikinSnapshot> {
  try { return normalize(await invoke('daikin_snapshot')); } catch { return emptyDaikinSnapshot(); }
}
export async function daikinRefresh(): Promise<DaikinSnapshot> {
  return normalize(await invoke('daikin_refresh'));
}
export async function daikinDiscover(): Promise<DiscoveredDaikin[]> {
  const result = await invoke<DiscoveredDaikin[]>('daikin_discover');
  return Array.isArray(result) ? result : [];
}
export async function daikinAdd(input: {host: string; name: string; port?: number}): Promise<DaikinSnapshot> {
  return normalize(await invoke('daikin_add', input));
}
export async function daikinRemove(id: string): Promise<DaikinSnapshot> {
  return normalize(await invoke('daikin_remove', {id}));
}
export async function daikinControl(id: string, patch: {power?: boolean; mode?: string; target?: number}): Promise<DaikinSnapshot> {
  return normalize(await invoke('daikin_control', {id, ...patch}));
}
export async function listenDaikinChanged(changed: () => void): Promise<() => void> {
  return listen('daikin-changed', () => changed());
}