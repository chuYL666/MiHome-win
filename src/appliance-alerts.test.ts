import {beforeEach, expect, it} from 'vitest';
import {
  ApplianceAlertCenter,
  applianceAlertKind,
  applianceAlertSupported,
  applianceAlertSwitchOn,
  applianceAlertsKey,
  readApplianceAlertSwitches,
  writeApplianceAlertSwitches,
  type ApplianceAlert,
  type ApplianceAlertSwitches,
  type ApplianceAlertTarget,
} from './appliance-alerts';
import type {Device, HomeCardStatus} from './types';

function stubStorage() {
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => {
        map.set(key, String(value));
      },
      removeItem: (key: string) => {
        map.delete(key);
      },
      clear: () => map.clear(),
    },
  });
}
beforeEach(() => stubStorage());

function device(did: string, specType: string, name = '洗衣机'): Device {
  return {did, model: `model.${did}`, name, specType, online: true} as unknown as Device;
}

const washer = device('w1', 'urn:miot-spec-v2:device:washer:0000A00A:test:1', '阳台洗衣机');
const cooker = device('c1', 'urn:miot-spec-v2:device:cooker:0000A00B:test:1', '厨房电饭煲');
const light = device('l1', 'urn:miot-spec-v2:device:light:0000A001:test:1', '客厅灯');

function field(label: string, value: number, text = String(value), live = true) {
  return {
    id: `${label}:${value}`,
    value,
    text,
    writable: false,
    visible: true,
    live,
    format: {kind: 'number', label, options: [], unit: '分钟', precision: 0, min: null, max: null, integral: true, percentage: false},
    gates: [],
  };
}

function status(did: string, text: string, fields: ReturnType<typeof field>[] = []): HomeCardStatus {
  return {did, text, revision: 0, readStartedAt: 0, fields} as unknown as HomeCardStatus;
}

const running = (did: string) => status(did, '洗涤中', [field('剩余时间', 35, '35')]);
const finished = (did: string, text = '洗衣完成') => status(did, text, [field('剩余时间', 0, '0')]);
const idle = (did: string) => status(did, '待机中');

function center(options: {
  targets?: ApplianceAlertTarget[];
  statuses?: HomeCardStatus[];
  switches?: ApplianceAlertSwitches;
}) {
  const alerts: ApplianceAlert[] = [];
  const switches: ApplianceAlertSwitches = {...(options.switches ?? {})};
  let statuses = options.statuses ?? [];
  const targets = options.targets ?? [
    {did: washer.did, name: washer.name!, device: washer},
    {did: cooker.did, name: cooker.name!, device: cooker},
  ];
  const instance = new ApplianceAlertCenter({
    targets: () => targets,
    read: async () => ({statuses}),
    switches: () => switches,
    setSwitch: (did, on) => {
      switches[did] = on;
    },
    notify: (alert) => {
      alerts.push(alert);
    },
  });
  return {instance, alerts, switches, setStatuses: (next: HomeCardStatus[]) => (statuses = next)};
}

it('recognizes laundry and cooking appliances, but not lights', () => {
  expect(applianceAlertKind(washer)).toBe('laundry');
  expect(applianceAlertKind(cooker)).toBe('cooking');
  expect(applianceAlertKind(light)).toBeUndefined();
  expect(applianceAlertSupported(light)).toBe(false);
  expect(applianceAlertSwitchOn({}, 'w1')).toBe(false);
  expect(applianceAlertSwitchOn({w1: true}, 'w1')).toBe(true);
});

it('stores the switches per account and home', () => {
  const key = applianceAlertsKey('account', 'home');
  expect(key).toContain('account');
  expect(applianceAlertsKey(undefined, 'home')).toBeUndefined();
  writeApplianceAlertSwitches(key, {w1: true, c1: false});
  expect(readApplianceAlertSwitches(key)).toEqual({w1: true, c1: false});
  expect(readApplianceAlertSwitches(applianceAlertsKey('account', 'other'))).toEqual({});
});

it('stays quiet until the switch is turned on', async () => {
  const {instance, alerts, setStatuses} = center({statuses: [running('w1')]});
  await instance.poll();
  setStatuses([finished('w1')]);
  await instance.poll();
  expect(alerts).toEqual([]);
});

it('fires once when a running appliance finishes, then waits for the next run', async () => {
  const {instance, alerts, setStatuses} = center({switches: {w1: true}, statuses: [running('w1')]});
  // 首轮只建立基线：打开软件时已经在洗，不应该立刻弹。
  await instance.poll();
  expect(alerts).toEqual([]);
  setStatuses([finished('w1')]);
  await instance.poll();
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toMatchObject({did: 'w1', kind: 'laundry', keepingWarm: false});
  // 一直保持结束态，不重复弹。
  await instance.poll();
  expect(alerts).toHaveLength(1);
  // 重新开始工作、再次结束，再弹一次。
  setStatuses([running('w1')]);
  await instance.poll();
  setStatuses([finished('w1')]);
  await instance.poll();
  expect(alerts).toHaveLength(2);
});

it('reports the rice cooker finishing into keep-warm mode', async () => {
  const {instance, alerts, setStatuses} = center({
    switches: {c1: true},
    statuses: [status(cooker.did, '烹饪中', [field('剩余时间', 18, '18')])],
  });
  await instance.poll();
  setStatuses([status(cooker.did, '保温中', [field('剩余时间', 0, '0')])]);
  await instance.poll();
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toMatchObject({did: 'c1', kind: 'cooking', keepingWarm: true});
});

it('does not treat an idle appliance seen after startup as a completed task', async () => {
  const {instance, alerts, setStatuses} = center({switches: {w1: true}, statuses: [idle('w1')]});
  await instance.poll();
  await instance.poll();
  expect(alerts).toEqual([]);
  setStatuses([running('w1')]);
  await instance.poll();
  expect(alerts).toEqual([]);
});

it('does not alert when the appliance goes offline or the read misses it', async () => {
  const {instance, alerts, setStatuses} = center({switches: {w1: true}, statuses: [running('w1')]});
  await instance.poll();
  setStatuses([]);
  await instance.poll();
  setStatuses([finished('w1')]);
  await instance.poll();
  // 掉线那一轮把旧状态清掉了，回来时只重建基线，不会误报「完成」。
  expect(alerts).toEqual([]);
});

it('skips a task that was cancelled or failed instead of reporting completion', async () => {
  const {instance, alerts, setStatuses} = center({switches: {w1: true}, statuses: [running('w1')]});
  await instance.poll();
  setStatuses([status('w1', '已停止')]);
  await instance.poll();
  expect(alerts).toEqual([]);
  setStatuses([running('w1')]);
  await instance.poll();
  setStatuses([status('w1', '故障')]);
  await instance.poll();
  expect(alerts).toEqual([]);
});

it('keeps polling for the other appliance when a read fails', async () => {
  const alerts: ApplianceAlert[] = [];
  let fail = true;
  const instance = new ApplianceAlertCenter({
    targets: () => [{did: washer.did, name: washer.name!, device: washer}],
    read: async () => {
      if (fail) throw Error('网络不通');
      return {statuses: [running('w1')]};
    },
    switches: () => ({w1: true}),
    setSwitch: () => {},
    notify: (alert) => {
      alerts.push(alert);
    },
  });
  await instance.poll();
  fail = false;
  await instance.poll();
  expect(alerts).toEqual([]);
});
