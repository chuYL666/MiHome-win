"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import DemoFrame,{type DemoMode} from './demo-frame';
import GithubStats from './github-stats';
import {siteAsset} from './site-path';
import githubStats from '../data/github-stats.json';
import {latestReleaseEndpoint,latestReleasePage,releasesPage,repository as repo,windowsRelease,type WindowsRelease} from './windows-release';

const docs=`${repo}/blob/main/README.md#下载与使用`;
const lanzou='https://wwarc.lanzouv.com/iU86J4jyjs2h';

const navigation:{label:string;href:string;external?:boolean}[]=[
 {label:'界面截图',href:'#screenshots'},
 {label:'功能亮点',href:'#features'},
 {label:'交互演示',href:'#showcase'},
 {label:'智能家居 MCP',href:'#mcp'},
 {label:'更新日志',href:repo+'/blob/main/CHANGELOG.md',external:true}
];

type Glyph='arrow'|'download'|'github'|'home'|'cloud'|'grid'|'sliders'|'folder'|'code'|'menu'|'close'|'spark'|'chart'|'scan'|'widget'|'check'|'play';
const paths:Record<Exclude<Glyph,'github'>,string>={
 arrow:'M4 12h16m-6-6 6 6-6 6',
 download:'M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4',
 home:'m3 10 9-7 9 7v10h-6v-6H9v6H3Z',
 cloud:'M7 18a5 5 0 0 1-1-10 6 6 0 0 1 11-2 6 6 0 0 1 1 12Zm2-6 3-3 3 3m-3-3v9',
 grid:'M3 3h7v7H3ZM14 3h7v7h-7ZM3 14h7v7H3ZM14 14h7v7h-7Z',
 sliders:'M4 3v6m0 4v8M12 3v10m0 4v4M20 3v2m0 4v12M1 9h6m2 8h6m2-12h6',
 folder:'M3 6h7l2 3h9v11H3Z',
 code:'m8 5-6 7 6 7m8-14 6 7-6 7m-3-17-2 20',
 menu:'M4 6h16M4 12h16M4 18h16',
 close:'m6 6 12 12M6 18 18 6',
 spark:'m12 2 1.9 5.7L19.6 9.6l-5.7 1.9L12 17.2l-1.9-5.7L4.4 9.6l5.7-1.9Zm7 10 .9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9Z',
 chart:'M4 20V10m5 10V4m5 16v-7m5 7V7',
 scan:'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 12h8',
 widget:'M4 4h7v7H4Zm9 0h7v7h-7ZM4 13h7v7H4Zm9 0h7v7h-7Z',
 check:'m5 12 4 4L19 6',
 play:'m8 5 11 7-11 7Z'
};
function Icon({name}:{name:Glyph}){return <svg className="icon" viewBox="0 0 24 24" fill={name==='github'?'currentColor':'none'} stroke={name==='github'?'none':'currentColor'} strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={name==='github'?'M12 2a10 10 0 0 0-3.2 19.5v-2c-2.8.6-3.4-1.2-3.4-1.2-.5-1.2-1.1-1.5-1.1-1.5 1-.5 1.6 1 1.6 1 .9 1.5 2.3 1.1 2.9.8.1-.7.4-1.1.7-1.4-2.3-.2-4.6-1.1-4.6-4.9 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .9-.3 2.8 1 1.6-.4 3.3-.4 4.9 0 1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.8-2.3 4.7-4.6 4.9.4.4.7 1 .7 1.9v2.4A10 10 0 0 0 12 2Z':paths[name]}/></svg>;}

function WindowCaptionIcons(){return <span className="window-caption-icons" aria-hidden="true">{(['minimize','maximize','close'] as const).map(kind=><span className="window-caption-icon" key={kind}><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{kind==='maximize'?<rect x="3.5" y="3.5" width="9" height="9" rx="1"/>:<path d={kind==='minimize'?'M3 8h10':'M3 3l10 10M13 3L3 13'}/>}</svg></span>)}</span>;}

