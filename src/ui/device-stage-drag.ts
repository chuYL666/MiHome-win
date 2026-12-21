/**
 * 桌面端设备页（摄像头、洗衣机、各类专页）是浮在首页上的卡片：60dvh × 90dvh，
 * 居中、圆角、带阴影。卡片盖住的看板既点不到也看不全，所以给它一个握把：
 * 按住标题栏就能把卡片挪到旁边，双击标题栏回到居中。
 *
 * 手机和竖窗口里设备页是整页铺满，没有可移动的余地；监控墙的小格子里的设备页
 * 同样是铺满整格的，所以一律按几何判断——只有卡片真的浮起来（比舞台小）才接管。
 */
const EDGE = 8;
export interface DragBox { left: number; top: number; right: number; bottom: number; width: number; height: number }
export interface DragLimits { minX: number; maxX: number; minY: number; maxY: number }

/** 卡片还能走多远：正数是往右/下，负数是往左/上。卡片比舞台还大时锁死在原位。 */
export function dragLimits(page: DragBox, stage: DragBox, edge = EDGE): DragLimits {
  const axis = (min: number, max: number): [number, number] => min > max ? [0, 0] : [min, max];
  const [minX, maxX] = axis(stage.left + edge - page.left, stage.right - edge - page.right);
  const [minY, maxY] = axis(stage.top + edge - page.top, stage.bottom - edge - page.bottom);
  return { minX, maxX, minY, maxY };
}

/** 卡片有没有浮起来：任一方向比舞台窄一个边距以上，就说明四周留出了背景。 */
export function floatingCard(page: DragBox, stage: DragBox, edge = EDGE): boolean {
  return page.width <= stage.width - edge * 2 || page.height <= stage.height - edge * 2;
}

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);

/**
 * 在 `target` 上接管设备页标题栏的拖动。回调返回的函数用来卸载。
 * 偏移写在 `translate` 而不是 `transform` 上：进场的 popup 动画正是靠 transform，
 * 两条属性互不覆盖，动画跑完卡片还停在用户拖到的位置。
 */
export function installDeviceStageDrag(target: Document | HTMLElement): () => void {
  const doc = target instanceof Document ? target : target.ownerDocument;
  const view = doc.defaultView ?? window;
  const offsets = new Map<HTMLElement, { x: number; y: number }>();
  const settle = (page: HTMLElement, x: number, y: number): void => {
    const rounded = { x: Math.round(x), y: Math.round(y) };
    offsets.set(page, rounded);
    if (offsets.size > 8) for (const [known] of offsets) if (!known.isConnected) offsets.delete(known);
    page.style.translate = rounded.x || rounded.y ? `${rounded.x}px ${rounded.y}px` : '';
  };
  /** 标题栏上的按钮（返回、日期、巡航控制）保留原样，只有空白处算握把。 */
  const onControl = (node: EventTarget | null): boolean => !!(node instanceof Element &&
    node.closest('button,a,input,select,textarea,label,[role="button"],[contenteditable]'));
  const pageOf = (node: EventTarget | null): { page: HTMLElement; stage: HTMLElement } | undefined => {
    if (!(node instanceof Element)) return;
    const header = node.closest<HTMLElement>('.device-page-header');
    const page = header?.closest<HTMLElement>('.device-page');
    const stage = page?.parentElement;
    if (!page || !stage || !stage.classList.contains('device-stage')) return;
    return { page, stage };
  };

  const down = (event: PointerEvent): void => {
    if (event.button !== 0 || onControl(event.target)) return;
    const found = pageOf(event.target);
    if (!found) return;
    const stageBox = found.stage.getBoundingClientRect(), pageBox = found.page.getBoundingClientRect();
    if (!floatingCard(pageBox, stageBox)) return;
    const base = offsets.get(found.page) ?? { x: 0, y: 0 };
    const limits = dragLimits(pageBox, stageBox);
    const startX = event.clientX, startY = event.clientY;
    let frame = 0, next = { x: base.x, y: base.y };
    const move = (moveEvent: PointerEvent): void => {
      next = {
        x: base.x + clamp(moveEvent.clientX - startX, limits.minX, limits.maxX),
        y: base.y + clamp(moveEvent.clientY - startY, limits.minY, limits.maxY),
      };
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; settle(found.page, next.x, next.y); });
    };
    const end = (): void => {
      if (frame) { cancelAnimationFrame(frame); frame = 0; settle(found.page, next.x, next.y); }
      found.page.classList.remove('is-dragging');
      doc.removeEventListener('pointermove', move);
      doc.removeEventListener('pointerup', end);
      doc.removeEventListener('pointercancel', end);
    };
    event.preventDefault();
    found.page.classList.add('is-dragging');
    doc.addEventListener('pointermove', move);
    doc.addEventListener('pointerup', end);
    doc.addEventListener('pointercancel', end);
  };

  const doubleClick = (event: MouseEvent): void => {
    if (onControl(event.target)) return;
    const found = pageOf(event.target);
    if (found) settle(found.page, 0, 0);
  };

  /** 窗口改了大小（最大化、恢复、收窄到整页铺满）以后，拖出去的卡片要重新贴回舞台里。 */
  const keepInside = (): void => {
    for (const [page, offset] of offsets) {
      if (!page.isConnected) { offsets.delete(page); continue; }
      const stage = page.parentElement;
      if (!stage?.classList.contains('device-stage')) { offsets.delete(page); continue; }
      const stageBox = stage.getBoundingClientRect(), pageBox = page.getBoundingClientRect();
      if (!floatingCard(pageBox, stageBox)) { settle(page, 0, 0); continue; }
      const limits = dragLimits(pageBox, stageBox);
      const dx = limits.minX > 0 ? limits.minX : limits.maxX < 0 ? limits.maxX : 0;
      const dy = limits.minY > 0 ? limits.minY : limits.maxY < 0 ? limits.maxY : 0;
      if (dx || dy) settle(page, offset.x + dx, offset.y + dy);
    }
  };
  let resizeFrame = 0;
  const resize = (): void => {
    if (resizeFrame) return;
    resizeFrame = view.requestAnimationFrame(() => { resizeFrame = 0; keepInside(); });
  };

  doc.addEventListener('pointerdown', down);
  doc.addEventListener('dblclick', doubleClick);
  view.addEventListener('resize', resize);
  return () => {
    doc.removeEventListener('pointerdown', down);
    doc.removeEventListener('dblclick', doubleClick);
    view.removeEventListener('resize', resize);
    if (resizeFrame) view.cancelAnimationFrame(resizeFrame);
  };
}
