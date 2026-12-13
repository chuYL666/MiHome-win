import {icon} from '../icons';
import {
  clockText, durationText, heartRateSummary, sleepSummary, spo2Summary,
  stepsSummary, stressSummary, type HealthDataState, type HealthOverview,
  type VitalPoint,
} from '../health-data';
import {element} from './dom';
import './health-panel.css';

function miniBars(points: readonly VitalPoint[], tone: string): HTMLElement {
  const wrap = element('div', 'health-mini-bars');
  if (!points.length) return wrap;
  // Downsample to at most 40 bars, oldest -> newest.
  const step = Math.max(1, Math.ceil(points.length / 40));
  const sample = points.filter((_, i) => i % step === 0).slice(-40).map(p => p.value).reverse();
  const values = sample.filter(v => Number.isFinite(v));
  if (!values.length) return wrap;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  for (const value of values) {
    const bar = element('i', 'health-mini-bar');
    bar.style.height = `${Math.max(10, Math.round(((value - min) / span) * 100))}%`;
    wrap.append(bar);
  }
  wrap.dataset.tone = tone;
  return wrap;
}

function metricCard(label: string, iconName: Parameters<typeof icon>[0], tone: string,
                    value: string, unit: string, sub: string, points?: readonly VitalPoint[]): HTMLElement {
  const card = element('div', 'health-metric-card');
  card.dataset.tone = tone;
  const head = element('div', 'health-metric-head',
    element('span', 'health-metric-ico', icon(iconName)), element('span', '', label));
  const number = element('div', 'health-metric-value', value, unit ? element('small', '', unit) : null);
  const foot = element('div', 'health-metric-foot');
  foot.append(element('span', 'health-metric-sub', sub));
  if (points?.length) foot.append(miniBars(points, tone));
  card.append(head, number, foot);
  return card;
}

function sleepCard(night: NonNullable<ReturnType<typeof sleepSummary>>): HTMLElement {
  const card = element('div', 'health-sleep-card');
  const total = Math.max(1, night.deepMinutes + night.lightMinutes + night.remMinutes + night.awakeMinutes);
  const seg = (cls: string, minutes: number, label: string) => {
    const bar = element('i', 'health-sleep-seg ' + cls);
    bar.style.width = `${(minutes / total) * 100}%`;
    bar.title = `${label} ${durationText(minutes)}`;
    return bar;
  };
  const stages = element('div', 'health-sleep-stages',
    seg('deep', night.deepMinutes, '深睡'),
    seg('light', night.lightMinutes, '浅睡'),
    seg('rem', night.remMinutes, '快速眼动'),
    seg('awake', night.awakeMinutes, '清醒'));
  const legend = element('div', 'health-sleep-legend',
    element('span', '', element('i', 'health-dot deep'), `深睡 ${durationText(night.deepMinutes)}`),
    element('span', '', element('i', 'health-dot light'), `浅睡 ${durationText(night.lightMinutes)}`),
    element('span', '', element('i', 'health-dot rem'), `REM ${durationText(night.remMinutes)}`));
  const vitals: HTMLElement[] = [];
  if (night.avgHr) vitals.push(element('span', '', `心率 ${night.avgHr}`));
  if (night.avgSpo2) vitals.push(element('span', '', `血氧 ${night.avgSpo2}%`));
  if (night.avgBreath) vitals.push(element('span', '', `呼吸 ${night.avgBreath}`));
  card.append(
    element('div', 'health-card-head', element('span', 'health-card-title', icon('moon'), ' 昨晚睡眠'),
      element('span', 'health-card-time', `${clockText(night.bedtime)} – ${clockText(night.wakeUpTime)}`)),
    element('div', 'health-sleep-duration', durationText(night.duration),
      night.awakeCount ? element('small', '', `· 夜醒 ${night.awakeCount} 次`) : undefined),
    stages, legend);
  if (vitals.length) card.append(element('div', 'health-sleep-vitals', ...vitals));
  return card;
}

/** The health data section appended to the body-scale overview page. */
export function healthPanel(state: HealthDataState): HTMLElement | undefined {
  const section = element('section', 'health-panel');
  section.setAttribute('aria-label', '健康数据');
  if (state.loading && !state.data && !state.bodyLatest) {
    section.append(element('p', 'health-panel-hint', '正在读取健康数据…'));
    return section;
  }
  const data: HealthOverview | undefined = state.data;
  const hasData = data && (
    data.sleep.length || data.heartRate.length || data.stepTotals.length ||
    data.spo2.length || data.stress.length);
  if (!hasData) {
    if (state.error) {
      section.append(element('p', 'health-panel-hint', '健康数据暂不可用，请稍后重试。'));
      return section;
    }
    return undefined;
  }

  section.append(element('div', 'health-panel-title',
    element('h3', '', '健康数据'), element('span', '', '来自小米健康云 · 近30天')));

  const night = sleepSummary(data);
  if (night) section.append(sleepCard(night));

  const hr = heartRateSummary(data);
  const steps = stepsSummary(data);
  const spo2 = spo2Summary(data);
  const stress = stressSummary(data);
  const cards: HTMLElement[] = [];
  if (hr) cards.push(metricCard('心率', 'light', 'hr',
    String(hr.avg), '次/分', `最低 ${hr.min} · 最高 ${hr.max}`, data!.heartRate));
  if (steps) cards.push(metricCard('步数', 'grid', 'steps',
    steps.today.toLocaleString('zh-CN'), '步', `日均 ${steps.avg.toLocaleString('zh-CN')}`, data!.stepTotals));
  if (spo2) cards.push(metricCard('血氧', 'droplet', 'spo2',
    String(spo2.value), '%', '平均血氧饱和度', data!.spo2));
  if (stress) cards.push(metricCard('压力', 'moon', 'stress',
    String(stress.value), '', stress.value <= 30 ? '放松' : stress.value <= 60 ? '适中' : '偏高', data!.stress));
  if (cards.length) section.append(element('div', 'health-metric-grid', ...cards));

  section.append(element('p', 'health-panel-foot', '数据由小米健康同步，仅供参考，不作医疗依据。'));
  return section;
}
