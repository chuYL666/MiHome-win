/** Read-only Mi Health data surfaced on the body-scale page. Shape mirrors
 *  the Rust `health.rs` DTOs (camelCase). All values are from the account's
 *  health cloud; nothing here is estimated or invented. */
export type SleepRecord = {
  time: number;
  bedtime: number;
  wakeUpTime: number;
  duration: number;      // minutes
  deepMinutes: number;
  lightMinutes: number;
  remMinutes: number;
  awakeMinutes: number;
  awakeCount: number;
  avgHr?: number|null;
  avgSpo2?: number|null;
  avgBreath?: number|null;
};
export type VitalPoint = {time: number; value: number};
export type HealthOverview = {
  sleep: SleepRecord[];
  heartRate: VitalPoint[];
  steps: VitalPoint[];
  spo2: VitalPoint[];
  stress: VitalPoint[];
  stepTotals: VitalPoint[];
};
export type BodyRecord = {
  time: number;
  weight: number;
  bmi?: number|null;
  bodyFat?: number|null;
  muscle?: number|null;
  water?: number|null;
  score?: number|null;
  visceralFat?: number|null;
};

export const healthDays = 30;

function avg(points: readonly VitalPoint[]): number|undefined {
  if (!points.length) return undefined;
  let sum = 0;
  for (const point of points) sum += point.value;
  return Math.round(sum / points.length);
}

export function heartRateSummary(data: HealthOverview|undefined) {
  const values = data?.heartRate.map(p => p.value) ?? [];
  if (!values.length) return undefined;
  return {
    min: Math.round(Math.min(...values)),
    max: Math.round(Math.max(...values)),
    avg: avg(data!.heartRate)!,
    count: values.length,
  };
}

export function spo2Summary(data: HealthOverview|undefined) {
  const value = avg(data?.spo2 ?? []);
  return value === undefined ? undefined : {value};
}

export function stressSummary(data: HealthOverview|undefined) {
  const value = avg(data?.stress ?? []);
  return value === undefined ? undefined : {value};
}

export function stepsSummary(data: HealthOverview|undefined) {
  const totals = data?.stepTotals ?? [];
  if (!totals.length) return undefined;
  const value = avg(totals);
  return {today: Math.round(totals[0].value), avg: value!, days: totals.length};
}

export function sleepSummary(data: HealthOverview|undefined) {
  const night = data?.sleep[0];
  if (!night) return undefined;
  return night;
}

/** Format "7小时20分" from minutes. */
export function durationText(minutes: number): string {
  const h = Math.floor(minutes / 60), m = Math.round(minutes % 60);
  return h ? `${h}小时${m ? m + '分' : ''}` : `${m}分`;
}

/** Format an epoch-second bedtime/wakeup as HH:MM in local time. */
export function clockText(seconds: number): string {
  return new Intl.DateTimeFormat('zh-CN', {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'})
    .format(new Date(seconds * 1000));
}

type Transport = {
  healthOverview: (days: number) => Promise<HealthOverview>;
  healthBodyLatest: (days: number) => Promise<BodyRecord|null>;
};

/** Small read-only controller shared with the scale page. Loading is
 *  best-effort: a failed health request never breaks the weighing page. */
export class HealthDataState {
  data?: HealthOverview;
  bodyLatest?: BodyRecord|null;
  loading = false;
  error = false;
  private serial = 0;

  constructor(private readonly transport: Transport, private readonly changed: () => void) {}

  load(): void {
    if (this.loading) return;
    const serial = ++this.serial;
    this.loading = true;
    this.error = false;
    this.changed();
    void Promise.all([
      this.transport.healthOverview(healthDays).catch(() => undefined),
      this.transport.healthBodyLatest(healthDays).catch(() => undefined),
    ]).then(([overview, body]) => {
      if (serial !== this.serial) return;
      this.data = overview;
      this.bodyLatest = body;
      this.error = !overview && !body;
    }).catch(() => {
      if (serial !== this.serial) return;
      this.error = true;
    }).finally(() => {
      if (serial !== this.serial) return;
      this.loading = false;
      this.changed();
    });
  }

  reset(): void {
    ++this.serial;
    this.data = undefined;
    this.bodyLatest = undefined;
    this.loading = false;
    this.error = false;
  }
}
