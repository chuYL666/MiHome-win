// 音箱详情页视觉预览：用一条示例曲目渲染「正在播放」排版，仅用于截图确认。
// 真实歌名来自 mediaplayer/player_get_context，由后端读取，不在此处伪造。
import '../src/theme.css';
import '../src/style.css';
import { speakerPage } from '../src/ui/speaker-page';
import { element } from '../src/ui/dom';
import { icon } from '../src/icons';
import type { Device, DevicePanel, Property, Service } from '../src/types';
import type { SpeakerState } from '../src/speaker';

const device = {
  did: 'speaker-fixture',
  name: '小爱音箱Pro',
  model: 'xiaomi.wifispeaker.lx06',
  roomName: '出租屋卧室',
  roomId: 'bedroom',
  online: true,
  specType: 'urn:miot-spec-v2:device:speaker:0000A015:xiaomi-lx06:2',
} as Device;

const volume = {
  siid: 2, piid: 1, name: 'volume', description: '音量', format: 'uint8',
  access: ['read', 'write', 'notify'], unit: 'percentage', valueRange: [0, 100, 1], value: 46,
} as unknown as Property;
const playingState = {
  siid: 3, piid: 1, name: 'playing-state', description: '播放状态', format: 'uint8',
  access: ['read', 'notify'], value: 1,
  valueList: [
    { value: 0, description: 'Idle' },
    { value: 1, description: 'Playing' },
    { value: 2, description: 'Paused' },
  ],
} as unknown as Property;
const action = (name: string, aiid: number) =>
  ({ siid: 3, aiid, name, description: name, in: [], out: [] } as Service['actions'][number]);
const panel = {
  did: device.did,
  model: device.model,
  specType: device.specType,
  unsupportedReason: null,
  services: [
    { siid: 2, name: 'speaker', description: 'Speaker', actions: [], properties: [volume] },
    { siid: 3, name: 'play-control', description: 'Play Control', actions: [action('play', 1), action('pause', 2), action('next', 3), action('previous', 4)], properties: [playingState] },
  ],
} as unknown as DevicePanel;

const state = {
  report: {
    did: device.did,
    model: device.model,
    fetchedAt: Date.now() / 1000,
    status: 1,
    hasSong: true,
    title: '晴天',
    artist: '周杰伦',
    cover: null,
    position: 72_000,
    duration: 269_000,
    volume: 46,
  },
  seedPanel() {},
  async step() {},
  stepPending: () => false,
  async volume() {},
  async setPlayback() {},
  playbackStatus: () => ({ binding: { property: playingState, playing: 1, paused: 2, idle: [0] }, playing: true, resumable: false, privatePlayer: true }),
} as unknown as SpeakerState;

const artwork = () => element('span', 'device-artwork', icon('device'));

const page = speakerPage({
  device,
  panel,
  state,
  busy: false,
  cached: false,
  artwork,
  back: () => {},
  write: () => {},
  error: () => {},
  interactionEnded: () => {},
  play: () => {},
  pending: () => false,
  setPlayback: () => {},
});
document.getElementById('app')!.append(page);
