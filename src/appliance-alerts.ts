import type {Device,HomeCardReport,HomeCardStatus} from './types';
import {capabilityCategory} from './device-capabilities';
import {deviceCardWorking} from './home-cards';

/**
 * 洗衣机 / 电饭锅这类「干完活就停」的家电，在工作结束时弹一个系统气泡。
 *
 * 和摄像头看家助手气泡一样，每台设备一个开关、默认关闭，按 账号 + 家庭 分开存。
 * 判定只看首页卡片读到的实时状态：先看到它在工作，下一轮读到它已经停下来（且不是
 * 取消/故障这类异常结束），才算「工作完成」。打开软件时的首轮只做基线，不会把
 * 之前已经结束的任务补弹一遍。
 */

export type ApplianceAlertKind = 'laundry' | 'cooking';
export type ApplianceAlertSwitches = Record<string, boolean>;

const CATEGORY_KIND: Record<string, ApplianceAlertKind> = {
  washer: 'laundry',
  dryer: 'laundry',
  'clothes-dryer': 'laundry',
  cooker: 'cooking',
  'pressure-cooker': 'cooking',
  'induction-cooker': 'cooking',
  'electric-steamer': 'cooking',
  'air-fryer': 'cooking',
  'microwave-oven': 'cooking',
  oven: 'cooking',
  'multifunction-cooking-pot': 'cooking',
};

/** 设备属于哪一类可提醒家电；灯光、插座这类返回 undefined。 */
export function applianceAlertKind(device: Device): ApplianceAlertKind | undefined {
  return CATEGORY_KIND[capabilityCategory(device.specType) ?? ''];
}

export function applianceAlertSupported(device: Device): boolean {
  return applianceAlertKind(device) !== undefined;
}

export function applianceAlertsKey(account: string | undefined, homeId: string | undefined): string | undefined {
  if (!account) return;
  return `mijia.appliance-alerts.v1:${JSON.stringify([account, homeId ?? ''])}`;
}

export function readApplianceAlertSwitches(key: string | undefined): ApplianceAlertSwitches {
  if (!key) return {};
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return {};
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const switches: ApplianceAlertSwitches = {};
    for (const [did, on] of Object.entries(value as Record<string, unknown>)) {
      if (typeof on === 'boolean') switches[did] = on;
    }
    return switches;
  } catch {
    return {};
  }
}

export function writeApplianceAlertSwitches(key: string | undefined, switches: ApplianceAlertSwitches): void {
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(switches));
  } catch {
    /* 存不下也不影响这次的开关状态。 */
  }
}

/** 和摄像头气泡一致：主动打扰类的开关默认关，用户自己点亮才弹。 */
export function applianceAlertSwitchOn(switches: ApplianceAlertSwitches, did: string): boolean {
  return switches[did] === true;
}

function statusSummary(status: HomeCardStatus): string {
  const parts: string[] = [];
  if (status.text) parts.push(status.text);
  for (const field of status.fields ?? []) {
    if (field.visible === false) continue;
    if (field.text) parts.push(field.text);
    const option = field.format?.options?.find((choice) => JSON.stringify(choice.value) === JSON.stringify(field.value));
    if (option?.text) parts.push(option.text);
  }
  return parts.join(' ');
}

/** 明确是「被叫停 / 出错」而不是干完活：这种结束不弹完成提醒。 */
const cancelledState = /取消|中止|中断|停止|关机|暂停|故障|异常|报错|失败|错误|cancel|abort|stop|pause|fault|error|fail/i;

function finishedNormally(status: HomeCardStatus): boolean {
  const summary = statusSummary(status);
  if (!summary) return true;
  return !cancelledState.test(summary);
}

export interface ApplianceAlert {
  did: string;
  name: string;
  kind: ApplianceAlertKind;
  /** 结束时的状态摘要里带了「保温」，电饭锅完成提示会写得更具体。 */
  keepingWarm: boolean;
}

export interface ApplianceAlertTarget {
  did: string;
  name: string;
  /** 用于判断正在工作的原始设备信息。 */
  device: Device;
}

export interface ApplianceAlertCenterOptions {
  targets: () => ApplianceAlertTarget[];
  /** 只读这些设备的首页卡片状态。 */
  read: (ids: string[]) => Promise<Pick<HomeCardReport, 'statuses'>>;
  switches: () => ApplianceAlertSwitches;
  setSwitch: (did: string, on: boolean) => void;
  notify: (alert: ApplianceAlert) => void | Promise<void>;
  interval?: number;
}

const POLL_INTERVAL = 30_000;

export class ApplianceAlertCenter {
  private timer?: ReturnType<typeof setTimeout>;
  private polling = false;
  private epoch = 0;
  private started = false;
  /** 上次看到的「是否正在工作」；undefined 表示还没建立基线。 */
  private states = new Map<string, boolean>();

  constructor(private options: ApplianceAlertCenterOptions) {}

  get interval(): number {
    return this.options.interval ?? POLL_INTERVAL;
  }

  isOn(did: string): boolean {
    return applianceAlertSwitchOn(this.options.switches(), did);
  }

  /** 改开关：打开时清掉基线并立刻查一轮，关掉时也不留旧状态。 */
  setOn(did: string, on: boolean): void {
    this.options.setSwitch(did, on);
    this.states.delete(did);
    if (on) void this.poll();
  }

  /** 换账号 / 家庭时清掉旧基线，避免把旧家庭的运行状态带过来。 */
  reset(): void {
    this.states.clear();
    ++this.epoch;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.states.clear();
    this.schedule(2_000);
  }

  stop(): void {
    this.started = false;
    ++this.epoch;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
  }

  private schedule(delay: number): void {
    if (!this.started) return;
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      void this.poll().finally(() => this.schedule(this.interval));
    }, delay);
  }

  async poll(): Promise<void> {
    if (this.polling) return;
    const targets = this.options.targets().filter((target) => this.isOn(target.did));
    if (!targets.length) return;
    this.polling = true;
    const epoch = ++this.epoch;
    try {
      let report: Pick<HomeCardReport, 'statuses'>;
      try {
        report = await this.options.read(targets.map((target) => target.did));
      } catch {
        return;
      }
      if (epoch !== this.epoch) return;
      const statuses = new Map((report.statuses ?? []).map((status) => [status.did, status]));
      for (const target of targets) {
        if (epoch !== this.epoch) return;
        const status = statuses.get(target.did);
        if (!status) {
          // 离线或这轮没读到：不出声，也不要拿旧状态和下一轮比较。
          this.states.delete(target.did);
          continue;
        }
        const working = deviceCardWorking(target.device, [status]);
        const previous = this.states.get(target.did);
        if (previous === undefined) {
          // 首轮只记基线：打开软件时已经在工作的，之后结束才提醒。
          this.states.set(target.did, working);
          continue;
        }
        if (previous && !working && finishedNormally(status)) {
          await this.report({
            did: target.did,
            name: target.name,
            kind: applianceAlertKind(target.device) ?? 'cooking',
            keepingWarm: /保温/.test(statusSummary(status)),
          });
        }
        this.states.set(target.did, working);
      }
    } finally {
      this.polling = false;
    }
  }

  private async report(alert: ApplianceAlert): Promise<void> {
    try {
      await this.options.notify(alert);
    } catch {
      /* 弹不出来就算了，不能影响下一轮轮询。 */
    }
  }
}
