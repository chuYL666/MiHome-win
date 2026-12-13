// 净水器详情页视觉预览：用仓库里已核实的 lx32 面板渲染，仅用于截图确认。
import '../src/theme.css';
import '../src/style.css';
import { purifierPage } from '../src/ui/purifier-page';
import panel from '../src-tauri/src/fixtures/purifier-panel.json';
import type { Device, DevicePanel } from '../src/types';

const device = {
  did: 'purifier-fixture',
  name: '净水器',
  model: 'xiaomi.waterpuri.lx32',
  roomName: '租房厨房',
  roomId: 'kitchen',
  online: true,
  specType: 'urn:miot-spec-v2:device:water-purifier:0000A013:xiaomi-lx32:2',
} as Device;

const stage = purifierPage({
  device,
  panel: panel as unknown as DevicePanel,
  back: () => {},
  waterUsage: async () => ({ today: 6.4, month: 88.3 }),
});
document.getElementById('app')!.append(stage);

// 截到「拉到最下面」的状态：底部卡片是否还被页脚裁切。
const scroll = stage.querySelector<HTMLElement>('.device-page-scroll');
requestAnimationFrame(() => {
  if (scroll) scroll.scrollTop = scroll.scrollHeight;
});
