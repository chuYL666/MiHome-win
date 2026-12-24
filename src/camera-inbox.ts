import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';

/**
 * 消息中心（标题栏铃铛）里的摄像头报警记录。数据由 Rust 后台轮询写入并落盘，
 * 前端只负责读取、标已读、删除，以及点开某条后跳到对应录像。
 */
export interface CameraInboxItem {
  id: string;
  did: string;
  name: string;
  homeId: string;
  date: string;
  eventId: string;
  kind: string;
  /** 报警事件发生时间（秒）。 */
  time: number;
  read: boolean;
  recordedAt: number;
}

function items(value: unknown): CameraInboxItem[] {
  return Array.isArray(value) ? value.filter((item): item is CameraInboxItem => !!item && typeof item === 'object' && typeof (item as CameraInboxItem).id === 'string') : [];
}

/** 读取当前全部消息（新的在前）。 */
export async function listCameraInbox(): Promise<CameraInboxItem[]> {
  try { return items(await invoke('camera_alert_inbox_list')); } catch { return []; }
}

/** 标记已读：ids 传空数组表示全部已读。 */
export async function markCameraInboxRead(ids: string[] = []): Promise<CameraInboxItem[]> {
  try { return items(await invoke('camera_alert_inbox_mark_read', {ids})); } catch { return []; }
}

export async function dismissCameraInbox(ids: string[]): Promise<CameraInboxItem[]> {
  try { return items(await invoke('camera_alert_inbox_dismiss', {ids})); } catch { return []; }
}

export async function clearCameraInbox(): Promise<CameraInboxItem[]> {
  try { return items(await invoke('camera_alert_inbox_clear')); } catch { return []; }
}

/** 订阅收件箱变化（新报警、已读、删除都会推全量列表）。 */
export async function listenCameraInbox(update: (items: CameraInboxItem[]) => void): Promise<() => void> {
  return listen<unknown>('camera-alert-inbox', event => { update(items(event.payload)); });
}

/** 报警消息的时间文案：看家和看家告警一致，统一按北京时间显示。 */
export function inboxClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  return new Date(seconds * 1000).toLocaleTimeString('zh-CN', {timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hour12: false});
}

export function inboxDay(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  return new Date(seconds * 1000).toLocaleDateString('zh-CN', {timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit'});
}