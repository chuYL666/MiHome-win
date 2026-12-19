import {beforeEach,expect,it} from 'vitest';
import {appendPoint,CHART_BUCKET,cardPowerText,cardPowerWatts,chartSamples,clearPoints,collectMetrics,dashboardCardsKey,energySourceView,isLightDevice,latestSample,latestValue,loadPoints,mergeHistory,metricSeries,overviewCounts,readDashboardCards,readEnergySource,resolveEnergySource,writeDashboardCards,writeEnergySource} from './dashboard';
import type {Device,HomeCardStatus} from './types';
import type {DashboardEnergy} from './dashboard';

function stubStorage(){
 const map=new Map<string,string>();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:(key:string)=>map.get(key)??null,
  setItem:(key:string,value:string)=>{map.set(key,String(value));},
  removeItem:(key:string)=>{map.delete(key);},
  clear:()=>map.clear(),
 }});
}
beforeEach(()=>{stubStorage();clearPoints('home');});

function field(label:string,unit:string,value:number,extra:Partial<{live:boolean;percentage:boolean}>={}){
 return {id:`${label}:${value}`,value,text:String(value),writable:false,visible:true,live:extra.live!==false,
  format:{kind:'number',label,options:[],unit,precision:1,min:null,max:null,integral:false,percentage:!!extra.percentage},gates:[]};
}
const status=(fields:ReturnType<typeof field>[])=>({did:'d',text:'',revision:0,readStartedAt:0,fields} as unknown as HomeCardStatus);

