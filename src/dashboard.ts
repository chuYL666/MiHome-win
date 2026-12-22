import './ui/dashboard.css';
import {element} from './ui/dom';
import {dismissOutsideMenu} from './ui/dialog-dismiss';
import {dropdownSelect} from './ui/dropdown';
import type {Device,HomeCardStatus} from './types';
import type {DeviceStatusFilter} from './device-status-filter';
import type {CameraAlertDuration,CameraAlertSwitches} from './camera-alerts';
import {sampleDailySeries,sampleDailyTotals,sampleRoomSeries} from './dashboard-sample';
import {cameraCareSupported} from './camera-profiles';
import {applianceAlertSupported,type ApplianceAlertSwitches} from './appliance-alerts';
import {gridCard} from './ui/grid-card';
import type {UtilityState} from './grid';

/** 一条采样点只包含当场读到的字段，缺项留空，不做插值。 */
export interface DashboardPoint{at:number;temperature?:number;humidity?:number;power?:number;tds?:number;weight?:number;water?:number}
export type DashboardMetric='temperature'|'humidity'|'power'|'tds'|'weight'|'water';
/** 云端历史里存在的指标；功率卡已换成用电统计，体重与水质卡已移除，都不再单独取数。 */
/** 云端历史里存在的指标；用水量单独成卡（日用量），不再并进 2 分钟桶。 */
type HistoryMetric='temperature'|'humidity';
const METRICS:readonly HistoryMetric[]=['temperature','humidity'];
const FIELD_LABEL:Record<DashboardMetric,string>={temperature:'温度',humidity:'湿度',power:'功率',tds:'水质',weight:'体重',water:'用水量'};
const FIELD_UNIT:Record<DashboardMetric,string>={temperature:'°C',humidity:'%',power:'W',tds:'ppm',weight:'kg',water:'L'};
/** 能报室内温湿度的设备：温湿度计、空调、净化器、加湿器、取暖器等。 */
export function climateCandidate(device:Device):boolean{
 return /sensor|weather|hygro|thermo|temphum|temp-humidity|air-conditioner|airconditioner|acpartner|purifier|humidifier|heater/i.test(`${device.model} ${device.specType??''}`);
}
const STORAGE_KEY='mijia.desktop.dashboard.v1';
/** 2 分钟一个采样点：切回首页立刻能看到当前值，趋势也不用等太久。
 *  只留 3 天（2160 个桶）+ 余量，曲线用不到更早的点，存着只占配额。 */
const BUCKET=2*60*1000;
const RETENTION=3*24*60*60*1000;
const MAX_POINTS=2200;

type Stored={[homeId:string]:DashboardPoint[]};

function readStore():Stored{
 try{const raw=localStorage.getItem(STORAGE_KEY);if(!raw)return {};const parsed=JSON.parse(raw);return parsed&&typeof parsed==='object'?parsed as Stored:{};}catch{return {};}
}
function writeStore(store:Stored):void{
 try{localStorage.setItem(STORAGE_KEY,JSON.stringify(store));}catch{/* 配额满时保留旧数据，不影响界面 */}
}
function valid(value:unknown):value is number{return typeof value==='number'&&Number.isFinite(value);}

/** 同一 2 分钟窗口只保留一次采样，刷新页面不会堆出重复点。 */
export function appendPoint(homeId:string,point:DashboardPoint,now=Date.now()):DashboardPoint[]{
 if(!homeId)return [];
 const bucket=Math.floor(now/BUCKET)*BUCKET;
 const store=readStore();
 const points=(store[homeId]??[]).filter(entry=>valid(entry.at)&&now-entry.at<=RETENTION);
 const index=points.findIndex(entry=>entry.at===bucket);
 if(index>=0){
  const previous=points[index];
  // 同一桶里只覆盖这次真读到的指标：某一路瞬时读失败不该把刚才的值抹掉。
  const merged={...previous,at:bucket};
  let changed=false;
  for(const metric of METRICS){
   const value=point[metric];
   if(value===undefined||previous[metric]===value)continue;
   merged[metric]=value;changed=true;
  }
  // 读数没变就别重写 localStorage（每 30 秒采样一次，写一次要序列化整段历史）。
  if(!changed)return points;
  points[index]=merged;
 }else points.push({...point,at:bucket});
 points.sort((a,b)=>a.at-b.at);
 store[homeId]=points.slice(-MAX_POINTS);
 writeStore(store);
 return store[homeId];
}
export function loadPoints(homeId:string):DashboardPoint[]{
 if(!homeId)return [];
 const points=(readStore()[homeId]??[]).filter(entry=>valid(entry.at)&&Date.now()-entry.at<=RETENTION);
 return points.sort((a,b)=>a.at-b.at);
}
export function clearPoints(homeId:string):void{
 const store=readStore();delete store[homeId];writeStore(store);
}

/** 后端按指标各返回一条云端时序（时间戳是秒）。 */
export interface DashboardSample{at:number;value:number}
export interface DashboardEnergyUsage{did:string;name:string;model:string;today?:number|null;yesterday?:number|null;month?:number|null;/** 此刻的功率（W），拿不到就不填。 */power?:number|null;/** 这台设备近 14 天的日用电量（kWh），数据源切到单台时画趋势用。 */days?:{at:number;value:number}[];/** 本次没读到，用的是上一次成功取到的读数。 */stale?:boolean}
/** 单台用水设备的今日/当月用量（升）。 */
export interface DashboardWaterDevice{did:string;name:string;model:string;today?:number|null;month?:number|null}
export interface DashboardHistory{
 fetchedAt:number;
 temperature:DashboardSample[];
 humidity:DashboardSample[];
 /** 温度/湿度实际取自哪台设备，用来在卡片上标注来源。 */
 climateDevice?:string;
 /** 这份冷热数据是手动指定来源还是自动接入温湿度计。 */
 climateManual?:boolean;
 /** 近 14 天全屋每日用水量（升），直接画柱状图。 */
 water:DashboardSample[];
 /** 用水量：当日 / 当月累计（升），多台设备求和。 */
 waterToday?:number|null;
 waterMonth?:number|null;
 /** 每台用水设备的分项。 */
 waterDevices:DashboardWaterDevice[];
 /** 全屋用电：今日 / 近 30 天合计（kWh）与每台设备分项。 */
 energyToday?:number|null;
 energyMonth?:number|null;
 /** 全屋此刻的实时功率合计（W）。 */
 energyPower?:number|null;
 energyDays:DashboardSample[];
 energy:DashboardEnergyUsage[];
 warnings:string[];
}

/** 把云端历史并进本地采样：按 2 分钟桶对齐，同一桶取平均（功率求和、体重取最大）。 */
export function mergeHistory(homeId:string,history:DashboardHistory,now=Date.now()):DashboardPoint[]{
 if(!homeId)return [];
 const store=readStore();
 const byBucket=new Map<number,DashboardPoint>();
 for(const point of store[homeId]??[]){
  if(valid(point.at)&&now-point.at<=RETENTION)byBucket.set(point.at,point);
 }
 for(const metric of METRICS){
  const buckets=new Map<number,number[]>();
  for(const sample of history[metric]??[]){
   if(!valid(sample.value)||!valid(sample.at))continue;
   const at=Math.floor((sample.at*1000)/BUCKET)*BUCKET;
   if(now-at>RETENTION)continue;
   const values=buckets.get(at);
   if(values)values.push(sample.value);else buckets.set(at,[sample.value]);
  }
  for(const [at,values] of buckets){
   const total=values.reduce((sum,value)=>sum+value,0);
   byBucket.set(at,{...(byBucket.get(at)??{at}),[metric]:Math.round(total/values.length*10)/10});
  }
 }
 const merged=[...byBucket.values()].sort((a,b)=>a.at-b.at).slice(-MAX_POINTS);
 store[homeId]=merged;writeStore(store);
 return merged;
}

/** 温度、湿度、功率、用水量只认带单位的读数，聚合时取平均/求和。
 *  指定了温湿度来源设备时只认那一台；否则排除水温、目标温度这类非室温读数，
 *  免得把热水、烹饪温度混进「室内温度」。
 *  实时观测读失败时后端会退回云端缓存，这类字段 `live` 为 false 但值仍然真实，
 *  所以这里不再要求 live，否则整块看板会一直显示「--」。 */
