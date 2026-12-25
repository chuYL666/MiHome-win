import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';

/** 第三方智能 · 格力空调局域网直连。 */
export interface GreeDevice {
  id: string; name: string; host: string; online: boolean; power: boolean;
  mode: string; modeLabel: string; target?: number | null; current?: number | null; error?: string | null;
}
export interface GreeSnapshot { devices: GreeDevice[]; error?: string | null; }
export interface DiscoveredGree { host: string; port: number; name: string; mac: string; model: string; }

export const emptyGreeSnapshot = (): GreeSnapshot => ({devices: [], error: null});

function normalize(value: unknown): GreeSnapshot {
  if (!value || typeof value !== 'object') return emptyGreeSnapshot();
  const raw = value as Partial<GreeSnapshot>;
  return {devices: Array.isArray(raw.devices) ? raw.devices : [], error: raw.error ?? null};
}

export async function greeSnapshot(): Promise<GreeSnapshot> {
  try { return normalize(await invoke('gree_snapshot')); } catch { return emptyGreeSnapshot(); }
}
export async function greeRefresh(): Promise<GreeSnapshot> {
  return normalize(await invoke('gree_refresh'));
}
export async function greeDiscover(): Promise<DiscoveredGree[]> {
  const result = await invoke<DiscoveredGree[]>('gree_discover');
  return Array.isArray(result) ? result : [];
}
export async function greeAdd(input: {host: string; name: string; port?: number}): Promise<GreeSnapshot> {
  return normalize(await invoke('gree_add', input));
}
export async function greeRemove(id: string): Promise<GreeSnapshot> {
  return normalize(await invoke('gree_remove', {id}));
}
export async function greeControl(id: string, patch: {power?: boolean; mode?: string; target?: number}): Promise<GreeSnapshot> {
  return normalize(await invoke('gree_control', {id, ...patch}));
}
export async function listenGreeChanged(changed: () => void): Promise<() => void> {
  return listen('gree-changed', () => changed());
}