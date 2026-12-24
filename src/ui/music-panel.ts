import {speakerPlayback, speakerProgress, type SpeakerPlayer} from '../speaker';
import {element} from './dom';
import './music-panel.css';

export interface MusicDeviceView { did: string; name: string; room: string; online: boolean; }
export interface MusicView { devices: MusicDeviceView[]; selectedDid?: string; player?: SpeakerPlayer; error?: string; }
export interface MusicPanelOptions {
  view: () => MusicView;
  select: (did: string) => void;
  control: (action: 'toggle' | 'previous' | 'next' | 'volume', value?: number) => void;
  openChanged?: (open: boolean) => void;
}
export interface MusicPanelHandle { button: HTMLButtonElement; update: () => void; close: () => void; }

const ns = 'http://www.w3.org/2000/svg';
function svgIcon(kind: 'music' | 'previous' | 'next' | 'play' | 'pause' | 'volume'): SVGSVGElement {
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('fill', 'none'); svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.8'); svg.setAttribute('stroke-linecap', 'round'); svg.setAttribute('stroke-linejoin', 'round');
  const add = (tag: string, attrs: Record<string, string>) => { const node = document.createElementNS(ns, tag); for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value); svg.append(node); };
  if (kind === 'music') {
    add('path', {d: 'M9 18V5l10-2v13'}); add('circle', {cx: '6.5', cy: '18', r: '2.6'}); add('circle', {cx: '16.5', cy: '16', r: '2.6'});
  } else if (kind === 'previous') {
    add('path', {d: 'M19 5.5v13L8.5 12ZM5 5.5v13'});
  } else if (kind === 'next') {
    add('path', {d: 'M5 5.5v13L15.5 12ZM19 5.5v13'});
  } else if (kind === 'play') {
    svg.setAttribute('fill', 'currentColor'); svg.setAttribute('stroke', 'none'); add('path', {d: 'M8 5.2v13.6L19.4 12Z'});
  } else if (kind === 'pause') {
    svg.setAttribute('fill', 'currentColor'); svg.setAttribute('stroke', 'none'); add('rect', {x: '6.5', y: '5', width: '3.8', height: '14', rx: '1.1'}); add('rect', {x: '13.7', y: '5', width: '3.8', height: '14', rx: '1.1'});
  } else {
    add('path', {d: 'M4 9.5v5h3.5L12 18V6L7.5 9.5ZM16 9a4 4 0 0 1 0 6M18.6 6.4a7.6 7.6 0 0 1 0 11.2'});
  }
  return svg;
}

/**
 * 标题栏音乐入口：当前家庭有可控音箱（小爱音箱）时显示。
 * 点开是播放器面板：选设备、看曲目/进度、调音量、上一首/播放暂停/下一首。
 */