export function collectMetrics(statuses:HomeCardStatus[]|undefined, climateDeviceId?:string):Omit<DashboardPoint,'at'>{
 const temperatures:number[]=[],humidities:number[]=[],powers:number[]=[],waters:number[]=[];
 for(const status of statuses??[]){
  if(climateDeviceId&&status.did!==climateDeviceId)continue;
  for(const field of status.fields??[]){
   if(!valid(field.value))continue;
   const unit=(field.format?.unit??'').toLowerCase();
   const label=field.format?.label??'';
   const roomTemperature=!/水温|目标|设定|设置|出水|烹饪|冷藏|冷冻|变温|机身|电池|回水/.test(label);
   if(unit==='celsius'||unit==='°c'||unit==='℃'){if(roomTemperature)temperatures.push(field.value);}
   else if(field.format?.percentage||unit==='%'||unit==='percentage'){if(/湿/.test(label))humidities.push(field.value);}
   else if(unit==='watt'||unit==='w')powers.push(field.value);
   else if(unit==='liter'||unit==='litre'||unit==='l')waters.push(field.value);
  }
 }
 const average=(values:number[])=>values.length?Math.round(values.reduce((sum,value)=>sum+value,0)/values.length*10)/10:undefined;
 return {
  temperature:average(temperatures),
  humidity:average(humidities),
  power:powers.length?Math.round(powers.reduce((sum,value)=>sum+value,0)*10)/10:undefined,
  water:waters.length?Math.round(Math.max(...waters)*10)/10:undefined,
 };
}
export function metricSeries(points:DashboardPoint[],metric:DashboardMetric,limit=24):number[]{
 const values=points.map(point=>point[metric]).filter(valid);
 return values.slice(-limit);
}
/** 和 `metricSeries` 一样，但带上每个点的时间，给悬浮提示用。 */
export function metricSamples(points:DashboardPoint[],metric:DashboardMetric,limit=24):{value:number;at:number}[]{
 const samples: {value:number;at:number}[]=[];
 for(const point of points){
  const value=point[metric];
  if(valid(value))samples.push({value,at:point.at});
 }
 return samples.slice(-limit);
}
/** 曲线用的聚合粒度：采样是 2 分钟一个点，画之前按 30 分钟取平均，
 *  3 天正好 144 个点——看得出日内节律，又不会把折线挤成一团毛刺。 */
export const CHART_BUCKET=30*60*1000;
export const CHART_WINDOW=3*24*60*60*1000;
/** 温湿度曲线：最近 3 天，每 30 分钟一个点（桶内取平均，保留一位小数）。 */
export function chartSamples(points:DashboardPoint[],metric:DashboardMetric,now=Date.now()):{value:number;at:number}[]{
 const buckets=new Map<number,{sum:number;count:number}>();
 for(const point of points){
  if(point.at<now-CHART_WINDOW||point.at>now)continue;
  const value=point[metric];
  if(!valid(value))continue;
  const key=Math.floor(point.at/CHART_BUCKET)*CHART_BUCKET;
  const cell=buckets.get(key)??{sum:0,count:0};
  cell.sum+=value;cell.count+=1;
  buckets.set(key,cell);
 }
 return [...buckets.entries()]
  .sort((a,b)=>a[0]-b[0])
  .map(([at,cell])=>({at,value:Math.round(cell.sum/cell.count*10)/10}));
}
export function latestValue(points:DashboardPoint[],metric:DashboardMetric):number|undefined{
 return latestSample(points,metric)?.value;
}
/** 同时给出这个读数的时间，用来区分「刚读到」和「几小时前的云端历史」。 */
export function latestSample(points:DashboardPoint[],metric:DashboardMetric):{value:number;at:number}|undefined{
 for(let index=points.length-1;index>=0;index-=1){
  const value=points[index][metric];
  if(valid(value))return {value,at:points[index].at};
 }
}
/** 设备分类只按型号/类型匹配，不做推测。 */
/** 灯的判定：灯具本身，以及「名字就是灯」的墙壁开关。
 *  topwit.switch.iwnw0x 这类开关在米家里是 switch 规格，只控制灯，但规格里没有 light，
 *  只按 specType 判就永远进不了「灯光」统计，看板上明明有这几路灯却一台都不数。 */
export function isLightDevice(device:Device):boolean{
 const spec=`${device.model}:${device.specType??''}`;
 if(/\.light\.|\.light$|:light:/.test(spec))return true;
 const label=`${device.name} ${device.controlGroupName??''}`;
 if(/:switch:|\.switch\./.test(spec)&&/灯|light|lamp|bulb/i.test(label))return true;
 // 米家给灯类设备配的图标；只认短标识，图标是 URL 时不算，避免误判。
 const icon=`${device.icon??''}`;
 return !icon.includes('/')&&/^(light|lamp|bulb)/i.test(icon);
}
function isLight(device:Device):boolean{return isLightDevice(device);}
function isAir(device:Device):boolean{return /air-conditioner|airconditioner|\.acpartner\./.test(`${device.specType??''}:${device.model}`);}
function isPlug(device:Device):boolean{return /plug|outlet|socket/.test(`${device.model}:${device.specType??''}`);}
/** 概览只统计账号里真实存在的设备，不做推测。 */
export function overviewCounts(devices:Device[],monitorCount:number){
 const online=devices.filter(device=>device.online).length;
 return {
  online,
  total:devices.length,
  lights:devices.filter(isLight).length,
  airs:devices.filter(isAir).length,
  plugs:devices.filter(isPlug).length,
  monitors:monitorCount,
 };
}

const SVG_NS='http://www.w3.org/2000/svg';
let sparkSeq=0;

/** 趋势曲线：折线 + 面积渐变 + 起点白点。
 *  温度/湿度的纵轴是自适应的，`minWindow` 决定最小可视窗口——温度给 0.1℃、
 *  湿度给 1%，一个刻度的起伏就能吃掉大半画面，不会缩成一条直线；
 *  上下留白只取 0.52 倍窗口，绘制区再从 5..95 铺到接近满高，
 *  让曲线铺得更满、起伏更抓眼；
 *  用电/用水按天统计，纵轴从 0 起，避免把几度电的差异放大成剧烈波动。
 *  每个采样点仍可 hover 出具体数值。 */
function sparkline(samples:{value:number;at:number}[],unit='',daily=false,hint?:string,minWindow=0):HTMLElement{
 const chart=element('div','dashboard-spark');
 if(samples.length<2){
  chart.dataset.empty='true';
  // 一个点就已经存下了，差的只是「再来一个点」——按实际间隔提示，别吓人。
  chart.append(element('span','dashboard-spark-hint',hint??(samples.length?`再等 ${BUCKET/60000} 分钟出趋势`:'正在读取当前读数')));
  return chart;
 }
 const values=samples.map(sample=>sample.value);
 let low=Math.min(...values),high=Math.max(...values);
 if(daily){
  low=0;
  high=Math.max(high,0.0001);
 }else{
  // 以数据中点为轴撑开最小窗口，再留一点余量，让曲线不贴上下边。
  const window=Math.max(high-low,minWindow,1e-4);
  const middle=(high+low)/2;
  low=middle-window*0.52;
  high=middle+window*0.52;
 }
 const span=Math.max(high-low,1e-6);
 const x=(index:number)=>2+index/(samples.length-1)*96;
 const y=(value:number)=>5+(1-(value-low)/span)*90;
 const points=values.map((value,index)=>[x(index),y(value)] as const);
 let line=`M ${points[0][0].toFixed(2)} ${points[0][1].toFixed(2)}`;
 for(let i=0;i<points.length-1;i+=1){
  const before=points[i-1]??points[i],from=points[i],to=points[i+1],after=points[i+2]??to;
  // Catmull-Rom 转三次贝塞尔：曲线经过每个采样点，又不会出现折线拐角。
  const c1x=from[0]+(to[0]-before[0])/6,c1y=from[1]+(to[1]-before[1])/6;
  const c2x=to[0]-(after[0]-from[0])/6,c2y=to[1]-(after[1]-from[1])/6;
  line+=` C ${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${to[0].toFixed(2)} ${to[1].toFixed(2)}`;
 }
 // 渐变 id 必须全局唯一，否则同页多张卡片会抢同一个 defs。
 // 渐变从曲线最高点开始向下铺：若从卡片顶端起，半透明色会盖在线上，线就发虚。
 const topY=Math.min(...points.map(point=>point[1]));
 const id=`dashboard-spark-${(sparkSeq+=1)}`;
 const svg=document.createElementNS(SVG_NS,'svg');
 svg.setAttribute('viewBox','0 0 100 100');
 svg.setAttribute('preserveAspectRatio','none');
 svg.setAttribute('class','dashboard-spark-curve');
 svg.setAttribute('aria-hidden','true');
 const defs=document.createElementNS(SVG_NS,'defs');
 const gradient=document.createElementNS(SVG_NS,'linearGradient');
 gradient.setAttribute('id',id);
 gradient.setAttribute('gradientUnits','userSpaceOnUse');
 gradient.setAttribute('x1','0');gradient.setAttribute('y1',`${Math.max(topY-2,0).toFixed(2)}`);
 gradient.setAttribute('x2','0');gradient.setAttribute('y2','100');
 for(const [offset,opacity] of [['0','0.5'],['0.65','0.14'],['1','0']] as const){
  const stop=document.createElementNS(SVG_NS,'stop');
  stop.setAttribute('offset',offset);
  stop.setAttribute('stop-color','currentColor');
  stop.setAttribute('stop-opacity',opacity);
  gradient.append(stop);
 }
 defs.append(gradient);
 const area=document.createElementNS(SVG_NS,'path');
 area.setAttribute('d',`${line} L 98 100 L 2 100 Z`);
 area.setAttribute('fill',`url(#${id})`);
 const stroke=document.createElementNS(SVG_NS,'path');
 stroke.setAttribute('d',line);
 stroke.setAttribute('class','dashboard-spark-line');
 svg.append(defs,area,stroke);
 const tip=element('span','dashboard-spark-tip');
 tip.hidden=true;
 const step=96/Math.max(samples.length-1,1);
 // 跨度超过两天就带上日期，否则 7 天里同一时刻的点会分不清是哪一天。
 const spanning=samples[samples.length-1].at-samples[0].at>2*24*60*60*1000;
 samples.forEach((sample,index)=>{
  const text=`${sample.value}${unit} · ${daily||spanning?stamp(sample.at):clock(sample.at)}`;
  const hit=document.createElementNS(SVG_NS,'rect');
  hit.setAttribute('x',(x(index)-step/2).toFixed(2));
  hit.setAttribute('y','0');
  hit.setAttribute('width',step.toFixed(2));
  hit.setAttribute('height','100');
  hit.setAttribute('fill','transparent');
  hit.addEventListener('mouseenter',()=>{
   tip.textContent=text;
   tip.hidden=false;
   tip.style.left=`${x(index)}%`;
  });
  hit.addEventListener('mouseleave',()=>{
   tip.hidden=true;
  });
  svg.append(hit);
 });
 chart.append(svg);
 // 起点白点用 DOM 定位：SVG 被横向拉伸，画在里面的圆会变成椭圆。
 const point=element('i','dashboard-spark-point');
 point.style.left=`${points[0][0]}%`;
 point.style.top=`${points[0][1]}%`;
 chart.append(point,tip);
 return chart;
}

