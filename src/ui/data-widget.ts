import type { DashboardHistory } from '../dashboard';
import type { CardSize } from '../card-size';
import {element} from './dom';

/** 可以固定到桌面的四张首页数据看板。 */
export type DataWidgetKind='temperature'|'humidity'|'energy'|'water';
export interface DataWidgetData extends DashboardHistory{kind:DataWidgetKind}
export const dataWidgetCatalog:readonly {id:DataWidgetKind;label:string}[]=[
 {id:'temperature',label:'温度'},
 {id:'humidity',label:'湿度'},
 {id:'energy',label:'用电统计'},
 {id:'water',label:'用水统计'},
];

const SVG_NS='http://www.w3.org/2000/svg';
let gradientSeq=0;

function num(value:unknown):value is number{return typeof value==='number'&&Number.isFinite(value);}
/** 云端时序的时间戳是秒，这里统一成毫秒；已经是毫秒的也照收。 */
function samples(list:readonly {at:number;value:number}[]|undefined):{at:number;value:number}[]{
 return (list??[])
  .filter(sample=>num(sample?.at)&&num(sample?.value))
  .map(sample=>({at:sample.at<1e11?sample.at*1000:sample.at,value:sample.value}))
  .sort((a,b)=>a.at-b.at);
}
function reading(value:number):string{
 if(!Number.isFinite(value))return '--';
 const rounded=Math.round(value*10)/10;
 return Number.isInteger(rounded)?String(rounded):rounded.toFixed(1);
}
function liter(value:number):string{return value.toFixed(1);}
function kwh(value:number):string{
 if(value>=100)return value.toFixed(0);
 if(value>=10)return value.toFixed(1);
 return value.toFixed(2);
}
function powerText(value:number):{text:string;unit:string}{
 if(value>=1000)return {text:(value/1000).toFixed(2),unit:'kW'};
 if(value>=100)return {text:String(Math.round(value)),unit:'W'};
 return {text:value.toFixed(1),unit:'W'};
}
function clock(at:number):string{
 const date=new Date(at);
 return `${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}`;
}
function stamp(at:number):string{
 const date=new Date(at);
 return `${date.getMonth()+1}/${date.getDate()} ${clock(at)}`;
}

export interface DataWidgetSummary{
 kind:DataWidgetKind;
 label:string;
 value:string;
 unit:string;
 sub:string;
 /** 标题右侧的小标签：温湿度来源设备名、计量设备台数，或「示例」。 */
 badge?:string;
 stale:boolean;
 /** 折线（温湿度）或柱状（每日用电/用水）。 */
 daily:boolean;
 series:{at:number;value:number}[];
 empty:string;
}

/** 把和首页看板同源的云端历史，压成桌面卡片需要的一行读数、副标题和趋势序列。 */
export function dataWidgetSummary(data:DataWidgetData|undefined|null):DataWidgetSummary{
 const kind=data?.kind??'temperature';
 const label=dataWidgetCatalog.find(item=>item.id===kind)?.label??'数据看板';
 if(kind==='energy'){
  const series=samples(data?.energyDays).slice(-14);
  const power=num(data?.energyPower)?data.energyPower:undefined;
  const today=num(data?.energyToday)?data.energyToday:undefined;
  const month=num(data?.energyMonth)?data.energyMonth:undefined;
  const devices=data?.energy?.length??0;
  const facts=[today!==undefined?`今日 ${kwh(today)} kWh`:null,month!==undefined?`本月 ${kwh(month)} kWh`:null].filter(Boolean).join(' · ');
  if(power!==undefined){
   const watts=powerText(power);
   return {kind,label,value:watts.text,unit:`${watts.unit} 当前功率`,sub:facts||'暂无累计电量',badge:devices?`${devices} 台设备`:undefined,stale:false,daily:true,series,empty:'近 14 天每日用电'};
  }
  if(today!==undefined){
   return {kind,label,value:kwh(today),unit:'kWh 今日',sub:month!==undefined?`本月 ${kwh(month)} kWh`:'暂无本月累计',badge:devices?`${devices} 台设备`:undefined,stale:false,daily:true,series,empty:'近 14 天每日用电'};
  }
  return {kind,label,value:'--',unit:'',sub:devices?'读取中':'暂无计量设备',badge:devices?`${devices} 台设备`:undefined,stale:false,daily:true,series,empty:'近 14 天每日用电'};
 }
 if(kind==='water'){
  const series=samples(data?.water).slice(-14);
  const today=num(data?.waterToday)?data.waterToday:undefined;
  const month=num(data?.waterMonth)?data.waterMonth:undefined;
  const devices=data?.waterDevices?.length??0;
  return {
   kind,label,
   value:today!==undefined?liter(today):'--',
   unit:today!==undefined?'L 今日':'',
   sub:month!==undefined?`本月 ${liter(month)} L`:devices?'暂无本月累计':'暂无用水设备',
   badge:devices?`${devices} 台设备`:undefined,
   stale:false,daily:true,series,empty:'近 14 天每日用水',
  };
 }
 const raw=kind==='temperature'?data?.temperature:data?.humidity;
 const all=samples(raw);
 const latest=all[all.length-1];
 const unit=kind==='temperature'?'°C':'%';
 const source=data?.climateDevice??undefined;
 if(!latest){
  return {kind,label,value:'--',unit:'',sub:'暂无温湿度数据',badge:source,stale:false,daily:false,series:[],empty:'近 3 天趋势'};
 }
 const stale=Date.now()-latest.at>30*60*1000;
 return {
  kind,label,
  value:reading(latest.value),
  unit,
  sub:stale?`更新于 ${stamp(latest.at)}`:`最近更新 ${clock(latest.at)}`,
  badge:source,
  stale,daily:false,
  series:all.slice(-48),
  empty:'近 3 天趋势',
 };
}

