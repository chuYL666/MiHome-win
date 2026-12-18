import {deviceSurfaces} from './device-surfaces';
import type {RouterPageProps as Props} from './router-page-props';
import {routerClientLink,routerPublicSpeed,routerSpeed} from '../router';
import {button,element} from './dom';
import {officialIcon} from '../icons';
import {deviceWait} from './device-loading';
import {missingReadingText} from '../logic';

/** 网线接入的小图标：和 WiFi 频段标签并排，一眼分出有线/无线。 */
function wiredIcon():SVGSVGElement {
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 16 16');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','router-client-wired-icon');
 svg.innerHTML='<path fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" d="M2.5 5.5h11v4h-2.8v2.5H5.3V9.5H2.5z"/><path fill="currentColor" d="M5 7h1.1v1H5zm2.45 0h1.1v1h-1.1zm2.45 0H11v1H9.9z"/>';
 return svg;
}
/** 没有云端商品图时的设备类型图标，避免只显示一个字母。 */
function clientGlyph(label:string,company?:string|null,model?:string|null):SVGSVGElement {
 const text=`${label} ${company??''} ${model??''}`.toLowerCase();
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
 svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','router-client-glyph');
 svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.7');svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
 let path='M12 8v8M8 12h8M5 9v6M19 9v6'; // generic smart device
 if(/iphone|android|手机|phone|华为|honor|oppo|vivo|redmi|xiaomi|pixel|三星|samsung/.test(text)) path='M8 3h8a1.5 1.5 0 0 1 1.5 1.5v15A1.5 1.5 0 0 1 16 21H8a1.5 1.5 0 0 1-1.5-1.5v-15A1.5 1.5 0 0 1 8 3zM10 18.5h4';
 else if(/ipad|pad|平板|tablet/.test(text)) path='M6 3.5h12a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 19V5A1.5 1.5 0 0 1 6 3.5zM10.5 18h3';
 else if(/macbook|notebook|laptop|电脑|pc|windows|desktop|thinkpad|主机/.test(text)) path='M4 5.5h16v10H4zM2.5 18.5h19M9 18.5h6';
 else if(/tv|电视|monitor|display|投影|projector/.test(text)) path='M4 5h16v11H4zM8 20h8M12 16v4';
 else if(/cam|摄像|camera|ring|门铃|doorbell/.test(text)) path='M4 8.5A2.5 2.5 0 0 1 6.5 6h7A2.5 2.5 0 0 1 16 8.5v7a2.5 2.5 0 0 1-2.5 2.5h-7A2.5 2.5 0 0 1 4 15.5zM16 10l4.5-2.5v9L16 14';
 else if(/speaker|音箱|小爱|sound|xiaoai/.test(text)) path='M8 3h8v18H8zM10.5 7h3M12 15.5h.01';
 else if(/watch|手表|手环|band/.test(text)) path='M8 7h8v10H8zM9 7V4h6v3M9 17v3h6v-3';
 else if(/router|路由|mesh|wifi|redmi.*router/.test(text)) path='M5 13a10 10 0 0 1 14 0M8 16a5.5 5.5 0 0 1 8 0M12 19h.01';
 else if(/fridge|冰箱|air|空调|washer|洗衣|heater|热水|purifier|净化|socket|plug|插座|开关|switch|light|灯/.test(text)) path='M6 4h12v16H6zM10 9h4M10 13h4';
 const p=document.createElementNS(ns,'path');p.setAttribute('d',path);svg.append(p);return svg;
}
function networkIllustration():SVGSVGElement { const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 400 400');svg.setAttribute('aria-hidden','true');
 // Independent geometric illustration; vendor package artwork is not bundled.
 svg.innerHTML='<g fill="#dce5f0" opacity=".48"><path d="m65 125 80-46 80 46-80 46zM145 200l80-46 80 46-80 46zM65 275l80-46 80 46-80 46zM225 125l60-35 60 35-60 35z"/><path d="m65 125 80 46v28l-80-46zm80 75 80 46v28l-80-46zm-80 75 80 46v28l-80-46zm160-150 60 35v28l-60-35z" fill="#d0dcec"/><path d="m145 171 80-46v28l-80 46zm80 75 80-46v28l-80 46zm-80 75 80-46v28l-80 46zm140-161 60-35v28l-60 35z" fill="#e8eef7"/></g><g fill="#6da5ff"><ellipse cx="285" cy="126" rx="47" ry="27" opacity=".04"/><ellipse cx="285" cy="126" rx="34" ry="20" opacity=".09"/><ellipse cx="285" cy="126" rx="21" ry="12" opacity=".15"/><ellipse cx="285" cy="126" rx="12" ry="7" opacity=".28"/></g>';
 return svg;
}
function uptimeText(seconds:number):string {
 const days=Math.floor(seconds/86400),hours=Math.floor(seconds%86400/3600),minutes=Math.floor(seconds%3600/60);
 if(days>0)return hours>0?`${days} 天 ${hours} 小时`:`${days} 天`;
 if(hours>0)return minutes>0?`${hours} 小时 ${minutes} 分`:`${hours} 小时`;
 return minutes>0?`${minutes} 分钟`:'不到 1 分钟';
}
function percentText(ratio:number,digits=0):string {
 return `${(ratio*100).toFixed(digits)}%`;
}
function meterCard(label:string,value:string,detail?:string|null,ratio?:number|null):HTMLElement {
 const card=element('div','router-metric',element('span','router-metric-label',label),element('strong','router-metric-value',value));
 if(ratio!==undefined&&ratio!==null){
  const fill=element('span','router-meter-fill');
  fill.style.width=`${Math.max(0,Math.min(1,ratio))*100}%`;
  card.append(element('span','router-meter',fill));
 }
 if(detail)card.append(element('span','router-metric-detail',detail));
 return card;
}
export function routerPage(p:Props):HTMLElement {
 const s=p.state,r=s.report,stage=element('div','device-stage'),page=element('section','device-page page-router page-router-home'),body=element('div','device-page-scroll router-content');
 stage.append(page);page.dataset.presentationTemplate='router';page.dataset.routerView='home';page.dataset.routerLoading=String(s.loading);page.setAttribute('aria-busy',String(s.loading));
 const back=button('','page-icon-button',p.back,'back');back.setAttribute('aria-label','返回家庭');
 page.append(element('header','device-page-header',back,element('div','device-page-title',element('h2','',p.device.name))),body);
 if(p.device.online&&!r&&s.loading&&!p.panel){body.append(deviceWait(p.artwork,p.device.name,false));return deviceSurfaces(stage);}
 const report=p.device.online&&!s.error&&r?.did===p.device.did&&r.model===p.device.model?r:undefined;
 const panel=p.device.online&&p.panel?.did===p.device.did&&p.panel.model===p.device.model?p.panel:undefined;
 const normal=report?.network==='ok'&&report?.internet!=='down';
 const hero=element('section','router-hero router-hero-compact',
  element('h1',`router-network${normal?' normal':''}`,!p.device.online?'路由器已离线':normal?'网络连接正常':report?.internet==='down'?'未连接互联网':'路由器在线'));
 const speeds=element('div','router-speeds');
 for(const [kind,value] of [['up',report?.uploadBps],['down',report?.downloadBps]] as const){
   const speed=routerSpeed(value??routerPublicSpeed(panel,kind)),digits=element('strong','router-speed-value');
   const available=speed.value!=='--';
   if(!available){digits.textContent=missingReadingText;digits.classList.add('reading-unavailable');}
   else{
     const padded=speed.value.padStart(3,'0');
     [...padded].forEach((digit,index)=>digits.append(element('span',index<padded.length-speed.value.length?'placeholder':'',digit)));
   }
   const row=element('div','router-speed',digits,element('div','router-speed-unit',officialIcon('router:arrow-'+kind,'router-speed-arrow'),element('span','',speed.unit)));
   const label=kind==='up'?'上传速度':'下载速度';
   row.setAttribute('aria-label',available?`${label} ${speed.value}${speed.unit}`:label);
   speeds.append(row);
 }
 hero.append(speeds);
 const badges=element('div','router-badges');
 for(const [on,text] of [[report?.wifi7,'Wi-Fi 7'],[report?.support160m,'160 MHz'],[report?.meshSupport,'Mesh']] as const) if(on===true)badges.append(element('span','router-badge',text));
 if(report?.redmi===true)badges.append(element('span','router-badge router-badge-redmi','Redmi'));
 if(badges.childElementCount)hero.append(badges);
 if(report?.displayName&&report.displayName!==p.device.name)hero.append(element('p','router-subtitle',report.displayName));
 hero.append(networkIllustration());
 body.append(hero);

 if(report){
  const cards:HTMLElement[]=[];
  // 副标说明口径：总数来自路由器终端列表，里面含已离线但仍在列表中的历史终端，
  // 不写清楚会让「在线 9 台 / 共 19 台」看起来像数字打架。
  if(typeof report.clientCount==='number')cards.push(meterCard('在线设备',`${report.clientCount} 台`,
   typeof report.clientTotal==='number'&&report.clientTotal>report.clientCount?`共 ${report.clientTotal} 台（含离线）`:(report.clientCount===0?'当前无设备连接':null)));
  if(typeof report.uptimeSec==='number')cards.push(meterCard('运行时长',uptimeText(report.uptimeSec)));
  if(typeof report.memoryUsage==='number')cards.push(meterCard('内存占用',percentText(report.memoryUsage),report.memoryTotal?`共 ${report.memoryTotal}`:null,report.memoryUsage));
  if(typeof report.cpuLoad==='number'){
   const detail=[report.cpuCore?`${report.cpuCore} 核`:null,report.cpuHz].filter(Boolean).join(' · ');
   cards.push(meterCard('CPU 负载',percentText(report.cpuLoad,1),detail||null,report.cpuLoad));
  }
  if(typeof report.temperature==='number')cards.push(meterCard('机身温度',`${report.temperature}°C`));
  if(report.romVersion)cards.push(meterCard('固件版本',report.romVersion));
  if(cards.length){
   const grid=element('div','router-metrics');
   grid.append(...cards);
   body.append(element('section','router-panel',element('h3','router-panel-title','运行状态'),grid));
  }
  const facts:string[]=[];
  if(report.hardware)facts.push(`型号 ${report.hardware}`);
  // 只在真正确认断网时才这么写：单看 init.connect 会把二级路由误报成没网。
  if(report.internet==='ok')facts.push('已连接互联网');
  else if(report.internet==='down')facts.push('未连接互联网');
  if(report.countryCode)facts.push(report.countryCode);
  if(facts.length)body.append(element('p','router-facts',facts.join(' · ')));
  const clients=report.clients??[];
  const onlineClients=clients.filter(client=>client.online);
  if(clients.length){
   // 在线的排在前面，离线的留在后面并压暗：手机 App 只显示在线的那几台，
   // 桌面版把历史终端也列出来，但要一眼能分清。
   const list=element('ul','router-clients');
   for(const client of [...onlineClients,...clients.filter(item=>!item.online)]){
    const label=client.name??(client.mac?`未知设备 · ${client.mac.slice(-5)}`:'未知设备');
    const avatar=element('span','router-client-icon');
    const showGlyph=()=>{
     avatar.replaceChildren(clientGlyph(label,client.company,client.model));
     avatar.classList.add('is-glyph');
    };
    if(client.icon){
     const image=element('img','router-client-image');
     image.src=client.icon;image.alt='';image.loading='lazy';image.referrerPolicy='no-referrer';
     image.addEventListener('error',()=>{image.remove();showGlyph();});
     avatar.append(image);
    }else{
     showGlyph();
    }
    const meta=[client.ip,client.company].filter(Boolean).join(' · ');
    const nameLine=element('div','router-client-name-line',element('strong','router-client-name',label));
    // 接入方式标签：2.4G 青绿、5G 靛紫、网线（有线）灰色带网口图标；
    // 网线连接的电视不再因为认不出频段就没有标签，也不会被误标成 2.4G。
    const link=routerClientLink(client.band);
    if(link){
      const tag=element('span',`router-client-band${link.kind==='wired'?' is-wired':''}`,link.kind==='wired'?wiredIcon():null,link.label);
      tag.dataset.band=link.kind;
      nameLine.append(tag);
    }
    const item=element('li',`router-client${client.online?'':' offline'}`,avatar,
     element('div','router-client-text',nameLine,
      meta?element('span','router-client-meta',meta):null));
    if(!client.online)item.append(element('span','router-client-tag','离线'));
    list.append(item);
   }
   body.append(element('section','router-panel',
    element('h3','router-panel-title','连接设备',element('span','router-panel-count',`${onlineClients.length} 台在线`)),list));
  }
  const nodes=report.nodes.filter(node=>node.name||node.hardware||node.romVersion);
  if(nodes.length){
   const list=element('ul','router-nodes');
   for(const node of nodes){
    const meta=[node.hardware,node.romVersion].filter(Boolean).join(' · ');
    const item=element('li','router-node',element('span',`router-node-dot${node.online===false?' offline':''}`),
      element('div','router-node-text',element('strong','router-node-name',node.name??node.hardware??'网络节点'),meta?element('span','router-node-meta',meta):null));
    if(node.mesh===true)item.append(element('span','router-node-tag','Mesh'));
    list.append(item);
   }
   body.append(element('section','router-panel',element('h3','router-panel-title','网络节点'),list));
  }
  if(s.error)body.append(element('p','router-facts router-facts-warn',s.error.message));
  else if(report.warnings.length)body.append(element('p','router-facts',`部分信息暂不可用：${report.warnings.join(' ')}`));
 }
 return deviceSurfaces(stage);
}