/** 用水统计：今日 / 当月 + 近 14 天日用量，逐台明细折叠在右上角。 */
export interface DashboardWater{
 today?:number|null;
 month?:number|null;
 devices:DashboardWaterDevice[];
 days:{at:number;value:number}[];
}

/** 净水器页面查到的用水统计（升）。 */
export interface DashboardWaterUsage{
 today?:number|null;
 month?:number|null;
 days:{at:number;value:number}[];
}

function liter(value:number|undefined|null):string{
 if(typeof value!=='number'||!Number.isFinite(value))return '--';
 // 一律保留一位小数：129.5 显示成 130 会让人以为少算了半升。
 return value.toFixed(1);
}

/** 云端原始样本可能是 23.57201245917，卡片上只保留一位小数。 */
function reading(value:number):string{
 if(!Number.isFinite(value))return '--';
 const rounded=Math.round(value*10)/10;
 return Number.isInteger(rounded)?String(rounded):rounded.toFixed(1);
}

/** 用水统计卡：今日为读数，本月在下方，柱状图是每天的用量。 */
export function waterCard(water:DashboardWater|undefined,onOpen?:((did:string)=>void),fallback=false):HTMLElement{
 const card=element('article','dashboard-card');
 card.dataset.metric='water';
 // 云端历史读取失败时直接用示例数据兜底；否则仅在账号下没有设备提供用水数据时用示例曲线。
 // 要求 water 已初始化（历史取过），避免加载中误当成「无设备」而闪一下假数据。
 const allDevices=water?.devices??[];
 const demo=fallback||(!!water&&!allDevices.length&&typeof water.today!=='number'&&(water.days?.length??0)<2);
 const devices=demo?[]:allDevices;
 const head=element('header','dashboard-card-head',element('span','dashboard-card-label','用水统计'));
 if(demo){
  const badge=element('span','dashboard-card-demo','示例');
  badge.title=fallback?'云端数据暂时读取失败，这里用示例曲线展示趋势':'账号下暂无设备提供用水数据，这里用示例曲线展示趋势';
  head.append(badge);
  card.dataset.demo='true';
 }
 const list=devices.length?element('div','dashboard-energy-list'):undefined;
 if(list){
  const toggle=element('button','dashboard-energy-toggle',`${devices.length} 台设备`);
  toggle.type='button';
  toggle.dataset.focusKey='dashboard-water-toggle';
  toggle.setAttribute('aria-expanded','false');
  toggle.title='展开每台设备的用水量';
  list.hidden=true;
  toggle.addEventListener('click',()=>{
   const open=toggle.getAttribute('aria-expanded')==='true';
   toggle.setAttribute('aria-expanded',open?'false':'true');
   toggle.title=open?'展开每台设备的用水量':'收起每台设备的用水量';
   list.hidden=open;
  });
  head.append(toggle);
 }else if(!demo)head.append(element('span','dashboard-card-when',water?'暂无用水设备':'读取中'));
 card.append(head);
 const sampleDays=demo?sampleDailySeries('water'):undefined;
 const sampleTotals=sampleDays?sampleDailyTotals(sampleDays):undefined;
 const today=demo?sampleTotals?.today:typeof water?.today==='number'?water.today:undefined;
 card.append(element('p','dashboard-card-value',
  element('strong','',today===undefined?'--':liter(today)),
  element('span','dashboard-card-unit',today===undefined?'':'L 今日')));
 const month=demo?sampleTotals?.month:typeof water?.month==='number'?water.month:undefined;
 card.append(element('p','dashboard-energy-sub',`本月 ${liter(month)} L`));
 if(list){
  for(const device of devices){
   const row=element(onOpen?'button':'div',`dashboard-energy-row${onOpen?' dashboard-energy-row-link':''}`);
   if(onOpen)(row as HTMLButtonElement).type='button';
   row.append(element('span','dashboard-energy-name',device.name||device.model),
    element('span','dashboard-energy-value',`今日 ${liter(device.today)} L`));
   if(onOpen)row.addEventListener('click',()=>onOpen(device.did));
   list.append(row);
  }
  card.append(list);
 }
 card.append(sparkline(demo?(sampleDays??[]):(water?.days??[]),' L',true,'云端暂无每日用水记录'));
 return card;
}

/** 温湿度来源菜单：挂在 body 上，fixed 定位，卡片重绘或滚动时自动关闭。 */
interface ClimatePickerOptions{choices:ClimateSource[];current?:string;onPick:(did:string|null)=>void}
let climateMenu:HTMLElement|undefined,climateMenuButton:HTMLButtonElement|undefined,climateMenuDispose:()=>void=()=>{};
function closeClimateMenu():void{
 if(!climateMenu)return;
 const dispose=climateMenuDispose;climateMenuDispose=()=>{};
 const button=climateMenuButton,menu=climateMenu;
 climateMenu=undefined;climateMenuButton=undefined;
 menu.remove();
 button?.setAttribute('aria-expanded','false');
 dispose();
}
function openClimateMenu(button:HTMLButtonElement,picker:ClimatePickerOptions):void{
 if(climateMenu&&climateMenuButton===button){closeClimateMenu();return;}
 closeClimateMenu();
 const menu=element('div','dashboard-climate-menu');
 menu.setAttribute('role','menu');menu.setAttribute('aria-label','温湿度数据来源');
 const items:{did:string|null;label:string;note?:string}[]=[{did:null,label:'自动（温湿度计）'}];
 for(const choice of picker.choices)items.push({did:choice.did,label:choice.roomName?`${choice.name} · ${choice.roomName}`:choice.name,note:choice.online===false?'离线':undefined});
 for(const item of items){
  const checked=(picker.current??null)===item.did;
  const node=element('button','dashboard-climate-item');
  node.type='button';
  node.setAttribute('role','menuitemradio');
  node.setAttribute('aria-checked',String(checked));
  node.classList.toggle('is-current',checked);
  node.dataset.focusKey=`dashboard-climate-item-${item.did??'auto'}`;
  const tick=element('span','dashboard-climate-tick');tick.setAttribute('aria-hidden','true');tick.textContent=checked?'✓':'';
  node.append(tick,element('span','dashboard-climate-label',item.label));
  if(item.note)node.append(element('span','dashboard-climate-note',item.note));
  node.addEventListener('click',()=>{const did=item.did;closeClimateMenu();if(!checked)picker.onPick(did);});
  menu.append(node);
 }
 menu.addEventListener('keydown',event=>{
  if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeClimateMenu();button.focus({preventScroll:true});return;}
  if(event.key==='ArrowDown'||event.key==='ArrowUp'){
   event.preventDefault();
   const items=[...menu.querySelectorAll<HTMLButtonElement>('.dashboard-climate-item')];
   const index=items.indexOf(document.activeElement as HTMLButtonElement);
   if(!items.length)return;
   const next=event.key==='ArrowDown'?(index<0?0:(index+1)%items.length):(index<=0?items.length-1:index-1);
   items[next]?.focus({preventScroll:true});
  }
 });
 document.body.append(menu);
 const anchor=button.getBoundingClientRect(),box=menu.getBoundingClientRect(),gap=6;
 const left=Math.max(8,Math.min(anchor.right-box.width,window.innerWidth-box.width-8));
 const below=anchor.bottom+gap+box.height<=window.innerHeight-8;
 const top=below?anchor.bottom+gap:Math.max(8,anchor.top-gap-box.height);
 menu.style.left=`${Math.round(left)}px`;
 menu.style.top=`${Math.round(top)}px`;
 button.setAttribute('aria-expanded','true');
 climateMenu=menu;climateMenuButton=button;
 const dispose=dismissOutsideMenu(button,menu,closeClimateMenu);
 const scrollClose=(event:Event)=>{if(event.target instanceof Node&&menu.contains(event.target))return;closeClimateMenu();};
 window.addEventListener('scroll',scrollClose,true);
 window.addEventListener('resize',scrollClose);
 climateMenuDispose=()=>{dispose();window.removeEventListener('scroll',scrollClose,true);window.removeEventListener('resize',scrollClose);};
 menu.querySelector<HTMLButtonElement>('.dashboard-climate-item[aria-checked="true"]')?.focus({preventScroll:true});
}
export function metricCard(metric:DashboardMetric,points:DashboardPoint[],climate?:{device?:string;manual?:boolean},picker?:{choices?:ClimateSource[];current?:string;onPick?:(did:string|null)=>void},fallback=false):HTMLElement{
 const latest=latestSample(points,metric);
 let series=chartSamples(points,metric);
 let value=latest?.value;
 const card=element('article','dashboard-card');
 card.dataset.metric=metric;
 // 账号下没有任何设备为这项提供数据（一个读数都没有）时，用示例曲线把卡片填满，
 // 并明确标注「示例」，让人能预览趋势又不误当成真实读数。
 // 要求 climate 已初始化（历史取过）且没有指定温湿度来源设备，避免加载瞬间闪假数据。
 const demo=(metric==='temperature'||metric==='humidity')&&(fallback||(value===undefined&&!!climate&&!climate.device));
 const head=element('header','dashboard-card-head',element('span','dashboard-card-label',FIELD_LABEL[metric]));
 if(demo){
  series=sampleRoomSeries(metric);
  const last=series[series.length-1]?.value;
  if(last!==undefined)value=last;
  const badge=element('span','dashboard-card-demo','示例');
  badge.title=fallback?'云端数据暂时读取失败，这里用示例曲线展示趋势':'账号下暂无设备提供这项数据，这里用示例曲线展示趋势';
  head.append(badge);
  card.dataset.demo='true';
 }else if((metric==='temperature'||metric==='humidity')&&picker?.onPick){
  // 温湿度来源直接在看板卡片右上角切换，不再去设置页里找。
  const choices=picker.choices??[];
  const current=picker.current;
  const chosen=current?choices.find(choice=>choice.did===current):undefined;
  const label=chosen?.name??(current?(climate?.device??'已移除的设备'):(climate?.device??'自动'));
  const source=element('button','dashboard-card-source dashboard-card-source-button',
   element('span','dashboard-card-source-text',label));
  source.type='button';
  source.dataset.focusKey=`dashboard-climate-${metric}`;
  source.setAttribute('aria-haspopup','menu');
  source.setAttribute('aria-expanded','false');
  source.setAttribute('aria-label',`温湿度数据来源：${label}，点击切换`);
  source.title=current?`读数来源：${label}（手动指定），点击切换`:`读数来源：${label}${climate?.device?'（自动接入的温湿度计）':'（自动）'}，点击切换`;
  source.addEventListener('click',event=>{event.stopPropagation();openClimateMenu(source,{choices,current,onPick:picker.onPick!});});
  head.append(source);
 }else if(climate?.device&&(metric==='temperature'||metric==='humidity')){
  // 标出读数来自哪台设备，避免「看板温度跟我桌上的温湿度计对不上」时无从判断。
  const source=element('span','dashboard-card-source',climate.device);
  source.title=climate.manual?`读数来源：${climate.device}（手动指定）`:`读数来源：${climate.device}（自动接入的温湿度计）`;
  head.append(source);
 }
 // 超过 30 分钟没更新就在标题右边标出读数时刻，别把旧值当成当前值。
 if(!demo&&latest&&Date.now()-latest.at>30*60*1000){
  const when=new Date(latest.at);
  head.append(element('span','dashboard-card-when',`${String(when.getHours()).padStart(2,'0')}:${String(when.getMinutes()).padStart(2,'0')}`));
  card.dataset.stale='true';
 }
 card.append(head);
 card.append(element('p','dashboard-card-value',
  element('strong','',value===undefined?'--':reading(value)),
  element('span','dashboard-card-unit',value===undefined?'':FIELD_UNIT[metric])));
 // 温度窗口 0.1℃、湿度 1%：0.1℃ / 1% 的起伏也要看得出来。
 card.append(sparkline(series,FIELD_UNIT[metric],false,undefined,metric==='temperature'?0.1:1));
 return card;
}

