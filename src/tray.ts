/**
 * 托盘右键气泡菜单。
 *
 * 只负责画和转发：每个动作都交给 Rust（`tray_menu_action`），菜单窗口不读任何
 * 家庭、设备或账号状态，所以它启动是即时的，也不存在和主窗口抢数据的可能。
 */
import { invoke } from '@tauri-apps/api/core';
import './ui/tray-menu.css';

interface TrayAction {
  id: string;
  label: string;
  hint?: string;
  glyph: string;
  separator?: boolean;
  danger?: boolean;
}

/** 24px 线性图标：和主界面的描边风格保持一致，不引入额外资源。 */
const GLYPH: Record<string, string> = {
  monitor: 'M4 5.5h16v10.5H4zM9.5 20h5M12 16v4',
  settings: 'M12 8.6A3.4 3.4 0 1 0 12 15.4A3.4 3.4 0 0 0 12 8.6M12 3.4l1.1 1.9 2.2-.5 1 2 2.2.5-.5 2.2 1.9 1.1-1.9 1.1.5 2.2-2.2.5-1 2-2.2-.5L12 20.6l-1.1-1.9-2.2.5-1-2-2.2-.5.5-2.2L4.1 13.4l1.9-1.1-.5-2.2 2.2-.5 1-2 2.2.5z',
  widgets: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  refresh: 'M20 12a8 8 0 1 1-2.6-5.9M20 4v4.5h-4.5',
  restart: 'M4.5 12a7.5 7.5 0 1 1 2.4 5.5M3.5 17.5V13h4.5',
  exit: 'M14 4.5H6.5v15H14M17.5 12H10M17.5 12l-3-3M17.5 12l-3 3',
};

const ACTIONS: TrayAction[] = [
  { id: 'monitor', label: '监控九宫格', hint: '集中查看摄像机', glyph: GLYPH.monitor },
  { id: 'widgets', label: '桌面小组件', hint: '把看板、画面、设备卡片钉到桌面', glyph: GLYPH.widgets },
  { id: 'settings', label: '设置', hint: '应用与设备偏好', glyph: GLYPH.settings },
  { id: 'check-update', label: '检测更新', hint: '检查是否有新版本', glyph: GLYPH.refresh },
  { id: 'restart', label: '重新启动', glyph: GLYPH.restart, separator: true },
  { id: 'exit', label: '退出', glyph: GLYPH.exit, danger: true },
];

const NS = 'http://www.w3.org/2000/svg';

function glyph(path: string): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'tray-glyph');
  const shape = document.createElementNS(NS, 'path');
  shape.setAttribute('d', path);
  shape.setAttribute('fill', 'none');
  shape.setAttribute('stroke', 'currentColor');
  shape.setAttribute('stroke-width', '1.6');
  shape.setAttribute('stroke-linecap', 'round');
  shape.setAttribute('stroke-linejoin', 'round');
  svg.append(shape);
  return svg;
}

async function run(action: string): Promise<void> {
  try {
    await invoke('tray_menu_action', { action });
  } catch {
    // 主窗口还没起来时动作会失败，这里直接收起，用户再点一次即可。
    await invoke('hide_tray_menu').catch(() => {});
  }
}

function render(): void {
  const host = document.querySelector<HTMLElement>('#tray-menu')!;
  const card = document.createElement('div');
  card.className = 'tray-bubble';
  card.setAttribute('role', 'menu');
  card.setAttribute('aria-label', 'MiHome-win 菜单');

  const head = document.createElement('div');
  head.className = 'tray-head';
  const title = document.createElement('span');
  title.className = 'tray-title';
  title.textContent = 'MiHome-win';
  const state = document.createElement('span');
  state.className = 'tray-state';
  state.textContent = '在后台运行';
  head.append(title, state);
  card.append(head);

  const buttons: HTMLButtonElement[] = [];
  for (const action of ACTIONS) {
    if (action.separator) {
      const rule = document.createElement('div');
      rule.className = 'tray-rule';
      rule.setAttribute('aria-hidden', 'true');
      card.append(rule);
    }
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `tray-item${action.danger ? ' tray-item-danger' : ''}`;
    item.dataset.action = action.id;
    item.setAttribute('role', 'menuitem');
    item.tabIndex = -1;
    const text = document.createElement('span');
    text.className = 'tray-copy';
    const label = document.createElement('span');
    label.className = 'tray-label';
    label.textContent = action.label;
    text.append(label);
    if (action.hint) {
      const hint = document.createElement('span');
      hint.className = 'tray-hint';
      hint.textContent = action.hint;
      text.append(hint);
    }
    item.append(glyph(action.glyph), text);
    item.addEventListener('click', () => void run(action.id));
    buttons.push(item);
    card.append(item);
  }

  host.replaceChildren(card);
  // 卡片自己接焦点，弹出时不预先高亮任何一项（打开菜单就带一圈焦点框很像误触）。
  card.tabIndex = -1;
  card.focus({ preventScroll: true });
  const focus = (index: number): void => {
    buttons[(index + buttons.length) % buttons.length]?.focus({ preventScroll: true });
  };
  window.addEventListener('keydown', event => {
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') { event.preventDefault(); focus(index + 1); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); focus(index - 1); }
    else if (event.key === 'Escape') { event.preventDefault(); void invoke('hide_tray_menu').catch(() => {}); }
  });
}

render();
