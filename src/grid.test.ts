import {describe,expect,it} from 'vitest';
import {accountLabel,dateKey,formatKwh,formatMoney,gridSummary,pickAccount,providerName,type GridAccount} from './grid';

function account(overrides:Partial<GridAccount>={}):GridAccount{
 return {id:'csg:0001',provider:'csg',phone:'138****0000',accountNo:'0301040001',address:'广州市',userName:'张三',balance:56.78,arrears:0,daily:[],bills:[],...overrides};
}

describe('gridSummary',()=>{
 const now=new Date(2026,11,22,10,0,0);
 it('marks today, yesterday and older dates in the headline label',()=>{
  expect(gridSummary(account({daily:[{date:'2026-12-22',kwh:3.2}]}),now).headlineLabel).toBe('今日用电');
  expect(gridSummary(account({daily:[{date:'2026-12-21',kwh:4}]}),now).headlineLabel).toBe('昨日用电');
  expect(gridSummary(account({daily:[{date:'2026-12-20',kwh:4}]}),now).headlineLabel).toBe('12/20 用电');
 });
 it('sums only the current month and ignores future or malformed rows',()=>{
  const summary=gridSummary(account({daily:[
   {date:'2026-11-30',kwh:9},
   {date:'2026-12-01',kwh:2.5},
   {date:'2026-12-22',kwh:3.25,temperature:11.4},
   {date:'2026-12-23',kwh:99},
   {date:'bad',kwh:1},
  ]}),now);
  expect(summary.monthKwh).toBe(5.75);
  expect(summary.latest).toEqual({date:'2026-12-22',kwh:3.25,temperature:11.4});
  expect(summary.days.map(day=>day.date)).toEqual(['2026-11-30','2026-12-01','2026-12-22']);
 });
 it('keeps at most the latest 14 days sorted ascending',()=>{
  const daily=Array.from({length:20},(_,i)=>({date:`2026-11-${String(i+1).padStart(2,'0')}`,kwh:i}));
  const summary=gridSummary(account({daily:[...daily].reverse()}),now);
  expect(summary.days).toHaveLength(14);
  expect(summary.days[0].date).toBe('2026-11-07');
  expect(summary.days[13].date).toBe('2026-11-20');
 });
 it('handles empty account and missing balance',()=>{
  expect(gridSummary(undefined,now)).toMatchObject({headlineLabel:'暂无记录',monthKwh:null,balance:null,days:[]});
  const summary=gridSummary(account({balance:null,arrears:undefined}),now);
  expect(summary.balance).toBeNull();
  expect(summary.arrears).toBeNull();
 });
});

describe('grid helpers',()=>{
 it('formats kWh and money by magnitude',()=>{
  expect(formatKwh(0.456)).toBe('0.46');
  expect(formatKwh(12.34)).toBe('12.3');
  expect(formatKwh(345.6)).toBe('346');
  expect(formatKwh(null)).toBe('--');
  expect(formatMoney(56.7)).toBe('56.70');
  expect(formatMoney(undefined)).toBe('--');
 });
 it('labels accounts by name, then address, then tail of the account number',()=>{
  expect(accountLabel(account())).toBe('张三');
  expect(accountLabel(account({userName:'',address:'广东省广州市天河区某街道一百号'})).length).toBeLessThanOrEqual(17);
  expect(accountLabel(account({userName:'',address:''}))).toBe('户号尾号 0001');
 });
 it('picks the requested account or falls back to the first one',()=>{
  const list=[account({id:'a'}),account({id:'b'})];
  expect(pickAccount(list,'b')?.id).toBe('b');
  expect(pickAccount(list,'gone')?.id).toBe('a');
  expect(pickAccount([],'a')).toBeUndefined();
 });
 it('names providers and formats a local date key',()=>{
  expect(providerName('csg')).toBe('南方电网');
  expect(providerName('sgcc')).toBe('国家电网');
  expect(dateKey(new Date(2026,0,5))).toBe('2026-01-05');
 });
});