/** 用电统计：全屋合计 + 每台设备分项。 */
export interface DashboardEnergy{
 devices:DashboardEnergyUsage[];
 today?:number|null;
 month?:number|null;
 /** 全屋此刻的实时功率合计（W）。 */
 power?:number|null;
 /** 近 14 天的全屋日用电量（kWh）。 */
 days:{at:number;value:number}[];
}

function kwh(value:number):string{
 if(!Number.isFinite(value))return '--';
 if(value>=100)return value.toFixed(0);
 if(value>=10)return value.toFixed(1);
 return value.toFixed(2);
}
/** 功率按量级换单位：上千瓦用 kW，三位数不留小数，小功率保留一位。 */
function powerText(value:number):{text:string;unit:string}{
 if(!Number.isFinite(value)||value<0)return {text:'--',unit:''};
 if(value>=1000)return {text:(value/1000).toFixed(2),unit:'kW'};
 if(value>=100)return {text:String(Math.round(value)),unit:'W'};
 return {text:value.toFixed(1),unit:'W'};
}

/** 用电统计卡：默认看全部设备合计，也可以把数据源切到某一台设备单独看。 */
export const ENERGY_SOURCE_KEY='mijia.dashboard-energy-source.v1';
export function readEnergySource():string|undefined{try{return localStorage.getItem(ENERGY_SOURCE_KEY)||undefined;}catch{return undefined;}}
export function writeEnergySource(did:string):void{try{localStorage.setItem(ENERGY_SOURCE_KEY,did);}catch{/* 存不下也不影响这次选择。 */}}
/** 记住的那台设备不在了（换家庭、拆了）就退回「全部设备」，别显示成空卡。 */
export function resolveEnergySource(stored:string|undefined,devices:readonly DashboardEnergyUsage[]):string{
 return stored&&stored!=='all'&&devices.some(device=>device.did===stored)?stored:'all';
}
/** 用电统计的一屏数据：`all` 取全屋合计，否则只取选中那台设备。 */
export function energySourceView(energy:DashboardEnergy|undefined,source:string):{picked?:DashboardEnergyUsage;power?:number|null;today?:number|null;month?:number|null;days:{at:number;value:number}[];stale:boolean}{
 const devices=energy?.devices??[];
 const picked=source==='all'?undefined:devices.find(device=>device.did===source);
 return {
  picked,
  power:picked?picked.power:energy?.power,
  today:picked?picked.today:energy?.today,
  month:picked?picked.month:energy?.month,
  days:picked?(picked.days??[]):(energy?.days??[]),
  stale:!!picked?.stale,
 };
}
export function energyCard(energy:DashboardEnergy|undefined,onOpen?:((did:string)=>void),fallback=false):HTMLElement{
 const card=element('article','dashboard-card dashboard-energy');
 card.dataset.metric='energy';
 // 云端历史读取失败时用示例数据兜底；否则仅在账号下没有设备提供用电数据时用示例曲线。
 // 要求 energy 已初始化（历史取过），避免加载中误当成「无设备」而闪一下假数据。
 const allDevices=energy?.devices??[];
 const demo=fallback||(!!energy&&!allDevices.length&&typeof energy.today!=='number'&&typeof energy.power!=='number'&&(energy?.days?.length??0)<2);
 const devices=demo?[]:allDevices;
 const sampleDays=demo?sampleDailySeries('energy'):undefined;
 const sampleTotals=sampleDays?sampleDailyTotals(sampleDays):undefined;
 // 记住上次选的数据源；那台设备不在清单里（换家庭、拔掉了）就退回全部设备。
 let source=resolveEnergySource(readEnergySource(),devices);
 const paint=()=>{
  card.replaceChildren();
  const view=energySourceView(energy,source),picked=view.picked;
  // 标题和数据源选择挨在一起放左边，逐台明细的「N 台设备」留在最右，中间不留空档。
  const head=element('header','dashboard-card-head dashboard-energy-head');
  const lead=element('div','dashboard-energy-lead',
   element('span','dashboard-card-label','用电统计'));
  if(demo){
   const badge=element('span','dashboard-card-demo','示例');
   badge.title=fallback?'云端数据暂时读取失败，这里用示例曲线展示趋势':'账号下暂无设备提供用电数据，这里用示例曲线展示趋势';
   lead.append(badge);
   card.dataset.demo='true';
  }
  // 数据源切换只在真有可选设备时出现；单台设备时也不用给选择器。
  if(devices.length>1){
   const picker=dropdownSelect({
    label:'用电统计数据源',
    className:'dashboard-energy-source',
    value:source,
    options:[{value:'all',label:'全部设备'},...devices.map(device=>({value:device.did,label:device.name||device.model}))],
    change:next=>{source=next;writeEnergySource(source);paint();},
   });
   picker.title='切换用电统计的数据源';
   lead.append(picker);
  }
  head.append(lead);
  // 逐台明细默认折叠，点右上角设备数才展开，卡片先只留两个总数。
  const list=devices.length&&!picked?element('div','dashboard-energy-list'):undefined;
  if(list){
   const toggle=element('button','dashboard-energy-toggle',`${devices.length} 台设备`);
   toggle.type='button';
   toggle.dataset.focusKey='dashboard-energy-toggle';
   toggle.setAttribute('aria-expanded','false');
   toggle.title='展开每台设备的用电量';
   list.hidden=true;
   toggle.addEventListener('click',()=>{
    const open=toggle.getAttribute('aria-expanded')==='true';
    toggle.setAttribute('aria-expanded',open?'false':'true');
    toggle.title=open?'展开每台设备的用电量':'收起每台设备的用电量';
    list.hidden=open;
   });
   head.append(toggle);
  }else if(!devices.length&&!demo)head.append(element('span','dashboard-card-when','暂无计量设备'));
  card.append(head);
  // 选中单台时，功率、今日、本月、曲线都只看那一台；合计则沿用全屋汇总。
  const power=typeof view.power==='number'&&Number.isFinite(view.power)?view.power:undefined;
  const today=demo?sampleTotals?.today:typeof view.today==='number'?view.today:undefined;
  const month=demo?sampleTotals?.month:typeof view.month==='number'?view.month:undefined;
  // 主数值是「此刻在跑的功率」，电量是累计值，放副标。
  // 示例状态没有「当前功率」这一概念，主数值直接用「今日」电量。
  const watts=demo||typeof power!=='number'||!Number.isFinite(power)?undefined:powerText(power);
  card.append(element('p','dashboard-card-value',
   element('strong','',watts?watts.text:today===undefined?'--':kwh(today)),
   element('span','dashboard-card-unit',watts?`${watts.unit} 当前功率`:today===undefined?'':'kWh 今日')));
  // 单台用的是上次读数时在副标直接说明；合计则报一句有几台是上次读数。
  const staleTotal=devices.filter(device=>device.stale).length;
  const staleNote=picked?(view.stale?'上次读数':null):(staleTotal?`${staleTotal} 台上次读数`:null);
  const facts=[today===undefined?null:`今日 ${kwh(today)} kWh`,month===undefined?null:`本月 ${kwh(month)} kWh`,staleNote].filter(Boolean).join(' · ');
  if(facts)card.append(element('p','dashboard-energy-sub',facts));
  if(list){
   for(const device of devices.slice(0,6)){
    const row=element(onOpen?'button':'div',`dashboard-energy-row${onOpen?' dashboard-energy-row-link':''}`);
    if(onOpen)(row as HTMLButtonElement).type='button';
    // 每台设备一行：实时功率（有的话）· 今日电量 · 本月 1 号至今的累计电量。
    const value=element('span','dashboard-energy-value');
    if(typeof device.power==='number'){
     const watts=powerText(device.power);
     value.append(element('span','dashboard-energy-seg',`${watts.text} ${watts.unit}`));
    }
    value.append(element('span','dashboard-energy-seg',`今日 ${typeof device.today==='number'?`${kwh(device.today)} kWh`:'--'}`),
     element('span','dashboard-energy-seg dashboard-energy-month',`本月 ${typeof device.month==='number'?`${kwh(device.month)} kWh`:'--'}`));
    const name=element('span','dashboard-energy-name',element('span','dashboard-energy-name-text',device.name||device.model));
   if(device.stale){const tag=element('span','dashboard-energy-stale','上次');tag.title='这次没读到，显示的是上一次成功取到的读数';name.append(tag);}
   row.append(name,value);
    if(onOpen)row.addEventListener('click',()=>onOpen(device.did));
    list.append(row);
   }
   card.append(list);
  }
  // 每日用电量：纵轴从 0 起，长度就是当天的总量，14 天连着看趋势。
  const days=demo?(sampleDays??[]):view.days;
  const hint=days.length>=1?undefined:picked?'还没有这台设备的日用电记录':'近 14 天每日用电';
  card.append(sparkline(days,' kWh',true,hint));
 };
 paint();
 return card;
}

