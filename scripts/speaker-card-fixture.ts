// 首页音箱卡片副标题预览：有曲目只显示歌名，没有曲目退回状态文案。
// 真实曲目来自后端 player_get_context，此处用示例标题渲染排版，仅供截图确认。
import '../src/theme.css';
import '../src/style.css';
import { deviceCardView } from '../src/ui/device-card-view';
import { element } from '../src/ui/dom';
import { icon } from '../src/icons';
import type { Device } from '../src/types';

const device = (name: string, room: string): Device =>
  ({ did: `spk-${room}`, name, model: 'xiaomi.wifispeaker.lx06', roomName: room, roomId: room, online: true } as Device);

const artwork = () => element('span', 'device-artwork', icon('device'));

const cases: { name: string; room: string; caption: string; playback?: 'playing' | 'paused' }[] = [
  { name: '小爱音箱Pro', room: '出租屋卧室', caption: '出租屋卧室 | 晴天', playback: 'playing' },
  { name: '小爱音箱Pro', room: '出租屋卧室', caption: '出租屋卧室 | 夜的第七章（Live 版·巡回演唱会现场录音）', playback: 'paused' },
  { name: '小爱音箱Pro', room: '出租屋卧室', caption: '出租屋卧室 | 未在播放' },
];

const grid = element('div', 'grid');
for (const item of cases) {
  const card = deviceCardView({
    device: device(item.name, item.room), shortcut: undefined, pending: false,
    artwork: artwork(), caption: item.caption, selected: false, open: () => {}, activate: () => {},
  });
  if (item.playback) card.dataset.playback = item.playback;
  grid.append(card);
}
document.getElementById('app')!.append(grid);