it('aggregates readings even when the live read fell back to the cloud cache',()=>{
 const metrics=collectMetrics([
  status([field('温度','celsius',27.3),field('湿度','',89,{percentage:true}),field('功率','watt',12.3)]),
  status([field('温度','celsius',26.1),field('功率','watt',7.7),field('电量','percentage',50,{live:false})]),
 ]);
 expect(metrics.temperature).toBe(26.7);
 expect(metrics.humidity).toBe(89);
 expect(metrics.power).toBe(20);
 expect(metrics.tds).toBeUndefined();
 expect(metrics.weight).toBeUndefined();
});
it('picks the formatted live watt text for a device sheet row',()=>{
 const plug=status([field('功率','W',12.3)]);
 plug.fields![0].text='12.3W';
 expect(cardPowerText(plug)).toBe('12.3W');
 // 电压等非功率字段不该被当成实时功率显示。
 const other=status([field('电压','V',220)]);other.fields![0].text='220V';
 expect(cardPowerText(other)).toBeUndefined();
 expect(cardPowerText(undefined)).toBeUndefined();
});
it('converts the card watt text into the unit the dashboard aggregates in',()=>{
 // 看板「当前功率合计」按瓦做增量：开关动作后拿到的 12.3W 必须变成 12.3 才能相加减。
 const plug=status([field('功率','W',12.3)]);plug.fields![0].text='12.3W';
 expect(cardPowerWatts(plug)).toBe(12.3);
 const heater=status([field('功率','kW',1.5)]);heater.fields![0].text='1.5kW';
 expect(cardPowerWatts(heater)).toBe(1500);
 // 电压、湿度这些不是功率字段，不能混进合计。
 const voltage=status([field('电压','V',220)]);voltage.fields![0].text='220V';
 expect(cardPowerWatts(voltage)).toBeUndefined();
 const blank=status([field('功率','W',0)]);blank.fields![0].text='--W';
 expect(cardPowerWatts(blank)).toBeUndefined();
 const negative=status([field('功率','W',-3)]);negative.fields![0].text='-3W';
 expect(cardPowerWatts(negative)).toBeUndefined();
 expect(cardPowerWatts(undefined)).toBeUndefined();
});
it('accepts cached fields that are not marked live',()=>{
 const metrics=collectMetrics([status([field('相对湿度','',45,{percentage:true,live:false})])]);
 expect(metrics.humidity).toBe(45);
});
it('keeps water usage separate from percentages',()=>{
 const metrics=collectMetrics([status([field('用水量','L',12)])]);
 expect(metrics.water).toBe(12);
 expect(metrics.humidity).toBeUndefined();
});
it('samples once per two minute bucket and keeps the newest values',()=>{
 // 对齐到桶边界，否则 base+1s 可能跨桶，用例会随运行时刻随机失败。
 const base=Math.floor(Date.now()/120_000)*120_000;
 appendPoint('home',{at:base,temperature:20},base);
 appendPoint('home',{at:base+1_000,temperature:21,humidity:44},base+1_000);
 const points=loadPoints('home');
 expect(points.length).toBe(1);
 expect(points[0].temperature).toBe(21);
 expect(points[0].humidity).toBe(44);
 appendPoint('home',{at:base+120_000,temperature:22},base+120_000);
 expect(loadPoints('home').map(point=>point.temperature)).toEqual([21,22]);
});
it('keeps earlier readings in the bucket when the metric is missing this time',()=>{
 const base=Math.floor(Date.now()/120_000)*120_000;
 appendPoint('home',{at:base,temperature:20,humidity:50},base);
 appendPoint('home',{at:base+1_000,temperature:21},base+1_000);
 appendPoint('home',{at:base+2_000},base+2_000);
 const [point]=loadPoints('home');
 expect(point.temperature).toBe(21);
 expect(point.humidity).toBe(50);
});
it('drops samples older than the retention window',()=>{
 const now=Date.now();
 appendPoint('home',{at:now-8*24*60*60*1000,temperature:1},now-8*24*60*60*1000);
 expect(loadPoints('home')).toEqual([]);
});
it('merges cloud history into local two minute buckets',()=>{
 const now=Math.floor(Date.now()/120_000)*120_000;
 const secs=(ms:number)=>Math.floor(ms/1000);
 const points=mergeHistory('home',{
  fetchedAt:secs(now),
  temperature:[{at:secs(now-240_000),value:20},{at:secs(now-240_000)+30,value:22}],
  humidity:[{at:secs(now-120_000),value:50}],
  water:[],waterDevices:[],energyToday:null,energyMonth:null,energyDays:[],energy:[],warnings:[],
 },now);
 expect(points.map(point=>point.at)).toEqual([now-240_000,now-120_000]);
 expect(points[0].temperature).toBe(21);
 expect(points[1].humidity).toBe(50);
 expect(latestValue(points,'temperature')).toBe(21);
 expect(latestSample(points,'temperature')?.at).toBe(now-240_000);
});
it('keeps local samples and never merges daily water totals into minute buckets',()=>{
 const now=Math.floor(Date.now()/120_000)*120_000;
 appendPoint('home',{at:now,temperature:30},now);
 const secs=(ms:number)=>Math.floor(ms/1000);
 const points=mergeHistory('home',{
  fetchedAt:secs(now),
  temperature:[],humidity:[],
  water:[{at:secs(now),value:12.4},{at:secs(now)+40,value:13.2}],
  waterDevices:[],
  energyToday:null,energyMonth:null,energyDays:[],energy:[],
  warnings:[],
 },now);
 expect(points.length).toBe(1);
 expect(points[0].temperature).toBe(30);
 expect(points[0].water).toBeUndefined();
});
it('reports the latest value and a bounded series',()=>{
 const points=[{at:1,temperature:20},{at:2,temperature:21},{at:3,power:3}];
 expect(latestValue(points,'temperature')).toBe(21);
 expect(latestValue(points,'power')).toBe(3);
 expect(latestValue(points,'humidity')).toBeUndefined();
 expect(metricSeries(points,'temperature',1)).toEqual([21]);
});
it('draws the temperature curve in half-hour buckets across three days',()=>{
 const now=Date.now(),step=15*60*1000;
 const points=[];
 // 3 天、每 15 分钟一条：聚合后应当正好是 48 点/天。
 for(let index=0;index<3*24*4;index+=1){
  points.push({at:now-3*24*60*60*1000+index*step,temperature:20+(index%2?0.4:0)});
 }
 const series=chartSamples(points,'temperature',now);
 expect(series.length).toBeGreaterThanOrEqual(142);
 expect(series.length).toBeLessThanOrEqual(145);
 expect(series.every(sample=>sample.at%CHART_BUCKET===0)).toBe(true);
 // 同一桶里两个点取平均：20 与 20.4 → 20.2。
 expect(series.some(sample=>sample.value===20.2)).toBe(true);
});
it('drops samples older than the three-day window',()=>{
 const now=Date.now();
 const series=chartSamples([
  {at:now-4*24*60*60*1000,humidity:90},
  {at:now-2*60*60*1000,humidity:40},
 ],'humidity',now);
 expect(series).toHaveLength(1);
 expect(series[0].value).toBe(40);
});
it('counts only devices that actually exist',()=>{
 const devices=[
  {did:'1',name:'灯',model:'yeelink.light.ble1',specType:'urn:miot-spec-v2:device:light:0000A001:x:1',online:true},
  {did:'2',name:'空调',model:'xiaomi.aircondition.mt5',specType:'urn:miot-spec-v2:device:air-conditioner:0000A004:x:1',online:false},
  {did:'3',name:'插座',model:'cuco.plug.v3',specType:'urn:miot-spec-v2:device:outlet:0000A002:x:1',online:true},
 ] as unknown as Device[];
 expect(overviewCounts(devices,2)).toEqual({online:2,total:3,lights:1,airs:1,plugs:1,monitors:2});
});
it('remembers which dashboard cards the user turned off, per account and home',()=>{
 stubStorage();
 const key=dashboardCardsKey('u1','home-a');
 expect(readDashboardCards(key)).toBeUndefined();
 writeDashboardCards(key,['temperature','water']);
 expect(readDashboardCards(key)).toEqual(['temperature','water']);
 expect(readDashboardCards(dashboardCardsKey('u2','home-a'))).toBeUndefined();
 // 坏数据 / 不认识的卡片名都要当没设置处理，否则看板会整块空掉。
 localStorage.setItem(key!,'{"nope":1}');
 expect(readDashboardCards(key)).toBeUndefined();
 localStorage.setItem(key!,'["temperature","nope"]');
 expect(readDashboardCards(key)).toEqual(['temperature']);
});

