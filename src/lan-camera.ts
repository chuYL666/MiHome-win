import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';

/** 第三方智能 · 萤石/海康局域网摄像头（RTSP / ONVIF）。 */
export interface LanCamera {
  id: string; name: string; host: string; port: number; username: string;
  streamPath: string; vendor: string; online: boolean; status: string;
}
export interface LanCameraSnapshot { cameras: LanCamera[]; error?: string | null; }
export interface DiscoveredCamera { xaddr: string; host: string; port: number; name: string; }

export const emptyLanCameraSnapshot = (): LanCameraSnapshot => ({cameras: [], error: null});

function normalize(value: unknown): LanCameraSnapshot {
  if (!value || typeof value !== 'object') return emptyLanCameraSnapshot();
  const raw = value as Partial<LanCameraSnapshot>;
  return {cameras: Array.isArray(raw.cameras) ? raw.cameras : [], error: raw.error ?? null};
}

export async function lanCameraSnapshot(): Promise<LanCameraSnapshot> {
  try { return normalize(await invoke('lan_camera_snapshot')); } catch { return emptyLanCameraSnapshot(); }
}
export async function lanCameraSave(input: {
  id?: string; name: string; host: string; port: number; username: string; password: string; streamPath: string; vendor: string;
}): Promise<LanCameraSnapshot> {
  return normalize(await invoke('lan_camera_save', input));
}
export async function lanCameraRemove(id: string): Promise<LanCameraSnapshot> {
  return normalize(await invoke('lan_camera_remove', {id}));
}
export async function lanCameraProbe(id: string): Promise<LanCameraSnapshot> {
  return normalize(await invoke('lan_camera_probe', {id}));
}
export async function lanCameraDiscover(): Promise<DiscoveredCamera[]> {
  const result = await invoke<DiscoveredCamera[]>('lan_camera_discover');
  return Array.isArray(result) ? result : [];
}
export async function listenLanCameraChanged(changed: () => void): Promise<() => void> {
  return listen('lan-camera-changed', () => changed());
}