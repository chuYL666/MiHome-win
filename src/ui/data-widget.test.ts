import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {dataWidgetCatalog,dataWidgetSummary,type DataWidgetData} from './data-widget';
import type {DashboardHistory} from '../dashboard';

const now=Date.UTC(2026,11,15,4,0,0);
function history(patch:Partial<DashboardHistory>={}):DashboardHistory{
 return {
  fetchedAt:Math.floor(now/1000),
  temperature:[],humidity:[],climateManual:false,
  water:[],waterDevices:[],energyDays:[],energy:[],warnings:[],
  ...patch,
 } as DashboardHistory;
}
function data(kind:DataWidgetData['kind'],patch:Partial<DashboardHistory>={}):DataWidgetData{
 return {...history(patch),kind};
}

beforeEach(()=>{vi.useFakeTimers();vi.setSystemTime(now);});
afterEach(()=>{vi.useRealTimers();});

describe('dashboard data widgets',()=>{
 it('lists exactly the four dashboard boards that can be pinned',()=>{
  expect(dataWidgetCatalog.map(item=>item.id)).toEqual(['temperature','humidity','energy','water']);
 });

 it('shows the latest temperature with its source and recent trend',()=>{
  const summary=dataWidgetSummary(data('temperature',{
   temperature:[
    {at:now/1000-3600,value:23.8},
    {at:now/1000-1800,value:24.2},
    {at:now/1000-600,value:24.6},
   ],
   climateDevice:'主卧温湿度计',
  }));
  expect(summary).toMatchObject({kind:'temperature',label:'温度',value:'24.6',unit:'°C',badge:'主卧温湿度计',stale:false,daily:false});
  expect(summary.series).toHaveLength(3);
  expect(summary.series[2].at).toBe((now/1000-600)*1000);
  expect(summary.sub).toMatch(/^最近更新 /);
 });

 it('marks stale climate readings and falls back to a dash without data',()=>{
  const stale=dataWidgetSummary(data('humidity',{humidity:[{at:now/1000-7200,value:48.5}]}));
  expect(stale).toMatchObject({value:'48.5',unit:'%',stale:true});
  expect(stale.sub).toMatch(/^更新于 /);
  const empty=dataWidgetSummary(data('temperature'));
  expect(empty).toMatchObject({value:'--',unit:'',sub:'暂无温湿度数据',series:[]});
 });

 it('prefers live power for electricity and keeps today/month as the subtitle',()=>{
  const summary=dataWidgetSummary(data('energy',{
   energyPower:1234,
   energyToday:3.4,energyMonth:88,
   energy:[{did:'a',name:'插座',model:'m'},{did:'b',name:'空调',model:'n'}],
   energyDays:[{at:now/1000-86400,value:2.1},{at:now/1000,value:3.4}],
  }));
  expect(summary).toMatchObject({value:'1.23',unit:'kW 当前功率',sub:'今日 3.40 kWh · 本月 88.0 kWh',badge:'2 台设备',daily:true});
  expect(summary.series).toHaveLength(2);
 });

 it('falls back to today energy when power is missing and explains an empty account',()=>{
  expect(dataWidgetSummary(data('energy',{energyToday:5.2,energyMonth:40}))).toMatchObject({value:'5.20',unit:'kWh 今日',sub:'本月 40.0 kWh'});
  expect(dataWidgetSummary(data('energy'))).toMatchObject({value:'--',unit:'',sub:'暂无计量设备'});
 });

 it('shows today and month water usage with daily bars',()=>{
  const summary=dataWidgetSummary(data('water',{
   waterToday:12.34,waterMonth:210,
   waterDevices:[{did:'p',name:'净水器',model:'m'}],
   water:[{at:now/1000-86400,value:10},{at:now/1000,value:12.34}],
  }));
  expect(summary).toMatchObject({kind:'water',label:'用水统计',value:'12.3',unit:'L 今日',sub:'本月 210.0 L',badge:'1 台设备',daily:true});
  expect(dataWidgetSummary(data('water'))).toMatchObject({value:'--',unit:'',sub:'暂无用水设备'});
 });
});