export function mountMusicPanel(container: HTMLElement, options: MusicPanelOptions): MusicPanelHandle {
  let open = false, sliding = false, pendingVolume: number | undefined, ticker: ReturnType<typeof setInterval> | undefined;

  const label = element('span', 'desktop-music-label', '音乐');
  const button = element('button', 'desktop-music-action', svgIcon('music'), label);
  button.type = 'button'; button.hidden = true;
  button.setAttribute('aria-label', '音乐播放控制'); button.setAttribute('aria-haspopup', 'dialog'); button.setAttribute('aria-expanded', 'false');
  button.title = '音乐';
  container.append(button);

  const panel = element('section', 'music-panel');
  panel.hidden = true; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', '音乐');
  document.body.append(panel);

  const volumePop = element('div', 'music-volume-pop');
  const volumeRange = document.createElement('input'); volumeRange.type = 'range'; volumeRange.min = '0'; volumeRange.max = '100'; volumeRange.step = '1'; volumeRange.className = 'music-volume-range';
  volumeRange.addEventListener('input', () => {
    sliding = true; pendingVolume = Number(volumeRange.value);
    const value = volumePop.parentElement?.querySelector<HTMLElement>('.music-vol-value');
    if (value) value.textContent = `${pendingVolume}%`;
  });
  volumeRange.addEventListener('change', () => {
    const value = Math.round(Number(volumeRange.value));
    sliding = false; pendingVolume = undefined;
    options.control('volume', value);
  });
  volumePop.append(volumeRange);
  volumePop.addEventListener('click', event => event.stopPropagation());

  const closeVolumePop = () => { if (volumePop.isConnected) volumePop.remove(); };

  const estimatePlayer = (player: SpeakerPlayer): SpeakerPlayer => {
    if (player.status !== 1 || typeof player.position !== 'number' || !Number.isFinite(player.position)) return player;
    const fetched = player.fetchedAt > 1e12 ? player.fetchedAt : player.fetchedAt * 1000;
    const elapsed = Math.max(0, Date.now() - fetched);
    const position = player.position + elapsed;
    const bounded = typeof player.duration === 'number' && player.duration > 0 ? Math.min(position, player.duration) : position;
    return {...player, position: bounded};
  };

  const render = () => {
    const view = options.view();
    if (!view.devices.length) { button.hidden = true; close(); panel.replaceChildren(); return; }
    button.hidden = false;
    const selected = view.devices.find(device => device.did === view.selectedDid) ?? view.devices[0];
    const player = view.player ? estimatePlayer(view.player) : undefined;
    const playback = speakerPlayback(player);
    const playing = playback === 'playing';
    button.classList.toggle('is-playing', playing);
    label.textContent = playing ? '音乐 · 播放中' : '音乐';
    button.title = playing ? `音乐：${player?.title?.trim() || '正在播放'}` : '音乐';
    if (!open) return;
    if (sliding) return;

    // 头部：音乐徽标 + 在线状态 + 设备下拉
    const statusDot = element('span', `music-status-dot${selected.online ? ' is-online' : ''}`);
    const select = document.createElement('select');
    select.className = 'music-device-select'; select.setAttribute('aria-label', '选择播放器');
    for (const device of view.devices) {
      const option = document.createElement('option');
      option.value = device.did;
      option.textContent = device.room ? `${device.name} · ${device.room}` : device.name;
      option.selected = device.did === selected.did;
      select.append(option);
    }
    select.addEventListener('change', () => { options.select(select.value); });
    const head = element('header', 'music-head',
      element('span', 'music-badge', svgIcon('music')),
      element('span', 'music-status', statusDot, element('span', '', selected.online ? '在线' : '离线')),
      select);

    // 曲目卡：封面 / 未在播放占位
    const hasSong = !!player?.hasSong && (!!player.title || !!player.artist);
    const cover = element('span', `music-cover${player?.cover ? ' has-cover' : ''}`, svgIcon('music'));
    if (player?.cover) { const img = document.createElement('img'); img.src = player.cover; img.alt = ''; img.draggable = false; img.addEventListener('error', () => img.remove()); cover.append(img); }
    const title = hasSong ? (player!.title?.trim() || player!.artist?.trim() || '正在播放') : playing ? '正在播放' : '未在播放';
    const sub = hasSong ? (player!.artist?.trim() || '') : selected.online ? '让小爱播放一首歌，或点下面的播放键' : '音箱当前离线';
    const progress = player ? speakerProgress(player) : undefined;
    const card = element('div', 'music-card',
      cover,
      element('div', 'music-card-text',
        element('p', 'music-card-title', title),
        element('p', 'music-card-sub', sub),
        ...(progress ? [
          element('div', 'music-progress', element('span', 'music-progress-bar', element('i', ''))),
          element('div', 'music-times', element('span', '', progress.elapsed), element('span', '', progress.total)),
        ] : [])));
    if (progress) {
      const fill = card.querySelector<HTMLElement>('.music-progress-bar > i');
      if (fill) fill.style.width = `${progress.percent}%`;
    }

    // 底部：音量胶囊 + 上一首 / 播放暂停 / 下一首
    const volValue = pendingVolume ?? player?.volume ?? null;
    const volButton = element('button', 'music-vol', svgIcon('volume'), element('span', 'music-vol-value', volValue == null ? '--' : `${Math.round(volValue)}%`));
    volButton.type = 'button'; volButton.setAttribute('aria-label', '音量'); volButton.disabled = !selected.online;
    volButton.addEventListener('click', event => {
      event.stopPropagation();
      if (volumePop.isConnected) { closeVolumePop(); return; }
      volumePop.style.left = '14px';
      const anchor = volButton.parentElement; if (!anchor) return;
      anchor.append(volumePop);
      volumeRange.value = String(player?.volume ?? 30);
    });
    const disabled = !selected.online || !player || playback === 'unknown';
    const prev = element('button', 'music-skip', svgIcon('previous')); prev.type = 'button'; prev.setAttribute('aria-label', '上一首'); prev.title = '上一首';
    prev.disabled = disabled; prev.addEventListener('click', () => options.control('previous'));
    const toggle = element('button', 'music-toggle', svgIcon(playing ? 'pause' : 'play')); toggle.type = 'button';
    toggle.setAttribute('aria-label', playing ? '暂停' : '播放'); toggle.title = playing ? '暂停' : '播放';
    toggle.disabled = !selected.online || !player || playback === 'unknown';
    toggle.addEventListener('click', () => options.control('toggle'));
    const next = element('button', 'music-skip', svgIcon('next')); next.type = 'button'; next.setAttribute('aria-label', '下一首'); next.title = '下一首';
    next.disabled = disabled; next.addEventListener('click', () => options.control('next'));
    const foot = element('footer', 'music-foot', volButton, prev, toggle, next);

    panel.replaceChildren(head, card, foot);
    if (view.error) panel.append(element('p', 'music-error', view.error));
  };

  const syncTicker = () => {
    if (ticker) { clearInterval(ticker); ticker = undefined; }
    if (open) ticker = setInterval(() => { if (open) render(); }, 1000);
  };
  const close = () => {
    if (!open) return;
    open = false; panel.hidden = true; closeVolumePop();
    button.setAttribute('aria-expanded', 'false'); button.classList.remove('is-open');
    syncTicker(); options.openChanged?.(false);
  };
  const show = () => {
    open = true; panel.hidden = false;
    button.setAttribute('aria-expanded', 'true'); button.classList.add('is-open');
    render(); syncTicker(); options.openChanged?.(true);
  };
  button.addEventListener('click', event => { event.stopPropagation(); if (open) close(); else show(); });
  document.addEventListener('click', event => {
    if (!open) return;
    const target = event.target as Node;
    if (panel.contains(target) || button.contains(target) || volumePop.contains(target)) return;
    closeVolumePop(); close();
  });
  document.addEventListener('keydown', event => { if (open && event.key === 'Escape') { closeVolumePop(); close(); button.focus(); } });
  panel.addEventListener('click', event => event.stopPropagation());

  render();
  return {button, update: () => render(), close};
}