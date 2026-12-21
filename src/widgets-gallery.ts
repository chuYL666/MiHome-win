/**
 * 桌面小组件面板（独立窗口）。
 *
 * 托盘里点「桌面小组件」直接弹这一个面板，不经过主界面，所以它自己把三件事办齐：
 * 读固定状态、读当前家庭的摄像头清单、做固定与取消固定。这些后端命令本来就在，
 * 面板只负责把它们接到同一套 `openWidgetGallery` 界面上。
 */
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import './widgets-gallery.css';
import { openWidgetGallery } from './ui/widget-gallery';
import { desktopWidgets, type WidgetSupport } from './desktop-widgets';
import type { Device } from './types';
import { monitorEligible } from './monitor';

interface GalleryCatalog { homeId: string; generation: number; devices: Device[] }

const EMPTY: WidgetSupport = { supported: false, reason: null, pins: [] };
const win = getCurrentWindow();
let support: WidgetSupport = EMPTY;
let catalog: GalleryCatalog | null = null;

async function load(): Promise<void> {
  try {
    support = await desktopWidgets.support();
  } catch {
    support = { supported: false, reason: '读取桌面组件状态失败，请先在主界面登录，再回到托盘打开这个面板。', pins: [] };
  }
  try {
    catalog = await invoke<GalleryCatalog>('widget_gallery_catalog');
  } catch {
    catalog = null;
    if (support.supported) {
      support = { ...support, supported: false, reason: '还没读到这台电脑的家庭设备清单，请先在主界面登录并选好家庭，再回来固定组件。' };
    }
  }
}

/** 面板里的摄像头下拉和主界面同一套筛选：能出画面的机型，离线也留着。 */
function cameras(): { did: string; name: string; roomName?: string; online?: boolean }[] {
  return (catalog?.devices ?? [])
    .filter(device => monitorEligible(device))
    .map(device => ({ did: device.did, name: device.name, roomName: device.roomName, online: device.online }));
}

function mount(): void {
  if (document.querySelector('dialog.widget-gallery')) return;
  openWidgetGallery({
    support: () => support,
    homeId: () => catalog?.homeId,
    cameras,
    deviceName: did => catalog?.devices.find(device => device.did === did)?.name ?? did.slice(-6),
    addData: async kind => {
      if (!catalog) return;
      await desktopWidgets.pinData(catalog.homeId, catalog.generation, kind);
      await load();
    },
    addMonitor: async did => {
      if (!catalog) return;
      await desktopWidgets.pinMonitor(catalog.homeId, catalog.generation, did);
      await load();
    },
    removePin: async id => {
      await desktopWidgets.unpin(id);
      await load();
    },
    // 面板关掉只收起这个窗口：下次从托盘再进来直接重画，不用重新启动。
    close: () => { void invoke('hide_widgets_gallery').catch(() => win.hide()); },
  });
  // 标题栏区域可以拖动面板，免得多一个系统标题条。
  document.querySelector('.widget-gallery-head')?.setAttribute('data-tauri-drag-region', '');
}

async function present(): Promise<void> {
  await load();
  mount();
}

void present();
try {
  void win.onFocusChanged(({ payload }) => { if (payload) void present(); });
} catch {
  // 浏览器里预览时没有窗口事件，忽略即可。
}