const energyFixture=():DashboardEnergy=>({devices:[
 {did:'padw',name:'电箱智能开关',model:'iot.switch.padw2p',today:1.2,yesterday:2.4,month:30.5,power:245,days:[{at:1,value:1.2},{at:2,value:2.4}]},
 {did:'plug',name:'书房插座',model:'cuco.plug.cp2',today:0.3,yesterday:0.2,month:6.1,power:12.5},
],today:1.5,month:36.6,power:257.5,days:[{at:1,value:1.5},{at:2,value:2.6}]});

it('energy source falls back to the whole home when the remembered device is gone',()=>{
 const {devices}=energyFixture();
 expect(resolveEnergySource('padw',devices)).toBe('padw');
 expect(resolveEnergySource('removed',devices)).toBe('all');
 expect(resolveEnergySource(undefined,devices)).toBe('all');
 expect(resolveEnergySource('all',devices)).toBe('all');
});

it('energy source view switches every number to the picked device',()=>{
 const energy=energyFixture();
 const home=energySourceView(energy,'all');
 expect([home.power,home.today,home.month]).toEqual([257.5,1.5,36.6]);
 expect(home.days).toHaveLength(2);
 const single=energySourceView(energy,'padw');
 expect([single.power,single.today,single.month]).toEqual([245,1.2,30.5]);
 expect(single.days).toEqual([{at:1,value:1.2},{at:2,value:2.4}]);
 expect(single.picked?.name).toBe('电箱智能开关');
 expect(single.stale).toBe(false);
 // 设备没有日曲线时给空数组，卡片画「暂无趋势」而不是画别人的数据。
 expect(energySourceView(energy,'plug').days).toEqual([]);
});

it('remembers the energy source across renders',()=>{
 expect(readEnergySource()).toBeUndefined();
 writeEnergySource('padw');
 expect(readEnergySource()).toBe('padw');
});

it('marks a device that fell back to the last good reading',()=>{
 const energy=energyFixture();
 energy.devices[0].stale=true;
 const single=energySourceView(energy,'padw');
 expect(single.stale).toBe(true);
 expect(single.power).toBe(245);
 // 合计视图本身不带 stale 概念，由卡片按设备逐台统计「几台上次读数」。
 expect(energySourceView(energy,'all').stale).toBe(false);
});

it('counts switch-type lamp controllers as lights without swallowing other switches',()=>{
 const base:Device={did:'a',name:'进门灯',model:'topwit.switch.iwnw01',online:true,roomId:'r',roomName:'客厅'};
 // 灯具本身照旧算灯。
 expect(isLightDevice({...base,name:'吸顶灯',model:'yeelink.light.ceiling1'})).toBe(true);
 // 只控灯的墙壁开关：规格是 switch，名字里是灯。
 expect(isLightDevice(base)).toBe(true);
 expect(isLightDevice({...base,name:'卫生间灯',model:'topwit.switch.iwnw03'})).toBe(true);
 // 不是灯的开关不能被算进来。
 expect(isLightDevice({...base,name:'热水器开关',model:'topwit.switch.iwnw04'})).toBe(false);
 expect(isLightDevice({...base,name:'书房插座',model:'cuco.plug.cp2'})).toBe(false);
 // 看板灯光数字跟着走。
 expect(overviewCounts([base,{...base,did:'b',name:'主卧灯'}],0).lights).toBe(2);
});
