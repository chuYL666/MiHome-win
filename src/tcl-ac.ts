import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';

/** 第三方智能 · TCL 空调局域网直连（传统 UDP 协议）。 */
export interface TclAcDevice {
  id: string; name: string; host: string; online: boolean; power: boolean;
  mode: string; modeLabel: string; target?: number | null; current?: number | null; error?: string | null;
}
export interface TclAcSnapshot { devices: TclAcDevice[]; error?: string | null; }
export interface DiscoveredTclAc { host: string; port: number; name: string; mac: string; }

export const emptyTclAcSnapshot = (): TclAcSnapshot => ({devices: [], error: null});

function normalize(value: unknown): TclAcSnapshot {
  if (!value || typeof value !== 'object') return emptyTclAcSnapshot();
  const raw = value as Partial<TclAcSnapshot>;
  return {devices: Array.isArray(raw.devices) ? raw.devices : [], error: raw.error ?? null};
}

export async function tclAcSnapshot(): Promise<TclAcSnapshot> {
  try { return normalize(await invoke('tcl_ac_snapshot')); } catch { return emptyTclAcSnapshot(); }
}
export async function tclAcRefresh(): Promise<TclAcSnapshot> {
  return normalize(await invoke('tcl_ac_refresh'));
}
export async function tclAcDiscover(): Promise<DiscoveredTclAc[]> {
  const result = await invoke<DiscoveredTclAc[]>('tcl_ac_discover');
  return Array.isArray(result) ? result : [];
}
export async function tclAcAdd(input: {host: string; name: string; port?: number}): Promise<TclAcSnapshot> {
  return normalize(await invoke('tcl_ac_add', input));
}
export async function tclAcRemove(id: string): Promise<TclAcSnapshot> {
  return normalize(await invoke('tcl_ac_remove', {id}));
}
export async function tclAcControl(id: string, patch: {power?: boolean; mode?: string; target?: number}): Promise<TclAcSnapshot> {
  return normalize(await invoke('tcl_ac_control', {id, ...patch}));
}
export async function listenTclAcChanged(changed: () => void): Promise<() => void> {
  return listen('tcl-ac-changed', () => changed());
}