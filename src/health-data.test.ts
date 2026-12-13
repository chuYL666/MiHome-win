import {describe, expect, it} from 'vitest';
import {
  HealthDataState, durationText, heartRateSummary, sleepSummary,
  stepsSummary, type HealthOverview,
} from './health-data';

const data: HealthOverview = {
  sleep: [{
    time: 1, bedtime: 1_000, wakeUpTime: 8_000, duration: 420,
    deepMinutes: 90, lightMinutes: 240, remMinutes: 80, awakeMinutes: 10,
    awakeCount: 1, avgHr: 57, avgSpo2: 96, avgBreath: 13,
  }],
  heartRate: [{time: 1, value: 60}, {time: 2, value: 80}, {time: 3, value: 70}],
  steps: [],
  stepTotals: [{time: 1, value: 8000}, {time: 2, value: 10000}],
  spo2: [{time: 1, value: 96}, {time: 2, value: 98}],
  stress: [{time: 1, value: 30}],
};

describe('health-data summaries', () => {
  it('summarizes heart rate min/avg/max', () => {
    expect(heartRateSummary(data)).toEqual({min: 60, max: 80, avg: 70, count: 3});
  });
  it('summarizes sleep and steps', () => {
    expect(sleepSummary(data)?.duration).toBe(420);
    expect(stepsSummary(data)).toEqual({today: 8000, avg: 9000, days: 2});
  });
  it('returns undefined for empty categories', () => {
    expect(heartRateSummary({...data, heartRate: []})).toBeUndefined();
    expect(stepsSummary({...data, stepTotals: []})).toBeUndefined();
  });
  it('formats duration', () => {
    expect(durationText(420)).toBe('7小时');
    expect(durationText(395)).toBe('6小时35分');
    expect(durationText(25)).toBe('25分');
  });
});

describe('HealthDataState', () => {
  it('loads both categories and reports success', async () => {
    let changed = 0;
    const state = new HealthDataState({
      healthOverview: async () => data,
      healthBodyLatest: async () => null,
    }, () => { changed++; });
    state.load();
    expect(state.loading).toBe(true);
    await new Promise(r => setTimeout(r, 0));
    expect(state.loading).toBe(false);
    expect(state.data).toBe(data);
    expect(state.error).toBe(false);
    expect(changed).toBeGreaterThan(1);
  });
  it('keeps failure non-fatal', async () => {
    const state = new HealthDataState({
      healthOverview: async () => { throw new Error('x'); },
      healthBodyLatest: async () => { throw new Error('x'); },
    }, () => {});
    state.load();
    await new Promise(r => setTimeout(r, 0));
    expect(state.error).toBe(true);
  });
});
