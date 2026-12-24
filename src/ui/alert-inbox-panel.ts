import {dismissCameraInbox, clearCameraInbox, inboxClock, inboxDay, listenCameraInbox, listCameraInbox, markCameraInboxRead, type CameraInboxItem} from '../camera-inbox';
import {element} from './dom';
import './alert-inbox-panel.css';

type InboxFilter = 'unread' | 'read' | 'all';

const bellSvg = (): SVGSVGElement => {
  const ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
  svg.dataset.iconName = 'desktop:bell'; svg.dataset.iconSource = 'desktop-window';
  svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M13.7 20a2 2 0 0 1-3.4 0');
  svg.append(path);
  return svg;
};

/**
 * 标题栏铃铛 + 消息面板：汇总 Rust 后台记录的所有摄像头看家报警，
 * 分未读 / 已读，点一条直接跳到对应监控录像。
 */
export function mountAlertInbox(container: HTMLElement): HTMLButtonElement {
  let items: CameraInboxItem[] = [];
  let filter: InboxFilter = 'unread';
  let open = false;

  const badge = element('span', 'desktop-bell-badge'); badge.hidden = true;
  const bell = element('button', 'desktop-window-button desktop-title-action desktop-bell-action', bellSvg(), badge);
  bell.type = 'button'; bell.setAttribute('aria-label', '消息'); bell.setAttribute('aria-haspopup', 'dialog'); bell.setAttribute('aria-expanded', 'false');
  bell.title = '消息';
  container.append(bell);

  const unreadBadge = element('span', 'alert-inbox-unread');
  const markAll = element('button', 'alert-inbox-link', '全部已读'); markAll.type = 'button';
  const closeAll = element('button', 'alert-inbox-link', '关闭全部'); closeAll.type = 'button';
  const tabs = element('div', 'alert-inbox-tabs'); tabs.setAttribute('role', 'tablist');
  const list = element('div', 'alert-inbox-list');
  const panel = element('section', 'alert-inbox-panel',
    element('header', 'alert-inbox-head',
      element('div', 'alert-inbox-title', bellSvg(), element('strong', '', '消息'), unreadBadge),
      element('div', 'alert-inbox-head-actions', markAll, closeAll)),
    tabs, list);
  panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '消息');
  document.body.append(panel);

  const unreadCount = () => items.filter(item => !item.read).length;

  const paintBadge = () => {
    const count = unreadCount();
    badge.hidden = count === 0;
    badge.textContent = count > 99 ? '99+' : String(count);
    bell.setAttribute('aria-label', count ? `消息，${count} 条未读` : '消息');
    bell.title = count ? `消息（${count} 条未读）` : '消息';
  };

  const openItem = (item: CameraInboxItem) => {
    if (!item.read) {
      items = items.map(entry => entry.id === item.id ? {...entry, read: true} : entry);
      void markCameraInboxRead([item.id]).then(next => { items = mergeRead(next); paint(); });
    }
    close();
    window.dispatchEvent(new CustomEvent('camera-alert-open', {detail: {did: item.did, date: item.date, eventId: item.eventId}}));
  };

  /** 后台返回的全量列表可能还没包含刚标记的项：保留本地已读状态，避免闪一下又变回未读。 */
  const mergeRead = (next: CameraInboxItem[]): CameraInboxItem[] => {
    const readIds = new Set(items.filter(item => item.read).map(item => item.id));
    return next.map(item => readIds.has(item.id) ? {...item, read: true} : item);
  };

  const paintTabs = () => {
    tabs.replaceChildren();
    const counts: Record<InboxFilter, number> = {unread: unreadCount(), read: items.length - unreadCount(), all: items.length};
    const labels: Record<InboxFilter, string> = {unread: '未读', read: '已读', all: '全部'};
    for (const value of ['unread', 'read', 'all'] as const) {
      const tab = element('button', `alert-inbox-tab${filter === value ? ' active' : ''}`, `${labels[value]}${counts[value] ? ` ${counts[value]}` : ''}`);
      tab.type = 'button'; tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(filter === value));
      tab.addEventListener('click', () => { filter = value; paint(); });
      tabs.append(tab);
    }
  };

  const paint = () => {
    paintBadge();
    unreadBadge.textContent = unreadCount() ? `未读 ${unreadCount()}` : '无未读';
    unreadBadge.classList.toggle('has-unread', unreadCount() > 0);
    markAll.disabled = unreadCount() === 0;
    closeAll.disabled = items.length === 0;
    paintTabs();
    list.replaceChildren();
    const visible = items.filter(item => filter === 'all' ? true : filter === 'unread' ? !item.read : item.read);
    if (!visible.length) {
      const message = items.length === 0 ? '暂无消息：监控出现新报警时会记录在这里' : filter === 'unread' ? '没有未读消息' : filter === 'read' ? '还没有已读消息' : '暂无消息';
      list.append(element('p', 'alert-inbox-empty', message));
      return;
    }
    for (const item of visible) {
      const clock = inboxClock(item.time), day = inboxDay(item.time);
      const view = element('button', 'alert-inbox-open', '点击查看'); view.type = 'button';
      view.addEventListener('click', event => { event.stopPropagation(); openItem(item); });
      const dismiss = element('button', 'alert-inbox-dismiss', '×'); dismiss.type = 'button'; dismiss.setAttribute('aria-label', '删除这条消息'); dismiss.title = '删除';
      dismiss.addEventListener('click', event => {
        event.stopPropagation();
        items = items.filter(entry => entry.id !== item.id);
        paint();
        void dismissCameraInbox([item.id]).then(next => { items = next; paint(); });
      });
      const card = element('article', `alert-inbox-item${item.read ? '' : ' is-unread'}`,
        element('span', 'alert-inbox-dot'),
        element('div', 'alert-inbox-body',
          element('p', 'alert-inbox-card-title', `${item.name} · ${item.kind}`),
          element('p', 'alert-inbox-card-sub', `${day} ${clock} 检测到事件`)),
        element('div', 'alert-inbox-actions', view, dismiss));
      card.addEventListener('click', () => openItem(item));
      list.append(card);
    }
  };

  markAll.addEventListener('click', () => {
    items = items.map(item => ({...item, read: true}));
    paint();
    void markCameraInboxRead([]).then(next => { items = next; paint(); });
  });
  closeAll.addEventListener('click', () => {
    items = [];
    paint();
    void clearCameraInbox().then(next => { items = next; paint(); });
  });

  const close = () => {
    if (!open) return;
    open = false; panel.hidden = true; bell.setAttribute('aria-expanded', 'false'); bell.classList.remove('is-open');
  };
  const show = () => {
    open = true; panel.hidden = false; bell.setAttribute('aria-expanded', 'true'); bell.classList.add('is-open');
    paint();
    void listCameraInbox().then(next => { items = mergeRead(next); paint(); });
  };

  bell.addEventListener('click', event => {
    event.stopPropagation();
    if (open) close(); else show();
  });
  document.addEventListener('click', event => {
    if (!open) return;
    const target = event.target as Node;
    if (panel.contains(target) || bell.contains(target)) return;
    close();
  });
  document.addEventListener('keydown', event => {
    if (open && event.key === 'Escape') { close(); bell.focus(); }
  });
  panel.addEventListener('click', event => event.stopPropagation());

  paint();
  void listCameraInbox().then(next => { items = next; paint(); });
  void listenCameraInbox(next => { items = mergeRead(next); paint(); }).catch(() => undefined);
  return bell;
}