import {activeLyricIndex, speakerPlayback, speakerProgress, type SpeakerPlayer, type SpeakerLyrics} from '../speaker';
import {element} from './dom';
import {dropdownSelect} from './dropdown';
import {titlebarIcon} from './titlebar-icon';
import './music-panel.css';

export interface MusicDeviceView { did: string; name: string; room: string; online: boolean; }
export interface MusicLyricsView { key?: string; loading: boolean; report?: SpeakerLyrics | null; error?: string; }
export interface MusicView { devices: MusicDeviceView[]; selectedDid?: string; player?: SpeakerPlayer; lyrics?: MusicLyricsView; error?: string; }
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
  let lyricScroll = 0, lyricKey = '', lyricActive = -2;

  // 标题栏只保留音乐图标，文字放到悬停提示和无障碍标签里。
  // 播放中图标旁冒音符做区分；暂停/未播放时只显示静态图标。
  const note = () => {
    const glyph = svgIcon('music');
    glyph.setAttribute('class', 'music-note-glyph');
    return element('span', 'music-note', glyph);
  };
  const notes = element('span', 'music-notes', note(), note(), note());
  notes.setAttribute('aria-hidden', 'true');
  const button = element('button', 'desktop-music-action', titlebarIcon('music'), notes);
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
    button.setAttribute('aria-label', playing ? '音乐播放控制（播放中）' : '音乐播放控制');
    button.title = playing ? `音乐：${player?.title?.trim() || '正在播放'}` : '音乐';
    if (!open) return;
    if (sliding) return;
    // 设备下拉或音量浮层展开期间不重建面板，否则每秒刷新或状态更新会把浮层移除，用户来不及选择。
    if (panel.querySelector('.music-device-select.is-open') || volumePop.isConnected) return;

    // 头部：音乐徽标 + 在线状态 + 设备下拉
    const statusDot = element('span', `music-status-dot${selected.online ? ' is-online' : ''}`);
    const select = dropdownSelect({
      label: '选择播放器',
      className: 'music-device-select',
      value: selected.did,
      options: view.devices.map(device => ({ value: device.did, label: device.room ? `${device.name} · ${device.room}` : device.name })),
      change: value => { closeVolumePop(); options.select(value); },
    });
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

    // 歌词区：与曲目/进度同屏，同步歌词按当前进度高亮并跟随滚动。
    const oldList = panel.querySelector<HTMLElement>('.music-lyrics-list');
    if (oldList) lyricScroll = oldList.scrollTop;
    const lyricsBox = element('div', 'music-lyrics');
    const lyricsView = view.lyrics;
    if (!hasSong) {
      lyricsBox.append(element('p', 'music-lyrics-empty', '播放歌曲后显示歌词'));
    } else if (lyricsView?.loading) {
      lyricsBox.append(element('p', 'music-lyrics-empty', '歌词加载中…'));
    } else if (lyricsView?.error) {
      lyricsBox.append(element('p', 'music-lyrics-empty', '歌词暂时不可用'));
    } else if (!lyricsView?.report?.lines?.length) {
      lyricsBox.append(element('p', 'music-lyrics-empty', '暂无歌词'));
    } else {
      const report = lyricsView.report;
      const active = activeLyricIndex(report, player?.position);
      const list = element('div', 'music-lyrics-list');
      report.lines.forEach((line, index) => {
        const row = element('p', `music-lyric-line${index === active ? ' is-current' : ''}`, line.text);
        row.dataset.index = String(index);
        if (index === active) row.setAttribute('aria-current', 'true');
        list.append(row);
      });
      lyricsBox.append(list);
    }

    panel.replaceChildren(head, card, lyricsBox, foot);
    if (view.error) panel.append(element('p', 'music-error', view.error));

    const newList = panel.querySelector<HTMLElement>('.music-lyrics-list');
    if (newList) {
      newList.addEventListener('scroll', () => { lyricScroll = newList.scrollTop; });
      const active = activeLyricIndex(lyricsView?.report, player?.position);
      const currentKey = player?.audioId || `${player?.title ?? ''}|${player?.artist ?? ''}`;
      const currentRow = newList.querySelector<HTMLElement>('.music-lyric-line.is-current');
      if (currentRow && (currentKey !== lyricKey || active !== lyricActive)) {
        newList.scrollTop = Math.max(0, currentRow.offsetTop - newList.clientHeight / 2 + currentRow.clientHeight / 2);
      } else {
        newList.scrollTop = lyricScroll;
      }
      lyricKey = currentKey;
      lyricActive = active;
    }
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
    lyricScroll = 0; lyricKey = ''; lyricActive = -2;
    button.setAttribute('aria-expanded', 'true'); button.classList.add('is-open');
    render(); syncTicker(); options.openChanged?.(true);
  };
  button.addEventListener('click', event => { event.stopPropagation(); if (open) close(); else show(); });
  document.addEventListener('click', event => {
    if (!open) return;
    const target = event.target as Node;
    // 设备下拉的选项浮层挂在 body 上，不在 panel 内；点它时不要把音乐面板一起收掉。
    if (target instanceof Element && target.closest('.dropdown-popup')) return;
    // 音量浮层打开时，点面板里其他位置只收起音量浮层，音乐面板继续保持打开。
    if (volumePop.isConnected && !volumePop.contains(target) && !(target instanceof Element && target.closest('.music-vol'))) closeVolumePop();
    if (panel.contains(target) || button.contains(target) || volumePop.contains(target)) return;
    closeVolumePop(); close();
  });
  document.addEventListener('keydown', event => { if (open && event.key === 'Escape') { closeVolumePop(); close(); button.focus(); } });
  panel.addEventListener('click', event => event.stopPropagation());

  render();
  return {button, update: () => render(), close};
}