/** 看板清单里每台设备的开关读数与写入通道。 */
export interface DashboardDeviceState{on:boolean|null;pending?:boolean;readOnly?:boolean;source?:string;power?:string;model?:string;/** 直接写属性用的通道（首页卡片或共享设备探测到的 on）。 */binding?:{siid:number;piid:number};/** 写入要用的家庭 id（共享设备用施主家庭）。 */homeId?:string}
export interface DashboardModel{points:DashboardPoint[];devices:Device[];monitors:Device[];energy?:DashboardEnergy;water?:DashboardWater;/** 温度/湿度的来源设备（手动指定或自动接入的温湿度计）。 */climate?:{device?:string;manual?:boolean};/** 每台设备当前的开关状态，供分类清单显示和直接开关。 */deviceStates?:Record<string,DashboardDeviceState>;/** 共享设备的 did：清单里在设备名后挂「共享」标签，和家庭自有设备区分。 */sharedIds?:ReadonlySet<string>;/** 「监控」清单里要列设备的范围：九宫格监控的全部摄像头，再补上支持看家助手的其他摄像头（含未加入九宫格的），保证清单与「N 台工作中」的统计口径一致，每台能弹气泡的摄像头也都有开关。统计数字仍用 monitors。 */alertDevices?:Device[]}

/** 从首页卡片状态里取设备已格式化的实时功率文案（如「12.3W」），看板清单直接复用。 */
export function cardPowerText(status:HomeCardStatus|undefined):string|undefined{
 const field=powerField(status);
 return typeof field?.text==='string'?field.text.trim():undefined;
}
/** 同一份功率读数换成瓦数：看板「当前功率合计」按瓦做增量，开关动作后要马上改这个数。 */
export function cardPowerWatts(status:HomeCardStatus|undefined):number|undefined{
 const text=cardPowerText(status);
 if(!text)return;
 const match=/-?\d+(?:\.\d+)?/.exec(text);
 if(!match)return;
 const value=Number(match[0]);
 if(!Number.isFinite(value)||value<0)return;
 // 少数大功率设备按 kW 报（`\bW\b` 认不出 kW，这里单独放宽）。
 return /kw|千瓦/i.test(powerField(status)?.format?.unit??'W')?Math.round(value*1000*10)/10:value;
}
/** 认「功率」这一路字段，单位 W / kW 都算；电压、电流等不进来。 */
function powerField(status:HomeCardStatus|undefined){
 return status?.fields?.find(field=>field.visible&&/w|瓦/i.test(field.format?.unit??'')&&/功率/.test(field.format?.label??'')&&typeof field.text==='string'&&field.text.trim());
}
/** 与首页图标卡片、九宫格摄像头共用同一份在线/离线筛选偏好。 */
export type DashboardStatusFilter=DeviceStatusFilter;
export interface DashboardOptions{onRefresh?:()=>void;/** 云端历史读取失败时四张统计卡统一用示例数据兜底并标注「示例」。 */historyUnavailable?:boolean;/** 从统计清单里点设备，直接打开它的卡片页。 */onOpenDevice?:(did:string)=>void;/** 在清单里直接开关设备（看板上的灯光/空调/插座）。 */onToggleDevice?:(did:string,on:boolean)=>void;/** 卡片显示偏好按 账号 + 家庭 存，和分屏档位一致。 */account?:string;homeId?:string;/** 「在线设备」清单里的勾选：同时控制首页设备图标卡片。 */statusFilter?:DashboardStatusFilter;onDeviceStatusFilter?:(show:DashboardStatusFilter)=>void;/** 每台摄像头的看家助手气泡通知开关。 */alertSwitches?:CameraAlertSwitches;onAlertSwitch?:(did:string,on:boolean)=>void;/** 气泡停留时长（7/25 秒），在监控清单头部切换。 */alertDuration?:CameraAlertDuration;onAlertDuration?:(value:CameraAlertDuration)=>void;
 /** 洗衣机/电饭锅等工作完成气泡：每台家电一个开关，默认关闭。 */applianceAlertSwitches?:ApplianceAlertSwitches;onApplianceAlertSwitch?:(did:string,on:boolean)=>void;/** 只能盯本家庭设备的完成气泡：共享设备没有可轮询的上下文，不显示铃铛。 */applianceAlertDids?:ReadonlySet<string>;
 /** 数据看板固定到桌面的状态：四张统计卡各自可固定/取消。 */widgetPins?:{supported:boolean;enabled:boolean;pinned:ReadonlySet<DashboardCard>;toggle:(card:DashboardCard)=>void}
 /** 电网卡片：账号与缓存的逐日用电；在卡片里添加/移除账号后回传新状态。 */
 grid?:UtilityState;gridSelected?:string;onGridSelect?:(id:string)=>void;onGridChanged?:(state:UtilityState)=>void;onGridRefresh?:()=>void;
 /** 温湿度卡片右上角的来源切换：可选设备、当前偏好和切换回调。 */climateSources?:ClimateSource[];climateSelected?:string;onClimateDevice?:(did:string|null)=>void}
/** 温湿度卡片右上角可选的来源设备。 */
export interface ClimateSource{did:string;name:string;roomName?:string;online?:boolean}

/** 看板上可开关的四张统计卡片。 */
export type DashboardCard='temperature'|'humidity'|'energy'|'water'|'grid';
export const dashboardCardList:readonly {id:DashboardCard;label:string}[]=[
 {id:'temperature',label:'温度'},
 {id:'humidity',label:'湿度'},
 {id:'energy',label:'用电统计'},
 {id:'water',label:'用水统计'},
 {id:'grid',label:'电网'},
];

export function dashboardCardsKey(account:string|undefined,homeId:string|undefined):string|undefined {
 if(account)return `mijia.dashboard-cards.v1:${JSON.stringify([account,homeId??''])}`;
}

