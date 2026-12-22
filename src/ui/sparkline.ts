import {element} from './dom';

/** 与看板逐 2 分钟采样一致的桶宽，只用于空曲线时的「再等 N 分钟」提示。 */
const BUCKET=2*60*1000;
const SVG_NS='http://www.w3.org/2000/svg';
let sparkSeq=0;

/** 趋势曲线：折线 + 面积渐变 + 起点白点。
 *  温度/湿度的纵轴是自适应的，`minWindow` 决定最小可视窗口——温度给 0.1℃、
 *  湿度给 1%，一个刻度的起伏就能吃掉大半画面，不会缩成一条直线；
 *  上下留白只取 0.52 倍窗口，绘制区再从 5..95 铺到接近满高，
 *  让曲线铺得更满、起伏更抓眼；
 *  用电/用水按天统计，纵轴从 0 起，避免把几度电的差异放大成剧烈波动。
 *  每个采样点仍可 hover 出具体数值。 */
export function sparkline(samples:{value:number;at:number}[],unit='',daily=false,hint?:string,minWindow=0):HTMLElement{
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

