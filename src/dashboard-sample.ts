// 看板示例曲线：账号下没有任何设备为某张统计卡提供数据时，用一组固定的示例数据把卡片填满，
// 让人能看到卡片长什么样、趋势怎么走；卡片上会明确标注「示例」，不会当成真实读数。
//
// 说明：这里只生成「曲线点」，主数值/今日/本月等汇总由调用方从这些点里取，
// 保证示例状态下数字和曲线是同一条数据，不会曲线在动、数字却是「--」。

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 一个稳定的 0..1 伪随机种子：同一天永远得到同一个值，截图和测试都可复现。 */
function seedOf(n: number): number {
  const x = Math.sin(n / DAY) * 10000;
  return x - Math.floor(x);
}

/**
 * 温湿度示例：近 3 天、每 30 分钟一个点，按一天 24 小时的节律起伏——
 * 温度午后高、凌晨低；湿度反过来。再叠一点缓慢的次周期起伏，避免看起来像一条完美正弦线。
 */
export function sampleRoomSeries(metric: 'temperature' | 'humidity', now = Date.now()): { value: number; at: number }[] {
  const step = 30 * MINUTE;
  const end = Math.floor(now / step) * step;
  const start = end - 3 * DAY;
  const out: { value: number; at: number }[] = [];
  for (let at = start; at <= end; at += step) {
    const hour = ((((at % DAY) + DAY) % DAY) / HOUR); // 0..24
    const diurnal = Math.sin(((hour - 9) / 24) * Math.PI * 2);
    const swell = Math.sin((at / DAY) * Math.PI * 2) * 0.6; // 隔天缓慢起伏
    const value = metric === 'temperature'
      ? 24 + 2.2 * diurnal + swell
      : 52 - 7 * diurnal - swell * 2;
    out.push({ value: Math.round(value * 10) / 10, at });
  }
  return out;
}

/**
 * 用电 / 用水示例：近 14 天每天一个点。用日期做种子，曲线稳定但每天数值不同，
 * 看上去像一段真实的日用量记录。单位：用电 kWh，用水 L。
 */
export function sampleDailySeries(kind: 'energy' | 'water', now = Date.now()): { value: number; at: number }[] {
  const dayStart = Math.floor(now / DAY) * DAY;
  const out: { value: number; at: number }[] = [];
  for (let i = 13; i >= 0; i -= 1) {
    const at = dayStart - i * DAY;
    const seed = seedOf(at);
    const value = kind === 'water' ? 6 + seed * 20 : 0.3 + seed * 0.8;
    out.push({ value: Math.round(value * 10) / 10, at });
  }
  return out;
}

/** 用一组日用量示例拼出「今日 / 本月」汇总，和曲线口径一致。 */
export function sampleDailyTotals(days: { value: number; at: number }[]): { today?: number; month?: number } {
  if (!days.length) return {};
  const today = days[days.length - 1].value;
  // 只有 14 天样本，按日均外推成整月，量级合理即可（示例不是真实账单）。
  const month = Math.round((days.reduce((sum, day) => sum + day.value, 0) / days.length) * 30 * 10) / 10;
  return { today, month };
}