function Preview({instance,mode,onMode}:{instance:'hero'|'showcase';mode:DemoMode;onMode?:(mode:DemoMode)=>void}){
 const windowRef=useRef<HTMLDivElement>(null),fullscreenButton=useRef<HTMLButtonElement>(null),currentMode=useRef(mode);
 const [fullscreen,setFullscreen]=useState(false),[canFullscreen,setCanFullscreen]=useState(false);
 currentMode.current=mode;
 const exitFullscreen=useCallback(()=>{
  const node=windowRef.current;
  if(node&&document.fullscreenElement&&node.contains(document.fullscreenElement))return document.exitFullscreen().catch(()=>{});
  return Promise.resolve();
 },[]);
 useEffect(()=>{
  const node=windowRef.current;if(!node)return;
  setCanFullscreen(document.fullscreenEnabled&&typeof node.requestFullscreen==='function');
  let wasFullscreen=false;
  const changed=()=>{
   const active=document.fullscreenElement===node;setFullscreen(active);
   if(wasFullscreen&&!active&&!document.fullscreenElement){
    if(currentMode.current==='monitor')fullscreenButton.current?.focus({preventScroll:true});
    else document.getElementById('tab-devices')?.focus({preventScroll:true});
   }
   wasFullscreen=active;
  };
  document.addEventListener('fullscreenchange',changed);
  return()=>document.removeEventListener('fullscreenchange',changed);
 },[]);
 useEffect(()=>{if(mode!=='monitor')void exitFullscreen();},[mode,exitFullscreen]);
 const toggleFullscreen=async()=>{
  const node=windowRef.current;if(!node)return;
  if(document.fullscreenElement){await exitFullscreen();return;}
  try{await node.requestFullscreen();}catch{node.setAttribute('aria-description','当前浏览器无法进入全屏');}
 };
 return <div className={'preview-container preview-'+instance}><div ref={windowRef} className={'desktop-window'+(mode==='monitor'?' is-monitor':'')}><div className="titlebar"><img src={siteAsset('app-icon-blue.svg')} width="20" height="20" alt=""/><span className="titlebar-name">MiHome-win</span><span className="titlebar-mode">{mode==='monitor'?'监控模式':'米家模式'}</span>{mode==='monitor'&&<div className="preview-monitor-actions"><button type="button" onClick={()=>{void exitFullscreen();onMode?.('devices');}}>退出监控</button><button ref={fullscreenButton} type="button" disabled={!canFullscreen} aria-pressed={fullscreen} onClick={()=>{void toggleFullscreen();}}>{fullscreen?'退出全屏':'全屏'}</button></div>}<WindowCaptionIcons/></div><DemoFrame instance={instance} mode={mode} onMode={onMode} fullscreen={fullscreen} onExitFullscreen={exitFullscreen}/></div></div>;
}

const screenshots=[
 {src:'screenshots/home.jpg',width:1440,height:810,layout:'home',kicker:'01 · 设备首页',title:'设备首页',caption:'按家庭和房间管理设备，卡片上直接控制灯光、空调、窗帘等常用设备。'},
 {src:'screenshots/monitor.jpg',width:1440,height:810,layout:'monitor',kicker:'02 · 实时监控',title:'多路监控墙',caption:'多路摄像机同屏查看，支持分屏、全屏、截图、录像和对讲。'},
 {src:'screenshots/dashboard.jpg',width:2560,height:460,layout:'dashboard',kicker:'03 · 全屋数据',title:'数据看板',caption:'在线设备、用电、用水、温湿度曲线汇聚一屏，点开即可查看分类清单。'},
 {src:'screenshots/dashboard-sheet.jpg',width:2560,height:988,layout:'sheet',kicker:'04 · 设备清单',title:'看板分类清单',caption:'逐台显示在线状态、所在房间和当前功率，可直接开关设备。'}
];

