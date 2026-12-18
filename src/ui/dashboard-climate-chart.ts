import {element} from './dom';

/** 温湿度卡片曲线的一个采样点（毫秒时间戳）。 */
export interface ClimateSample{value:number;at:number}

const SVG_NS='http://www.w3.org/2000/svg';

interface Ticks{base:number;step:number;count:number}

/** 纵轴刻度：从数据最低点往下取整起步，步长取 1/2/5 档，网格线不超过 4 条。
 *  步长的小数位不能超过刻度文字的精度，否则 18.25 会被写成 18.3，看着像刻度不均匀。 */
function niceTicks(low:number,high:number,minSpan:number,precision:number):Ticks{
  const middle=(low+high)/2;
  const span=Math.max(high-low,minSpan,1e-6);
  low=middle-span/2;high=middle+span/2;
  const rough=span/3;
  const magnitude=10**Math.floor(Math.log10(rough));
  for(const multiple of [1,2,2.5,5,10,20,25,50,100]){
    const step=multiple*magnitude;
    const decimals=(String(Number(step.toFixed(6))).split('.')[1]??'').length;
    if(decimals>precision)continue;
    const base=Math.floor(low/step+1e-9)*step;
    const count=Math.ceil((high-base)/step-1e-9);
    if(count<=4)return {base,step,count:Math.max(count,2)};
  }
  return {base:low,step:span/3,count:3};
}

function pad(value:number):string{return String(value).padStart(2,'0');}
function stamp(at:number,withDate:boolean):string{
  const date=new Date(at);
  const time=`${pad(date.getHours())}:${pad(date.getMinutes())}`;
  return withDate?`${pad(date.getMonth()+1)}/${pad(date.getDate())} ${time}`:time;
}

/**
 * 温湿度曲线：和温湿度计详情页同一套画法——虚线网格 + 右侧刻度 + 蓝线 + 面积渐变，
 * 最高/最低点带白点与蓝色气泡，横轴标时间，鼠标移上去出读数卡片。
 * 曲线按采样点逐段相连（不额外抹平），保留温湿度计页面那种起伏的波浪感。
 */