/** `undefined` 表示用户还没关过任何卡片，四张全显示。 */
export function readDashboardCards(key:string|undefined):DashboardCard[]|undefined {
 if(!key)return;
 try{
  const raw=localStorage.getItem(key);
  if(raw===null)return;
  const value=JSON.parse(raw);
  if(!Array.isArray(value))return;
  return value.filter((item):item is DashboardCard=>dashboardCardList.some(card=>card.id===item));
 }catch{/* 坏数据就当没设置过，全部显示。 */}
}

export function writeDashboardCards(key:string|undefined,cards:readonly DashboardCard[]):void {
 if(key)try{localStorage.setItem(key,JSON.stringify([...cards]));}catch{/* 存不下也不影响这次显示。 */}
}


let sheet:HTMLElement|undefined;
/** 当前开着的清单标题：设备列表刷新后据此把清单换成新数据（在线/离线要跟着变）。 */
let openSheetTitle:string|undefined;
/** 点开统计数字后的设备清单：关闭即销毁，不常驻 DOM。 */
export function closeDeviceSheet():void{sheet?.remove();sheet=undefined;openSheetTitle=undefined;}

interface DeviceSheetOptions{
 onOpen?:(did:string)=>void;
 filter?:boolean;
 status?:DashboardStatusFilter;
 onStatusChange?:(show:DashboardStatusFilter)=>void;
 states?:Record<string,DashboardDeviceState>;
 /** 共享设备 did 集合，决定名字后是否显示「共享」标签。 */
 sharedIds?:ReadonlySet<string>;
 onToggle?:(did:string,on:boolean)=>void;
 /** 清单是否允许开关：只有灯光/空调/插座传 true，在线统计和监控清单都不给开关。 */
 allowToggle?:boolean;
 /** 看家助手气泡通知开关：只有摄像头清单有。 */
 alertSwitches?:CameraAlertSwitches;
 onAlertSwitch?:(did:string,on:boolean)=>void;
 /** 气泡停留时长与切换回调：只在摄像头清单头部渲染。 */
 alertDuration?:CameraAlertDuration;
 onAlertDuration?:(value:CameraAlertDuration)=>void;
 /** 洗衣机/电饭锅等工作完成气泡开关（在线设备清单和其他清单里出现时都显示）。 */
 applianceAlertSwitches?:ApplianceAlertSwitches;
 onApplianceAlertSwitch?:(did:string,on:boolean)=>void;
 applianceAlertDids?:ReadonlySet<string>;
}
/** 气泡通知开关上的铃铛：开着是铃铛，关掉是同一个铃铛加一道斜线。 */
function alertBellIcon(on:boolean):SVGSVGElement{
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');
 svg.dataset.iconName=on?'dashboard:alert-bell-on':'dashboard:alert-bell-off';
 const bell=document.createElementNS(ns,'path');
 bell.setAttribute('d','M12 4a4.7 4.7 0 0 0-4.7 4.7v3L5.8 14.4h12.4l-1.5-2.7v-3A4.7 4.7 0 0 0 12 4Z');
 bell.setAttribute('fill','none');bell.setAttribute('stroke','currentColor');bell.setAttribute('stroke-width','1.8');bell.setAttribute('stroke-linejoin','round');
 const clapper=document.createElementNS(ns,'path');
 clapper.setAttribute('d','M10 17.4a2 2 0 0 0 4 0');
 clapper.setAttribute('fill','none');clapper.setAttribute('stroke','currentColor');clapper.setAttribute('stroke-width','1.8');clapper.setAttribute('stroke-linecap','round');
 svg.append(bell,clapper);
 if(!on){
  const slash=document.createElementNS(ns,'path');
  slash.setAttribute('d','M4.8 4 19.2 20');
  slash.setAttribute('stroke','currentColor');slash.setAttribute('stroke-width','1.8');slash.setAttribute('stroke-linecap','round');
  svg.append(slash);
 }
 return svg;
}
/** 气泡时长切换条：两档分段按钮，当前档位高亮。整条不抢焦点，点了只调 onAlertDuration。 */
function alertDurationBar(current:CameraAlertDuration,change:(value:CameraAlertDuration)=>void):HTMLElement{
 const bar=element('div','dashboard-sheet-duration',
  element('span','dashboard-sheet-duration-label','气泡停留'));
 const group=element('div','dashboard-sheet-duration-group');
 group.setAttribute('role','group');
 group.setAttribute('aria-label','气泡停留时长');
 for(const seconds of [7,25]as const){
  const option=element('button',`dashboard-sheet-duration-option${seconds===current?' checked':''}`,seconds===7?'约 7 秒':'约 25 秒');
  option.type='button';
  option.setAttribute('aria-pressed',String(seconds===current));
  option.dataset.focusKey=`dashboard-sheet-duration-${seconds}`;
  option.addEventListener('click',()=>{
   if(seconds===current)return;
   change(seconds);
   // 重画前先把这条的状态翻过来，避免等看板重绘的间隙按钮还是旧的。
   for(const node of group.querySelectorAll<HTMLButtonElement>('.dashboard-sheet-duration-option')){
    const on=node===option;node.classList.toggle('checked',on);node.setAttribute('aria-pressed',String(on));
   }
  });
  group.append(option);
 }
 bar.append(group);
 return bar;
}
function deviceSheet(title:string,devices:Device[],options:DeviceSheetOptions={}):void{
 const {onOpen,filter=false,status,onStatusChange,states,sharedIds,onToggle,alertSwitches,onAlertSwitch,applianceAlertSwitches,onApplianceAlertSwitch,applianceAlertDids}=options;
 // 「在线设备」只是统计清单：只列在线/离线和型号，不给开关；
 // 「监控」摄像头没有电源开关，只有看家助手的气泡通知开关；
 // 灯光/空调/插座这三类清单才显示电源开关。
 const showToggle=!filter&&options.allowToggle===true&&!!onToggle;
 const showAlert=!filter&&!!onAlertSwitch;
 closeDeviceSheet();
 openSheetTitle=title;
 const overlay=element('div','dashboard-sheet');
 const panel=element('section','dashboard-sheet-panel');
 panel.setAttribute('role','dialog');
 panel.setAttribute('aria-label',title);
 const count=element('span','dashboard-sheet-count',`${devices.length} 台`);
 // 不做「关闭」按钮：点遮罩、按 Esc 都能关，多一个按钮只是重复。
 panel.append(element('header','dashboard-sheet-head',
  element('h3','dashboard-sheet-title',title),
  count));
 // 摄像头清单额外给一个气泡时长切换：Windows 气泡只有短(约7秒)/长(约25秒)两档，
 // 用户按「想不想多看一会儿」自己选。放在头部，和每台设备的铃铛开关同屏。
 if(showAlert&&options.onAlertDuration)panel.append(alertDurationBar(options.alertDuration??7,options.onAlertDuration));
 const list=element('div','dashboard-sheet-list');
 // 清单列的是该品类下的全部设备，所以「在线」和「正在工作」分别写清楚。
 const metaText=(device:Device,on:boolean|null):string=>{
  const state=states?.[device.did];
  // 型号放在来源前面：前几版清单里「型号 · 房间 · 在线」这种一眼能认出设备的样式。
  const parts=[device.model||state?.model,state?.source??device.roomName];
  parts.push(device.online?'在线':'离线');
  if(device.online&&on!==null)parts.push(on?'正在工作':'已关闭');
  // 带功率统计的设备把实时读数一起列出来，和自己的设备/共享设备一致。
  if(state?.power)parts.push(state.power);
  return parts.filter(Boolean).join(' · ');
 };
 // 工作中 → 在线（关着）→ 离线，三级降序。
 const rankOf=(device:Device):number=>{
  if(!device.online)return 2;
  return states?.[device.did]?.on===true?0:1;
 };
 // 名称右侧挂「共享」小标签：同一张清单里自家设备和别人共享过来的设备一眼分开。
 const nameLabel=(device:Device,shared:boolean):HTMLElement=>{
  const name=element('span','dashboard-sheet-name');
  name.append(element('span','dashboard-sheet-name-text',device.name||device.model));
  if(shared)name.append(element('span','dashboard-sheet-tag','共享'));
  return name;
 };
 const rowFor=(device:Device)=>{
  const state=states?.[device.did],on=state?.on??null;
  const row=element('div','dashboard-sheet-row');
  row.dataset.online=device.online?'true':'false';
  row.dataset.rank=['working','idle','offline'][rankOf(device)];
  row.append(element('span','dashboard-sheet-dot'));
  // 名字区域单独做成按钮：点名字进设备页，右边的开关只管开关，互不干扰。
  const main=element(onOpen?'button':'div',`dashboard-sheet-main${onOpen?' dashboard-sheet-main-link':''}`);
  if(onOpen)(main as HTMLButtonElement).type='button';
  main.append(
   nameLabel(device,!!sharedIds?.has(device.did)||!!state?.source),
   element('span','dashboard-sheet-meta',metaText(device,on)));
  if(onOpen){
   main.title=`打开 ${device.name||device.model}`;
   main.addEventListener('click',()=>{
    closeDeviceSheet();
    onOpen(device.did);
   });
  }
  row.append(main);
  // 右侧铃铛按钮先收起来：离线设备把铃铛挪到「离线」文字前面，和在线设备的
  // 右侧控件顺序相反（开关/状态在铃铛左），这里统一在下面挂到行尾。
  const alerts:HTMLElement[]=[];
  // 在线设备一律给开关：吊扇/风扇这类设备常常没有首页卡片读数（on=null），
  // 以前因此退化成一行「在线」，看起来像有的有开关有的没有。默认按关闭显示。
  if(showToggle&&device.online){
   const toggle=element('button',`dashboard-sheet-switch${on?' checked':''}`);
   toggle.type='button';
   toggle.setAttribute('role','switch');
   toggle.setAttribute('aria-checked',String(on));
   toggle.setAttribute('aria-label',`${device.name||device.model}：${on?'关闭':'开启'}`);
   toggle.dataset.focusKey=`dashboard-sheet-switch-${device.did}`;
   toggle.disabled=!!state?.pending||!!state?.readOnly;
   if(state?.readOnly)toggle.title='对方没有共享这台设备的控制权限';
   toggle.addEventListener('click',()=>{
    // 先本地翻状，云端写失败时下一次刷新会纠正，不用等整块看板重画。
    // 关掉后这行仍留在当前弹层里，方便点错时立刻再开回来。
    const next=!(toggle.getAttribute('aria-checked')==='true');
    toggle.setAttribute('aria-checked',String(next));
    toggle.classList.toggle('checked',next);
    toggle.setAttribute('aria-label',`${device.name||device.model}：${next?'关闭':'开启'}`);
    const meta=main.querySelector<HTMLElement>('.dashboard-sheet-meta');
    if(meta)meta.textContent=metaText(device,next);
    onToggle(device.did,next);
   });
   row.append(toggle);
  }else if(device.online){
   row.append(element('span','dashboard-sheet-state','在线'));
  }
  // 看家助手气泡通知开关：摄像头没有电源开关，这里给的是「要不要弹报警气泡」。
  // 列表里包含九宫格监控的全部机型，个别型号不支持看家助手，就没有铃铛可给。
  if(showAlert&&cameraCareSupported(device.model)){
   const alertOn=alertSwitches?.[device.did]===true;
   const alert=element('button','dashboard-sheet-alert');
   alert.type='button';
   alert.setAttribute('role','switch');
   alert.setAttribute('aria-checked',String(alertOn));
   alert.setAttribute('aria-label',`${device.name||device.model}：气泡通知${alertOn?'已开启':'已关闭'}`);
   // 默认是关的，光看铃铛不容易知道这是干什么的，悬浮时说清楚。
   alert.title=alertOn?'看家助手报警时在右下角弹气泡通知（点击关闭）':'看家助手报警时不弹气泡通知（点击开启）';
   alert.dataset.focusKey=`dashboard-sheet-alert-${device.did}`;
   alert.append(alertBellIcon(alertOn));
   alert.addEventListener('click',()=>{
    const next=!(alert.getAttribute('aria-checked')==='true');
    alert.setAttribute('aria-checked',String(next));
    alert.replaceChildren(alertBellIcon(next));
    alert.setAttribute('aria-label',`${device.name||device.model}：气泡通知${next?'已开启':'已关闭'}`);
    onAlertSwitch!(device.did,next);
   });
   alerts.push(alert);
  }
  // 洗衣机/电饭锅这些家电：工作完成时弹气泡。和摄像头铃铛同一套样式，
  // 默认关着，点亮后才会在任务结束时提醒。
  if(onApplianceAlertSwitch&&applianceAlertSupported(device)&&(!applianceAlertDids||applianceAlertDids.has(device.did))){
   const alertOn=applianceAlertSwitches?.[device.did]===true;
   const alert=element('button','dashboard-sheet-alert');
   alert.type='button';
   alert.setAttribute('role','switch');
   alert.setAttribute('aria-checked',String(alertOn));
   alert.setAttribute('aria-label',`${device.name||device.model}：完成气泡${alertOn?'已开启':'已关闭'}`);
   alert.title=alertOn?'工作完成时在右下角弹气泡通知（点击关闭）':'工作完成时不弹气泡通知（点击开启）';
   alert.dataset.focusKey=`dashboard-sheet-appliance-alert-${device.did}`;
   alert.append(alertBellIcon(alertOn));
   alert.addEventListener('click',()=>{
    const next=!(alert.getAttribute('aria-checked')==='true');
    alert.setAttribute('aria-checked',String(next));
    alert.replaceChildren(alertBellIcon(next));
    alert.setAttribute('aria-label',`${device.name||device.model}：完成气泡${next?'已开启':'已关闭'}`);
    onApplianceAlertSwitch(device.did,next);
   });
   alerts.push(alert);
  }
  // 离线设备：铃铛在「离线」文字左边，和在线设备的右侧顺序对调；其余行铃铛照旧
  // 跟在开关/状态后面，保持同一行高和点击区域。
  if(!device.online&&!showToggle){
   if(alerts.length){
    row.classList.add('is-offline-alert');
    row.append(...alerts);
   }
   row.append(element('span','dashboard-sheet-state','离线'));
  }else row.append(...alerts);
  return row;
 };
 if(filter){
  // 在线/离线勾选：默认全选，勾掉哪一类就隐藏哪一类，用来快速区分在线和离线设备。
  // 只按在线状态过滤，所以这里保持原始顺序（在线在前、离线在后）。
  const ordered=[...devices].sort((first,second)=>Number(second.online)-Number(first.online));
  const onlineDevices=ordered.filter(device=>device.online);
  const offlineDevices=ordered.filter(device=>!device.online);
  const show={...(status??{online:true,offline:true})};
  const renderList=()=>{
   list.replaceChildren();
   const visible=ordered.filter(device=>device.online?show.online:show.offline);
   for(const device of visible)list.append(rowFor(device));
   if(!devices.length)list.append(element('p','dashboard-sheet-empty','这个分类下暂时没有设备。'));
   else if(!visible.length)list.append(element('p','dashboard-sheet-empty','没有符合当前筛选条件的设备。'));
  };
  // 标题右侧报实际在线台数，不再跟着筛选显示数变：在线设备 23 / 33 台。
  count.textContent=`${onlineDevices.length} / ${devices.length} 台`;
  const filterBar=element('div','dashboard-sheet-filter');
  const toggle=(key:'online'|'offline',label:string,total:number)=>{
   const item=element('button','dashboard-sheet-filter-item');
   item.type='button';
   item.setAttribute('role','checkbox');
   const tick=element('span','dashboard-sheet-filter-tick');
   const sync=()=>{
    item.setAttribute('aria-checked',String(show[key]));
    item.classList.toggle('is-checked',show[key]);
    tick.textContent=show[key]?'✓':'';
   };
   item.append(tick,element('span','dashboard-sheet-filter-label',`${label} ${total}`));
   sync();
   item.addEventListener('click',()=>{show[key]=!show[key];sync();renderList();onStatusChange?.({...show});});
   return item;
  };
  filterBar.append(
   toggle('online','在线',onlineDevices.length),
   toggle('offline','离线',offlineDevices.length),
  );
  if(devices.length)panel.append(filterBar,list);
  else panel.append(list);
  renderList();
 }else{
  // 灯光 / 空调 / 插座清单：列出该品类下的全部设备，工作中在前、只是在线其次、离线最后。
  for(const device of [...devices].sort((first,second)=>rankOf(first)-rankOf(second)))list.append(rowFor(device));
  if(!devices.length)list.append(element('p','dashboard-sheet-empty','这个分类下暂时没有设备。'));
  panel.append(list);
 }
 overlay.append(panel);
 overlay.addEventListener('click',event=>{if(event.target===overlay)closeDeviceSheet();});
 overlay.addEventListener('keydown',event=>{if(event.key==='Escape'){event.stopPropagation();closeDeviceSheet();}});
 document.body.append(overlay);
 sheet=overlay;
 // 没有关闭按钮，直接把焦点放到第一行（名称按钮或开关）上，键盘也能操作。
 // preventScroll：聚焦不能把清单带偏，每个分类都要从顶部同一位置开始。
 panel.tabIndex=-1;
 list.scrollTop=0;
 (list.querySelector<HTMLElement>('[data-focus-key]')??panel).focus({preventScroll:true});
}