const icons:Record<DataWidgetKind,string>={
 temperature:'M12 4a2 2 0 0 1 2 2v6.2a4 4 0 1 1-4 0V6a2 2 0 0 1 2-2Z M12 9v6.5',
 humidity:'M12 3.5c3 3.6 5.5 6.5 5.5 9.8a5.5 5.5 0 0 1-11 0C6.5 10 9 7.1 12 3.5Z',
 energy:'M13 2 5 13h6l-1 9 8-11h-6l1-9Z',
 water:'M4 8c2.4-2 4.3-2 6.7 0s4.3 2 6.7 0 M4 13c2.4-2 4.3-2 6.7 0s4.3 2 6.7 0 M4 18c2.4-2 4.3-2 6.7 0s4.3 2 6.7 0',
};
function svgIcon(kind:DataWidgetKind):SVGSVGElement{
 const svg=document.createElementNS(SVG_NS,'svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
 const path=document.createElementNS(SVG_NS,'path');
 path.setAttribute('d',icons[kind]);path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');
 path.setAttribute('stroke-width','1.8');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');
 svg.append(path);
 return svg;
}
function chevron():SVGSVGElement{
 const svg=document.createElementNS(SVG_NS,'svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
 const path=document.createElementNS(SVG_NS,'path');
 path.setAttribute('d','M6 9l6 6 6-6');path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');
 path.setAttribute('stroke-width','2');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');
 svg.append(path);
 return svg;
}

/** 趋势区：温湿度画平滑折线（带面积渐变），用电/用水画近 14 天柱状。 */
function trendChart(summary:DataWidgetSummary):HTMLElement{
 const box=element('div','data-widget-trend');
 const series=summary.series;
 if(series.length<2){
  box.dataset.empty='true';
  box.append(element('span','data-widget-empty',summary.empty));
  return box;
 }
 const svg=document.createElementNS(SVG_NS,'svg');
 svg.setAttribute('viewBox','0 0 100 100');
 svg.setAttribute('preserveAspectRatio','none');
 svg.setAttribute('aria-hidden','true');
 if(summary.daily){
  const values=series.map(sample=>Math.max(sample.value,0));
  const max=Math.max(...values,1e-6);
  const slot=100/values.length;
  const width=slot*0.58;
  values.forEach((value,index)=>{
   const height=Math.max(value/max*92,value>0?1.5:0);
   const bar=document.createElementNS(SVG_NS,'rect');
   bar.setAttribute('x',(index*slot+(slot-width)/2).toFixed(2));
   bar.setAttribute('y',(96-height).toFixed(2));
   bar.setAttribute('width',width.toFixed(2));
   bar.setAttribute('height',height.toFixed(2));
   bar.setAttribute('rx','1.4');
   bar.setAttribute('fill','currentColor');
   bar.setAttribute('opacity',index===values.length-1?'0.95':'0.4');
   svg.append(bar);
  });
 }else{
  const values=series.map(sample=>sample.value);
  let low=Math.min(...values),high=Math.max(...values);
  const minWindow=summary.kind==='temperature'?0.1:1;
  const window=Math.max(high-low,minWindow,1e-4);
  const middle=(high+low)/2;
  low=middle-window*0.54;high=middle+window*0.54;
  const span=Math.max(high-low,1e-6);
  const points=values.map((value,index)=>[2+index/(values.length-1)*96,7+(1-(value-low)/span)*86] as const);
  let line=`M ${points[0][0].toFixed(2)} ${points[0][1].toFixed(2)}`;
  for(let index=0;index<points.length-1;index+=1){
   const before=points[index-1]??points[index],from=points[index],to=points[index+1],after=points[index+2]??to;
   const c1x=from[0]+(to[0]-before[0])/6,c1y=from[1]+(to[1]-before[1])/6;
   const c2x=to[0]-(after[0]-from[0])/6,c2y=to[1]-(after[1]-from[1])/6;
   line+=` C ${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(2)} ${to[0].toFixed(2)} ${to[1].toFixed(2)}`;
  }
  const topY=Math.min(...points.map(point=>point[1]));
  const id=`data-widget-spark-${(gradientSeq+=1)}`;
  const defs=document.createElementNS(SVG_NS,'defs');
  const gradient=document.createElementNS(SVG_NS,'linearGradient');
  gradient.setAttribute('id',id);gradient.setAttribute('gradientUnits','userSpaceOnUse');
  gradient.setAttribute('x1','0');gradient.setAttribute('y1',`${Math.max(topY-2,0).toFixed(2)}`);
  gradient.setAttribute('x2','0');gradient.setAttribute('y2','100');
  for(const [offset,opacity] of [['0','0.42'],['0.7','0.12'],['1','0']]as const){
   const stop=document.createElementNS(SVG_NS,'stop');
   stop.setAttribute('offset',offset);stop.setAttribute('stop-color','currentColor');stop.setAttribute('stop-opacity',opacity);
   gradient.append(stop);
  }
  defs.append(gradient);
  const area=document.createElementNS(SVG_NS,'path');
  area.setAttribute('d',`${line} L 98 100 L 2 100 Z`);area.setAttribute('fill',`url(#${id})`);
  const stroke=document.createElementNS(SVG_NS,'path');
  stroke.setAttribute('d',line);stroke.setAttribute('fill','none');stroke.setAttribute('stroke','currentColor');
  stroke.setAttribute('stroke-width','2.2');stroke.setAttribute('stroke-linecap','round');stroke.setAttribute('stroke-linejoin','round');
  stroke.setAttribute('vector-effect','non-scaling-stroke');
  svg.append(defs,area,stroke);
 }
 box.append(svg);
 return box;
}

/** 生成一张桌面数据看板卡片；标题本身是切换菜单的入口。 */
export function dataWidgetCard(data:DataWidgetData|undefined|null,size:CardSize,onSwitch:(anchor:HTMLElement)=>void,error?:string):HTMLElement{
 const card=element('article','data-widget-card');
 const apply=(next:DataWidgetData|undefined|null,nextError?:string)=>{
  const summary=dataWidgetSummary(next);
  card.dataset.metric=summary.kind;
  card.dataset.cardSize=size;
  card.classList.toggle('is-stale',summary.stale);
  const text=next?`${summary.label} ${summary.value}${summary.unit?` ${summary.unit}`:''}`:'数据看板加载中';
  card.setAttribute('aria-label',nextError&&!next?`数据看板暂不可用：${nextError}`:text);
  card.replaceChildren();
  const body=element('div','data-widget-body');
  const head=element('header','data-widget-head');
  const kind=element('button','data-widget-kind');
  kind.type='button';kind.setAttribute('aria-haspopup','menu');kind.setAttribute('aria-expanded','false');
  kind.title='切换数据看板';kind.setAttribute('aria-label',`${summary.label}，点击切换数据看板`);
  const chip=element('span','data-widget-icon',svgIcon(summary.kind));
  kind.append(chip,element('span','data-widget-title',summary.label),element('span','data-widget-chevron',chevron()));
  kind.addEventListener('click',event=>{event.stopPropagation();onSwitch(kind);});
  head.append(kind);
  if(summary.badge)head.append(element('span','data-widget-badge',summary.badge));
  body.append(head);
  if(nextError&&!next){
   body.append(element('p','data-widget-message',nextError));
   card.append(body);
   return;
  }
  if(!next){
   body.append(element('p','data-widget-message','正在读取数据看板…'));
   card.append(body);
   return;
  }
  const value=element('p','data-widget-value',element('strong','',summary.value));
  if(summary.unit)value.append(element('span','data-widget-unit',summary.unit));
  body.append(value,element('p','data-widget-sub',summary.sub),trendChart(summary));
  card.append(body);
 };
 apply(data,error);
 return card;
}