export function climateChart(samples:ClimateSample[],unit:string,precision=1):HTMLElement{
  const chart=element('div','dashboard-wave');
  if(samples.length<2){
    chart.dataset.empty='true';
    chart.append(element('span','dashboard-wave-hint',samples.length?'再等一会儿就出趋势了':'正在读取当前读数'));
    return chart;
  }
  const values=samples.map(sample=>sample.value);
  const low=Math.min(...values),high=Math.max(...values);
  const ticks=niceTicks(low,high,unit==='%'?3:0.3,precision);
  const top=ticks.base+ticks.step*ticks.count;
  const span=Math.max(top-ticks.base,1e-6);
  const x=(index:number)=>samples.length>1?index/(samples.length-1)*100:50;
  const y=(value:number)=>Math.min(100,Math.max(0,(1-(value-ticks.base)/span)*100));
  const points=values.map((value,index)=>[x(index),y(value)] as const);
  const line=points.map((point,index)=>`${index?'L':'M'} ${point[0].toFixed(2)} ${point[1].toFixed(2)}`).join(' ');

  const svg=document.createElementNS(SVG_NS,'svg');
  svg.setAttribute('viewBox','0 0 100 100');
  svg.setAttribute('preserveAspectRatio','none');
  svg.setAttribute('class','dashboard-wave-svg');
  svg.setAttribute('aria-hidden','true');
  const defs=document.createElementNS(SVG_NS,'defs');
  const gradient=document.createElementNS(SVG_NS,'linearGradient');
  const id=`dashboard-climate-${Math.random().toString(36).slice(2,8)}`;
  gradient.setAttribute('id',id);
  gradient.setAttribute('gradientUnits','userSpaceOnUse');
  gradient.setAttribute('x1','0');gradient.setAttribute('y1','0');
  gradient.setAttribute('x2','0');gradient.setAttribute('y2','100');
  for(const [offset,color] of [['0','rgba(169,220,255,.24)'],['.87','rgba(69,180,255,0)']] as const){
    const stop=document.createElementNS(SVG_NS,'stop');
    stop.setAttribute('offset',offset);
    stop.setAttribute('stop-color',color);
    gradient.append(stop);
  }
  defs.append(gradient);
  svg.append(defs);
  for(let index=0;index<=ticks.count;index+=1){
    const grid=document.createElementNS(SVG_NS,'line');
    grid.setAttribute('class','dashboard-wave-grid');
    grid.setAttribute('x1','0');grid.setAttribute('x2','100');
    const lineY=(1-index/ticks.count)*100;
    grid.setAttribute('y1',lineY.toFixed(2));grid.setAttribute('y2',lineY.toFixed(2));
    svg.append(grid);
  }
  const area=document.createElementNS(SVG_NS,'path');
  area.setAttribute('class','dashboard-wave-area');
  area.setAttribute('d',`${line} L 100 100 L 0 100 Z`);
  area.setAttribute('fill',`url(#${id})`);
  const stroke=document.createElementNS(SVG_NS,'path');
  stroke.setAttribute('class','dashboard-wave-line');
  stroke.setAttribute('d',line);
  svg.append(area,stroke);

  const canvas=element('div','dashboard-wave-canvas',svg);
  // 刻度标在网格线右侧，和温湿度计页面一样。
  const plot=element('div','dashboard-wave-plot',canvas);
  for(let index=0;index<=ticks.count;index+=1){
    const tick=element('span','dashboard-wave-tick',`${(ticks.base+ticks.step*index).toFixed(precision)}${unit}`);
    tick.style.top=`${(1-index/ticks.count)*100}%`;
    plot.append(tick);
  }
  // 最高/最低点：白点 + 蓝色气泡。
  const maxIndex=values.indexOf(high),minIndex=values.indexOf(low);
  for(const index of maxIndex===minIndex?[maxIndex]:[maxIndex,minIndex]){
    const dot=element('i','dashboard-wave-dot');
    dot.style.left=`${points[index][0]}%`;
    dot.style.top=`${points[index][1]}%`;
    const pill=element('span','dashboard-wave-pill',values[index].toFixed(precision));
    // 气泡比白点宽，贴着最左/最右时往里收一点，别被卡片边缘切掉。
    pill.style.left=`${Math.min(94,Math.max(6,points[index][0]))}%`;
    pill.style.top=`${points[index][1]}%`;
    plot.append(dot,pill);
  }
  const tip=element('div','dashboard-wave-tip');
  tip.hidden=true;
  const hit=element('div','dashboard-wave-hit');
  const spanning=samples[samples.length-1].at-samples[0].at>26*60*60*1000;
  hit.addEventListener('mousemove',event=>{
    const box=hit.getBoundingClientRect();
    if(!box.width)return;
    const index=Math.min(samples.length-1,Math.max(0,Math.round((event.clientX-box.left)/box.width*(samples.length-1))));
    const sample=samples[index];
    tip.textContent='';
    tip.append(element('span','dashboard-wave-tip-time',stamp(sample.at,spanning)),element('strong','',`${sample.value.toFixed(precision)}${unit}`));
    tip.hidden=false;
    tip.style.left=`${points[index][0]}%`;
    tip.style.top=`${points[index][1]}%`;
  });
  hit.addEventListener('mouseleave',()=>{tip.hidden=true;});
  canvas.append(hit,tip);

  const axis=element('div','dashboard-wave-axis');
  const last=samples.length-1;
  for(const index of [0,Math.round(last/4),Math.round(last/2),Math.round(last*3/4),last]){
    axis.append(element('span','',stamp(samples[index].at,spanning)));
  }
  chart.append(plot,axis);
  chart.setAttribute('role','img');
  chart.setAttribute('aria-label',`近 24 小时曲线，共 ${samples.length} 个点，最高 ${high.toFixed(precision)}${unit}，最低 ${low.toFixed(precision)}${unit}`);
  return chart;
}