function clock(at:number|undefined):string{
 if(!at)return '';
 const date=new Date(at),hours=String(date.getHours()).padStart(2,'0'),minutes=String(date.getMinutes()).padStart(2,'0');
 return `${hours}:${minutes}`;
}

/** 按天统计的横轴标签：月/日。 */
function day(at:number|undefined):string{
 if(!at)return '';
 const date=new Date(at);
 return `${date.getMonth()+1}/${date.getDate()}`;
}
/** 跨多天的曲线：只写时刻会分不清是哪一天，补上月/日。 */
function stamp(at:number|undefined):string{
 if(!at)return '';
 return `${day(at)} ${clock(at)}`;
}

/** 概览数字的悬停提示：自己画一个，跟卡片同一套观感，也不用等系统气泡那一秒延迟。 */
let chipTip:HTMLDivElement|undefined;
let chipTipAnchor:HTMLElement|undefined;
function hideChipTip():void{
 chipTip?.remove();
 chipTip=undefined;
 chipTipAnchor=undefined;
}
function showChipTip(anchor:HTMLElement,text:string):void{
 if(chipTip&&chipTipAnchor===anchor&&chipTip.textContent===text)return;
 hideChipTip();
 const host=document.body;
 if(!host)return;
 const tip=element('div','dashboard-chip-tip',text);
 tip.setAttribute('role','tooltip');
 host.append(tip);
 const rect=anchor.getBoundingClientRect();
 const box=tip.getBoundingClientRect();
 const gap=8;
 // 上面放得下就放上面，贴顶时翻到下面；左右也收一下，气泡不出屏。
 const above=rect.top-box.height-gap>=8;
 const center=rect.left+rect.width/2;
 const left=Math.max(8,Math.min(center-box.width/2,window.innerWidth-box.width-8));
 tip.dataset.side=above?'up':'down';
 tip.style.left=`${Math.round(left)}px`;
 tip.style.top=`${Math.round(above?rect.top-box.height-gap:rect.bottom+gap)}px`;
 // 尖角始终指向被hover的那个数字，气泡贴边挪过也不会歪。
 tip.style.setProperty('--tip-arrow-x',`${Math.round(Math.max(10,Math.min(center-left,box.width-10)))}px`);
 chipTip=tip;
 chipTipAnchor=anchor;
}
// 滚动或改窗口尺寸时气泡会跟数字错位，直接收掉。
if(typeof window!=='undefined'){
 window.addEventListener('scroll',()=>hideChipTip(),true);
 window.addEventListener('resize',()=>hideChipTip());
}

