/** 标题栏图标的统一画法：同一 24 网格、同一线宽、同一圆角，颜色跟随 currentColor。 */
export type TitlebarIconName = 'music' | 'bell' | 'sun' | 'moon' | 'widgets' | 'settings' | 'refresh' | 'minimize' | 'maximize' | 'restore' | 'close';

const NS = 'http://www.w3.org/2000/svg';

export function titlebarIcon(kind: TitlebarIconName): SVGSVGElement {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon');
  svg.setAttribute('aria-hidden', 'true');
  svg.dataset.iconName = `desktop:${kind}`;
  svg.dataset.iconSource = 'desktop-window';
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.7');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  const add = (tag: string, attrs: Record<string, string>) => {
    const node = document.createElementNS(NS, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    svg.append(node);
    return node;
  };
  if (kind === 'music') {
    add('path', {d: 'M9 18V5l10-2v13'});
    add('circle', {cx: '6.5', cy: '18', r: '2.6'});
    add('circle', {cx: '16.5', cy: '16', r: '2.6'});
  } else if (kind === 'bell') {
    add('path', {d: 'M18 8a6 6 0 0 0-12 0c0 7-3 8-3 8h18s-3-1-3-8M13.7 20a2 2 0 0 1-3.4 0'});
  } else if (kind === 'moon') {
    add('path', {d: 'M19.8 14.7A8.55 8.55 0 0 1 9.3 4.2a8.55 8.55 0 1 0 10.5 10.5Z'});
  } else if (kind === 'sun') {
    add('circle', {cx: '12', cy: '12', r: '4'});
    for (let i = 0; i < 8; i++) {
      const a = i * Math.PI / 4, dx = Math.cos(a), dy = Math.sin(a);
      add('path', {d: `M${(12 + dx * 7).toFixed(2)} ${(12 + dy * 7).toFixed(2)}L${(12 + dx * 9).toFixed(2)} ${(12 + dy * 9).toFixed(2)}`});
    }
  } else if (kind === 'widgets') {
    add('rect', {x: '3.5', y: '3.5', width: '7', height: '17', rx: '2'});
    add('rect', {x: '13.5', y: '3.5', width: '7', height: '7', rx: '2'});
    add('rect', {x: '13.5', y: '13.5', width: '7', height: '7', rx: '2'});
  } else if (kind === 'settings') {
    add('path', {d: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z'});
    add('circle', {cx: '12', cy: '12', r: '3'});
  } else if (kind === 'refresh') {
    add('path', {d: 'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16M8 16H3v5'});
  } else if (kind === 'minimize') {
    add('path', {d: 'M5 12h14'});
  } else if (kind === 'close') {
    add('path', {d: 'M6 6l12 12M18 6L6 18'});
  } else if (kind === 'restore') {
    add('path', {d: 'M8 8V5.5h10.5V16H16'});
    add('rect', {x: '5', y: '8', width: '11', height: '11', rx: '1.5'});
  } else {
    add('rect', {x: '5', y: '5', width: '14', height: '14', rx: '2'});
  }
  return svg;
}