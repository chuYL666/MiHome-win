import {describe,expect,it} from 'vitest';
import {sampleDailySeries,sampleDailyTotals,sampleRoomSeries} from './dashboard-sample';

const now = Date.UTC(2026, 11, 14, 10, 0, 0);

describe('dashboard sample curves',()=>{
 it('fills a three day room series with a smooth daily rhythm',()=>{
  const temp=sampleRoomSeries('temperature',now);
  expect(temp.length).toBe(3*48+1); // 3 天 × 每 30 分钟一个点，含首尾两个端点
  expect(temp.every(point=>point.value>=18&&point.value<=30)).toBe(true);
  const humidity=sampleRoomSeries('humidity',now);
  expect(humidity.length).toBe(temp.length);
  expect(humidity.every(point=>point.value>=30&&point.value<=75)).toBe(true);
 });

 it('keeps the room series stable for the same moment',()=>{
  expect(sampleRoomSeries('temperature',now)).toEqual(sampleRoomSeries('temperature',now));
 });

 it('fills fourteen daily points for energy and water and derives totals from them',()=>{
  const energy=sampleDailySeries('energy',now);
  const water=sampleDailySeries('water',now);
  expect(energy).toHaveLength(14);
  expect(water).toHaveLength(14);
  expect(energy.every(point=>point.value>0&&point.value<=1.2)).toBe(true);
  expect(water.every(point=>point.value>0&&point.value<=26)).toBe(true);
  const totals=sampleDailyTotals(water);
  expect(totals.today).toBe(water[water.length-1].value);
  expect(totals.month).toBeGreaterThan(totals.today!);
 });
});