export function dashboardSection(model:DashboardModel,options:DashboardOptions={}):HTMLElement{
 hideChipTip();closeClimateMenu();
 const section=element('section','dashboard');
 section.setAttribute('aria-label','数据看板');
 const head=element('div','dashboard-head',element('h2','dashboard-title','数据看板'));
 const cardsKey=dashboardCardsKey(options.account,options.homeId);
 const visibleCards=new Set<DashboardCard>(readDashboardCards(cardsKey)??dashboardCardList.map(card=>card.id));
 const cardsButton=element('button','dashboard-cards','卡片');
 cardsButton.type='button';
 cardsButton.dataset.focusKey='dashboard-cards';
 cardsButton.setAttribute('aria-haspopup','true');
 cardsButton.setAttribute('aria-expanded','false');
 head.append(cardsButton);
 let cardsMenu:HTMLElement|undefined,closeCardsMenu=()=>{};
 const cardsMenuClosed=()=>{if(!cardsMenu)return;const node=cardsMenu;cardsMenu=undefined;closeCardsMenu();closeCardsMenu=()=>{};node.remove();cardsButton.setAttribute('aria-expanded','false');cardsButton.classList.remove('is-open');};
 cardsButton.addEventListener('click',()=>{
  if(cardsMenu){cardsMenuClosed();return;}
  const menu=element('div','dashboard-cards-menu');
  menu.setAttribute('role','menu');
  menu.setAttribute('aria-label','显示的卡片');
  for(const card of dashboardCardList){
   const item=element('button','dashboard-cards-item');
   item.type='button';
   item.setAttribute('role','menuitemcheckbox');
   const tick=element('span','dashboard-cards-tick');
   tick.setAttribute('aria-hidden','true');
   item.append(tick,element('span','dashboard-cards-label',card.label));
   const sync=()=>{
    const on=visibleCards.has(card.id);
    item.setAttribute('aria-checked',String(on));
    item.classList.toggle('is-checked',on);
    tick.textContent=on?'✓':'';
   };
   sync();
   item.addEventListener('click',()=>{
    if(visibleCards.has(card.id))visibleCards.delete(card.id);
    else visibleCards.add(card.id);
    writeDashboardCards(cardsKey,dashboardCardList.map(entry=>entry.id).filter(id=>visibleCards.has(id)));
    sync();
    drawCards();
   });
   menu.append(item);
  }
  menu.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cardsMenuClosed();cardsButton.focus({preventScroll:true});}});
  head.append(menu);
  cardsMenu=menu;
  cardsButton.setAttribute('aria-expanded','true');
  cardsButton.classList.add('is-open');
  closeCardsMenu=dismissOutsideMenu(cardsButton,menu,cardsMenuClosed);
  menu.querySelector<HTMLButtonElement>('.dashboard-cards-item')?.focus({preventScroll:true});
 });
 if(options.onRefresh){
  const refresh=element('button','dashboard-refresh','立即刷新');
  refresh.type='button';
  refresh.dataset.focusKey='dashboard-refresh';
  refresh.addEventListener('click',()=>options.onRefresh!());
  head.append(refresh);
 }
 section.append(head);
 const counts=overviewCounts(model.devices,model.monitors.length);
 // 概览数字只报「正在工作」的台数；点开清单时列该品类下的全部设备，
 // 并按「工作中 → 在线（关着）→ 离线」降序排。
 const working=(device:Device)=>device.online&&model.deviceStates?.[device.did]?.on===true;
 const allLights=model.devices.filter(isLight);
 const allAirs=model.devices.filter(isAir);
 const allPlugs=model.devices.filter(isPlug);
 const lights=allLights.filter(working);
 const airs=allAirs.filter(working);
 const plugs=allPlugs.filter(working);
 // 摄像头没有开关，在线就等于在工作，所以监控只数在线的。
 const monitorsOn=model.monitors.filter(device=>device.online);
 const overview=element('div','dashboard-overview');
 // 有设备时整块可点，展开清单；一台都没有就只是数字。
 type ChipKind='filter'|'category';
 const chip=(label:string,value:string,extra:string,devices:Device[],kind:ChipKind,allowToggle=false,alert=false)=>{
  const node=element(devices.length?'button':'div','dashboard-chip',
   element('span','dashboard-chip-label',label),element('strong','',value));
  if(extra)node.append(element('span','dashboard-chip-extra',extra));
  if(devices.length){
   const heading=label;
   const tipText=`查看${label}列表`;
   (node as HTMLButtonElement).type='button';
   node.dataset.focusKey=`dashboard-chip-${label}`;
   node.setAttribute('aria-label',`${label} ${value}${extra}，${tipText}`);
   // 原生 title 的气泡是系统方框，跟界面不搭，这里改用自绘提示。
   node.addEventListener('pointerenter',()=>showChipTip(node,tipText));
   node.addEventListener('pointerleave',hideChipTip);
   node.addEventListener('focus',()=>showChipTip(node,tipText));
   node.addEventListener('blur',hideChipTip);
   node.addEventListener('click',()=>{
    hideChipTip();
    deviceSheet(heading,devices,{onOpen:options.onOpenDevice,filter:kind==='filter',status:options.statusFilter,onStatusChange:options.onDeviceStatusFilter,states:model.deviceStates,sharedIds:model.sharedIds,onToggle:options.onToggleDevice,allowToggle,alertSwitches:alert?options.alertSwitches:undefined,onAlertSwitch:alert?options.onAlertSwitch:undefined,alertDuration:alert?options.alertDuration:undefined,onAlertDuration:alert?options.onAlertDuration:undefined,applianceAlertSwitches:options.applianceAlertSwitches,onApplianceAlertSwitch:options.onApplianceAlertSwitch,applianceAlertDids:options.applianceAlertDids});
   });
  }
  return node;
 };
 overview.append(
  chip('在线设备',String(counts.online),`/ ${counts.total} 台`,model.devices,'filter'),
  chip('灯光',String(lights.length),'台工作中',allLights,'category',true),
  chip('空调',String(airs.length),'台工作中',allAirs,'category',true),
  chip('插座',String(plugs.length),'台工作中',allPlugs,'category',true),
  chip('监控',String(monitorsOn.length),'台工作中',model.alertDevices??model.monitors,'category',false,true),
 );
 section.append(overview);
 // 清单开着的时候，设备列表一刷新就按新数据重开一次：摄像头掉线了，
 // 清单不能还写着「在线」。滚动位置保留，用户看不出换过。
 if(openSheetTitle){
  const again=overview.querySelector<HTMLButtonElement>(`[data-focus-key="dashboard-chip-${openSheetTitle}"]`);
  if(!again)closeDeviceSheet();
  else{
   const title=openSheetTitle,scroll=document.querySelector<HTMLElement>('.dashboard-sheet-list')?.scrollTop??0;
   queueMicrotask(()=>{if(openSheetTitle!==title)return;again.click();const list=document.querySelector<HTMLElement>('.dashboard-sheet-list');if(list)list.scrollTop=scroll;});
  }
 }
 const grid=element('div','dashboard-grid');
 const cardsEmpty=element('p','dashboard-cards-empty','统计卡片都收起来了。点右上角「卡片」可以重新打开。');
 const drawCards=()=>{
  closeClimateMenu();
  grid.replaceChildren();
  for(const card of dashboardCardList){
   if(!visibleCards.has(card.id))continue;
   const fallback=options.historyUnavailable===true;
   const node=card.id==='energy'?energyCard(model.energy,options.onOpenDevice,fallback):card.id==='water'?waterCard(model.water,options.onOpenDevice,fallback):card.id==='grid'?gridCard(options.grid,{selectedId:options.gridSelected,onSelect:options.onGridSelect,onChanged:options.onGridChanged,onRefresh:options.onGridRefresh}):metricCard(card.id,model.points,model.climate,options.onClimateDevice?{choices:options.climateSources??[],current:options.climateSelected,onPick:options.onClimateDevice}:undefined,fallback);
   grid.append(node);
  }
  grid.hidden=!grid.childElementCount;
  cardsEmpty.hidden=!!grid.childElementCount;
 };
 drawCards();
 section.append(grid,cardsEmpty);
 return section;
}
