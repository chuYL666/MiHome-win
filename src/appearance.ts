import {isTauri} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';

export type AppearanceMode = 'dark' | 'light' | 'system';
const modeKey = 'mijia.appearance.v1';
const system = matchMedia('(prefers-color-scheme: dark)');
let nativeQueue = Promise.resolve();

/** 默认深色：首次安装即用深青蓝背景，不再跟随系统落到纯白外观。 */
function storedMode(): AppearanceMode {
  try {
    const value = localStorage.getItem(modeKey);
    if (value === 'light' || value === 'system') return value;
  } catch { /* 存储不可用时按默认深色处理 */ }
  return 'dark';
}

function apply(): void {
  const mode = storedMode();
  const theme = mode === 'system' ? (system.matches ? 'dark' : 'light') : mode;
  const root = document.documentElement;
  root.dataset.appearance = mode;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  root.style.backgroundColor = theme === 'dark' ? '#141719' : '#f6f8f7';
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#141719' : '#ffffff');
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme);
  // Serialize native updates; theme changes never call App.render.
  if (isTauri()) {
    nativeQueue = nativeQueue.catch(() => {}).then(async () => {
      if (root.dataset.theme !== theme) return;
      const native = getCurrentWindow();
      await native.setTheme(null);
      await native.setBackgroundColor(theme === 'dark' ? '#141719' : '#f6f8f7');
    }).catch(error => console.warn('Native appearance update failed', error));
  }
  window.dispatchEvent(new Event('appearance-change'));
}

/** 当前外观偏好（缺省深色）。 */
export function appearanceMode(): AppearanceMode {
  return storedMode();
}

/** 切换外观：写入偏好后立即生效并广播 appearance-change。 */
export function setAppearanceMode(mode: AppearanceMode): void {
  try {
    if (mode === 'dark') localStorage.removeItem(modeKey);
    else localStorage.setItem(modeKey, mode);
  } catch { /* 存储不可用时仅本窗口生效 */ }
  apply();
}

/** 顶栏切换按钮：深色↔浅色互切，返回切换后的模式。 */
export function toggleAppearance(): AppearanceMode {
  const theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  const next: AppearanceMode = theme === 'dark' ? 'light' : 'dark';
  setAppearanceMode(next);
  return next;
}

const changed = () => {
  if (storedMode() === 'system') apply();
};
system.addEventListener('change', changed);
window.addEventListener('pagehide', () => system.removeEventListener('change', changed), {once: true});
apply();

export async function showThemedWindow(): Promise<void> {
  if (!isTauri()) return;
  try { await nativeQueue; } finally { await getCurrentWindow().show(); }
}