const features:[Glyph,string,string][]=[
 ['grid','多路监控同屏','从 2×2 到 6×6 多档分屏，画面无缝铺满。支持整墙全屏、单路放大、截图、录像和对讲。'],
 ['widget','桌面小组件','把数据看板、监控画面或单个设备固定到 Windows 桌面，随时一眼掌握家里状态。'],
 ['chart','实时数据看板','在线设备、温湿度、用电与用水汇聚一屏，最近趋势曲线清晰可见，分类清单点开即用。'],
 ['sliders','卡片快捷控制','灯光亮度、空调温度、窗帘开合、插座开关，在大卡片上直接操作，不必层层点进详情。'],
 ['scan','扫码登录米家','打开米家 App 扫描电脑上的二维码即可登录，账号中的家庭、房间和设备自动同步。'],
 ['spark','智能家居 MCP','接入兼容的 AI 助手，用自然语言查询设备状态、控制家电、启动常用场景。']
];

const mcpPoints=['支持本地设备控制与状态查询','一句自然语言执行多步联动','可在设置中按需开启，默认关闭'];

export default function Promo(){
 const [mode,setMode]=useState<DemoMode>('devices'),[menu,setMenu]=useState(false),toggle=useRef<HTMLButtonElement>(null),header=useRef<HTMLElement>(null);
 const [release,setRelease]=useState<WindowsRelease|null>(githubStats.latestRelease);
 useEffect(()=>{
  const controller=new AbortController();
  const timeout=window.setTimeout(()=>controller.abort(),5000);
  void fetch(latestReleaseEndpoint,{signal:controller.signal})
   .then(async response=>{
    if(response.status===404){if(!controller.signal.aborted)setRelease(null);return;}
    if(!response.ok)return;
    const latest=windowsRelease(await response.json());
    if(!controller.signal.aborted)setRelease(latest);
   })
   .catch(()=>{})
   .finally(()=>window.clearTimeout(timeout));
  return()=>{window.clearTimeout(timeout);controller.abort();};
 },[]);
 useEffect(()=>{
  if(!menu)return;
  const node=header.current!,root=document.documentElement,body=document.body,rootOverflow=root.style.overflow,bodyOverflow=body.style.overflow;
  const desktop=matchMedia('(min-width:1024px)');
  root.style.overflow=body.style.overflow='hidden';
  node.querySelector<HTMLElement>('.mobile-menu-link')?.focus({preventScroll:true});
  const keydown=(event:KeyboardEvent)=>{
   if(event.key==='Escape'){event.preventDefault();setMenu(false);return;}
   if(event.key!=='Tab')return;
   const controls=[...node.querySelectorAll<HTMLElement>('a[href],button:not(:disabled)')].filter(control=>control.getClientRects().length&&!control.closest('[inert]'));
   const first=controls[0],last=controls.at(-1);if(!first||!last)return;
   if(event.shiftKey&&(document.activeElement===first||!node.contains(document.activeElement))){event.preventDefault();last.focus();}
   else if(!event.shiftKey&&(document.activeElement===last||!node.contains(document.activeElement))){event.preventDefault();first.focus();}
  };
  const resized=()=>{if(desktop.matches)setMenu(false);};
  window.addEventListener('keydown',keydown);desktop.addEventListener('change',resized);
  return()=>{
   root.style.overflow=rootOverflow;body.style.overflow=bodyOverflow;
   window.removeEventListener('keydown',keydown);desktop.removeEventListener('change',resized);
   if(node.contains(document.activeElement))(desktop.matches?node.querySelector<HTMLElement>('.desktop-nav a'):toggle.current)?.focus({preventScroll:true});
  };
 },[menu]);
 const releasePage=release?`${releasesPage}/tag/${release.tag}`:latestReleasePage;
 return <div id="top"><a className="skip" href="#main">跳到主要内容</a>
  <header ref={header} className={'site-header'+(menu?' is-menu-open':'')} role={menu?'dialog':undefined} aria-modal={menu||undefined} aria-label={menu?'导航菜单':undefined}>
   <div className="nav-shell shell">
    <a className="brand" href="#top" aria-label="MiHome-win 首页"><img src={siteAsset('app-icon-blue.svg')} width="34" height="34" alt=""/><span>MiHome-win</span></a>
    <nav className="desktop-nav" aria-label="主导航">{navigation.map(item=><a key={item.href} href={item.href} target={item.external?'_blank':undefined} rel={item.external?'noreferrer':undefined}>{item.label}</a>)}</nav>
    <div className="header-actions"><a className="github-link" href={repo} target="_blank" rel="noreferrer" aria-label="在 GitHub 查看源码"><Icon name="github"/></a><a className="header-cta" href="#download"><Icon name="download"/>下载</a><button type="button" className="nav-toggle" ref={toggle} aria-label={menu?'关闭导航':'打开导航'} aria-controls="mobile-navigation" aria-expanded={menu} onClick={()=>setMenu(open=>!open)}><span className="nav-toggle-glyph" aria-hidden="true"><span/><span/><span/></span></button></div>
   </div>
   <div id="mobile-navigation" className="mobile-menu" aria-hidden={!menu} inert={!menu}><nav className="mobile-menu-nav shell" aria-label="移动导航">{navigation.map(item=><a className="mobile-menu-link" key={item.href} href={item.href} target={item.external?'_blank':undefined} rel={item.external?'noreferrer':undefined} onClick={()=>setMenu(false)}>{item.label}</a>)}<div className="mobile-menu-footer"><a className="button primary" href="#download" onClick={()=>setMenu(false)}><Icon name="download"/>免费下载</a><a className="mobile-menu-github" href={repo} target="_blank" rel="noreferrer" onClick={()=>setMenu(false)}><Icon name="github"/>查看源码</a></div></nav></div>
  </header>
  <main id="main" inert={menu}>
   <section className="hero shell">
    <div className="hero-copy">
     <span className="hero-pill"><span className="status-dot"/>Windows 桌面客户端 · 免费开源</span>
     <h1>把米家，<br/>搬到<span>电脑桌面。</span></h1>
     <p className="hero-tagline">管理全屋设备，同屏查看多路监控，用桌面小组件和快捷控制掌控家里的每一个角落。</p>
     <div className="hero-actions">
      <a className="button primary" href={release?.portable??latestReleasePage}><Icon name="download"/>下载 Windows 版</a>
      <a className="button secondary" href="#screenshots"><Icon name="play"/>看看界面</a>
     </div>
     <div className="availability"><span>Windows 10 / 11（x64）</span><span>扫码登录</span><span>MIT 开源</span></div>
     <GithubStats/>
    </div>
    <div className="hero-visual">
     <div className="hero-shot-frame">
      <div className="hero-shot-bar"><span className="shot-dots" aria-hidden="true"><i/><i/><i/></span><span>MiHome-win · 多路监控墙</span></div>
      <img src={siteAsset('screenshots/monitor.jpg')} width="1440" height="810" alt="MiHome-win 多路监控墙界面：四路摄像机画面同屏显示" decoding="async"/>
     </div>
     <div className="hero-float float-a"><span className="float-icon"><Icon name="grid"/></span><span><strong>多路同屏</strong><small>2×2 至 6×6 分屏</small></span></div>
     <div className="hero-float float-b"><span className="float-icon cyan"><Icon name="widget"/></span><span><strong>桌面小组件</strong><small>设备 / 监控固定到桌面</small></span></div>
    </div>
   </section>

   <section className="section screenshots-section" id="screenshots" aria-labelledby="screenshots-title">
    <div className="shell">
     <div className="section-head">
      <span className="eyebrow">界面预览</span>
      <h2 id="screenshots-title">家里的状态，<span className="text-gradient">一眼就看懂。</span></h2>
      <p>清爽的卡片式布局，把设备、数据和监控放在最顺手的位置。</p>
     </div>
     <div className="screenshots-grid">
      {screenshots.map(item=><figure className={'screenshot-card shot-'+item.layout} key={item.src}>
       <div className="screenshot-frame"><img src={siteAsset(item.src)} width={item.width} height={item.height} alt={item.title+'：'+item.caption} decoding="async"/></div>
       <figcaption><span className="screenshot-kicker">{item.kicker}</span><strong>{item.title}</strong><p>{item.caption}</p></figcaption>
      </figure>)}
     </div>
     <p className="screenshots-note">截图使用模拟设备与合成监控画面。</p>
    </div>
   </section>

   <section className="section features-section" id="features" aria-labelledby="features-title">
    <div className="shell">
     <div className="section-head">
      <span className="eyebrow">功能亮点</span>
      <h2 id="features-title">为桌面使用而设计，<span className="text-gradient">顺手又强大。</span></h2>
      <p>不只是把手机界面放大，而是围绕电脑上的操作习惯重新打磨。</p>
     </div>
     <div className="feature-grid">
      {features.map(([icon,title,copy],index)=><article className="feature-card" key={title}>
       <span className="feature-icon"><Icon name={icon}/></span>
       <span className="feature-num">0{index+1}</span>
       <h3>{title}</h3>
       <p>{copy}</p>
      </article>)}
     </div>
    </div>
   </section>

   <section className="section showcase-section" id="showcase" aria-labelledby="showcase-title">
    <div className="shell">
     <div className="section-head">
      <span className="eyebrow">交互演示</span>
      <h2 id="showcase-title">不用安装，<span className="text-gradient">先上手试试。</span></h2>
      <p>在浏览器里体验米家模式与监控模式，点击画面里的开关、房间和分屏都能操作。</p>
     </div>
     <div className="mode-tabs" role="tablist" aria-label="交互演示模式">{([['devices','home','米家模式'],['monitor','grid','监控模式']] as const).map(([id,icon,label])=><button key={id} type="button" id={'tab-'+id} role="tab" aria-selected={mode===id} aria-controls="showcase-panel" tabIndex={mode===id?0:-1} onClick={()=>setMode(id)} onKeyDown={event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();const next=event.key==='Home'?'devices':event.key==='End'?'monitor':mode==='devices'?'monitor':'devices';setMode(next);document.getElementById('tab-'+next)?.focus();}}}><Icon name={icon}/>{label}</button>)}</div>
     <div id="showcase-panel" role="tabpanel" aria-labelledby={'tab-'+mode}><Preview instance="showcase" mode={mode} onMode={setMode}/></div>
    </div>
   </section>

   <section className="section mcp-section" id="mcp" aria-labelledby="mcp-title">
    <div className="shell mcp-grid">
     <div className="mcp-copy">
      <span className="eyebrow">智能家居 MCP</span>
      <h2 id="mcp-title">用 AI 助手，<span className="text-gradient">控制米家设备。</span></h2>
      <p>接入兼容的 AI 助手后，可以用自然语言查询状态、开关设备、调节温度，甚至一次执行整组场景。</p>
      <ul className="mcp-points">{mcpPoints.map(point=><li key={point}><span><Icon name="check"/></span>{point}</li>)}</ul>
     </div>
     <figure className="mcp-conversation">
      <figcaption><span className="conversation-dot"/>智能家居 MCP · 对话示例</figcaption>
      <div className="mcp-messages">
       <div className="mcp-message mcp-message-user"><span>你</span><p>把客厅空调打开，设为 26°C，再把窗帘关上。</p></div>
       <div className="mcp-message"><span>AI 助手</span><p>已为你打开客厅空调并设为 26°C，客厅窗帘也已关闭。</p></div>
       <div className="mcp-command"><span className="command-prompt">执行</span><span>客厅空调 · 制冷 26°C　　客厅窗帘 · 关闭</span></div>
      </div>
     </figure>
    </div>
   </section>

   <section className="download-section" id="download" aria-labelledby="download-title">
    <div className="shell">
     <div className="download-panel">
      <div className="download-copy">
       <span className="eyebrow">免费下载</span>
       <h2 id="download-title">现在就把米家，<br/><span>放到电脑桌面。</span></h2>
       <p className="download-description">解压后运行，用小米账号扫码登录，即可在电脑上管理全屋设备与多路监控。</p>
       <div className="download-actions">
        <a className="button download-primary" href={release?.portable??releasePage}><Icon name="download"/>下载 Windows 便携版</a>
        <a className="button download-secondary" href={repo} target="_blank" rel="noreferrer"><Icon name="github"/>查看源码</a>
       </div>
       <div className="download-meta">
        {release?<a href={releasePage}>最新正式版 {release.tag}</a>:null}
        {release?.portable?<a href={release.portable}>直接下载便携包</a>:null}
        <a href={releasesPage}>历史版本</a>
        <a href={docs} target="_blank" rel="noreferrer">使用指南</a>
       </div>
       <p className="download-platform">Windows 10 / 11（x64） · 免费开源 · 运行需要 Microsoft Edge WebView2 Runtime</p>
      </div>
      <aside className="lanzou-card">
       <span className="lanzou-tag">备用线路</span>
       <h3>蓝奏云下载</h3>
       <p>如果 GitHub 下载较慢，可以直接通过蓝奏云网盘获取最新安装包。</p>
       <a className="button lanzou-button" href={lanzou} target="_blank" rel="noreferrer"><Icon name="cloud"/>前往蓝奏云下载<Icon name="arrow"/></a>
       <span className="lanzou-note">网盘文件由维护者同步更新</span>
      </aside>
     </div>
    </div>
   </section>
  </main>

  <footer className="site-footer" inert={menu}>
   <div className="shell footer-main">
    <div className="footer-brand"><a className="brand" href="#top"><img src={siteAsset('app-icon-blue.svg')} width="32" height="32" alt=""/><span>MiHome-win</span></a><p>免费开源的米家 Windows 客户端，让设备管理与多路监控更顺手。</p></div>
    <nav className="footer-column" aria-labelledby="footer-product"><h3 id="footer-product">了解产品</h3><a href="#screenshots">界面截图</a><a href="#features">功能亮点</a><a href="#showcase">交互演示</a><a href="#mcp">智能家居 MCP</a></nav>
    <nav className="footer-column" aria-labelledby="footer-resources"><h3 id="footer-resources">使用帮助</h3><a href={docs} target="_blank" rel="noreferrer">使用指南</a><a href={repo+'/blob/main/docs/PLATFORMS.md'} target="_blank" rel="noreferrer">平台支持</a><a href={repo+'/blob/main/CHANGELOG.md'} target="_blank" rel="noreferrer">更新日志</a><a href={siteAsset('licenses/THIRD_PARTY_NOTICES.md')} target="_blank" rel="noreferrer">第三方说明</a></nav>
    <nav className="footer-column" aria-labelledby="footer-community"><h3 id="footer-community">开源社区</h3><a href={repo} target="_blank" rel="noreferrer">查看源码</a><a href={repo+'/pulls'} target="_blank" rel="noreferrer">参与贡献</a><a href={repo+'/issues'} target="_blank" rel="noreferrer">问题反馈</a></nav>
   </div>
   <div className="shell footer-bottom"><p>© 2026 MiHome-win · 原创代码采用 <a href={repo+'/blob/main/LICENSE'} target="_blank" rel="noreferrer">MIT 协议</a></p><p>开发者 <a href="https://github.com/chuYL666" target="_blank" rel="noreferrer">chuYL666</a></p></div>
  </footer>
 </div>;
}