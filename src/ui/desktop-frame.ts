import {isTauri} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';
import appIconUrl from '../assets/brand/app-icon-blue.svg?url';
import {element} from './dom';
import './desktop-frame.css';
import {nativeFullscreen,setNativeFullscreen} from '../desktop-fullscreen';
import {showThemedWindow,toggleAppearance} from '../appearance';
import {mountAlertInbox} from './alert-inbox-panel';

export interface DesktopWindow {
  minimize():Promise<void>;
  toggleMaximize():Promise<void>;
  close():Promise<void>;
  startDragging():Promise<void>;
  isMaximized():Promise<boolean>;
  isMinimized?():Promise<boolean>;
  setFullscreen?(value:boolean):Promise<void>;
  onResized(handler:()=>void):Promise<()=>void>;
}

type CaptionIcon='minimize'|'maximize'|'restore'|'close';
function captionIcon(kind:CaptionIcon):SVGSVGElement {
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 16 16');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');
  svg.dataset.iconName='desktop:'+kind;svg.dataset.iconSource='desktop-window';
  svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.5');
  svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
  if(kind==='maximize'||kind==='restore'){
    if(kind==='restore'){
      const back=document.createElementNS(ns,'path');back.setAttribute('d','M5.5 5.5v-3h8v8h-3');svg.append(back);
    }
    const box=document.createElementNS(ns,'rect');
    for(const [name,value]of Object.entries(kind==='maximize'?{x:'3.5',y:'3.5',width:'9',height:'9',rx:'1'}:{x:'2.5',y:'5.5',width:'8',height:'8',rx:'1'}))box.setAttribute(name,value);
    svg.append(box);
  }else{
    const path=document.createElementNS(ns,'path');path.setAttribute('d',kind==='minimize'?'M3 8h10':'M3 3l10 10M13 3L3 13');svg.append(path);
  }
  return svg;
}

type TitleActionIcon='sun'|'moon'|'settings'|'widgets';
function titleActionIcon(kind:TitleActionIcon):SVGSVGElement {
  const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
  svg.setAttribute('viewBox','0 0 16 16');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');
  svg.dataset.iconName='desktop:'+kind;svg.dataset.iconSource='desktop-window';
  svg.setAttribute('fill','none');svg.setAttribute('stroke','currentColor');svg.setAttribute('stroke-width','1.4');
  svg.setAttribute('stroke-linecap','round');svg.setAttribute('stroke-linejoin','round');
  const add=(tag:string,attrs:Record<string,string>)=>{const node=document.createElementNS(ns,tag);for(const [key,value]of Object.entries(attrs))node.setAttribute(key,value);svg.append(node);return node;};
  if(kind==='sun'){
    add('circle',{cx:'8',cy:'8',r:'2.7'});
    for(let i=0;i<8;i++){const a=i*Math.PI/4,dx=Math.cos(a),dy=Math.sin(a);
      add('path',{d:`M${(8+dx*4.6).toFixed(2)} ${(8+dy*4.6).toFixed(2)}L${(8+dx*6).toFixed(2)} ${(8+dy*6).toFixed(2)}`});}
  }else if(kind==='moon'){
    add('path',{d:'M13.2 9.8A5.7 5.7 0 0 1 6.2 2.8a5.7 5.7 0 1 0 7 7Z'});
  }else if(kind==='settings'){
    // 标准齿轮造型：实心填充，八个齿上下左右对称，16px 下也端正不歪。
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('fill','currentColor');svg.setAttribute('stroke','none');svg.removeAttribute('stroke-linecap');svg.removeAttribute('stroke-linejoin');
    add('path',{d:'M19.14 12.94c0.04-0.3 0.06-0.61 0.06-0.94 0-0.32-0.02-0.64-0.07-0.94l2.03-1.58c0.18-0.14 0.23-0.41 0.12-0.61l-1.92-3.32c-0.12-0.22-0.37-0.29-0.59-0.22l-2.39 0.96c-0.5-0.38-1.03-0.7-1.62-0.94L14.4 2.81c-0.04-0.24-0.24-0.41-0.48-0.41h-3.84c-0.24 0-0.43 0.17-0.47 0.41L9.25 5.35C8.66 5.59 8.12 5.92 7.63 6.29L5.24 5.33c-0.22-0.08-0.47 0-0.59 0.22L2.74 8.87C2.62 9.08 2.66 9.34 2.86 9.48l2.03 1.58C4.84 11.36 4.8 11.69 4.8 12s0.02 0.64 0.07 0.94l-2.03 1.58c-0.18 0.14-0.23 0.41-0.12 0.61l1.92 3.32c0.12 0.22 0.37 0.29 0.59 0.22l2.39-0.96c0.5 0.38 1.03 0.7 1.62 0.94l0.36 2.54c0.05 0.24 0.24 0.41 0.48 0.41h3.84c0.24 0 0.44-0.17 0.47-0.41l0.36-2.54c0.59-0.24 1.13-0.56 1.62-0.94l2.39 0.96c0.22 0.08 0.47 0 0.59-0.22l1.92-3.32c0.12-0.22 0.07-0.47-0.12-0.61L19.14 12.94zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6S13.98 15.6 12 15.6z'});
  }else{
    // Desktop widgets: one tall tile beside two stacked tiles, the top one filled.
    add('rect',{x:'2.2',y:'2.2',width:'5.4',height:'11.6',rx:'1.4'});
    add('rect',{x:'8.8',y:'2.2',width:'5',height:'4.8',rx:'1.4',fill:'currentColor',stroke:'none'});
    add('rect',{x:'8.8',y:'8.4',width:'5',height:'5.4',rx:'1.4'});
  }
  return svg;
}

/** Separate from App renders so device updates never recreate the window frame. */
export function mountDesktopFrame(native:DesktopWindow):HTMLElement {
  const lifetime=new AbortController();let disposed=false,unlisten:(()=>void)|undefined;
  window.addEventListener('pagehide',()=>{disposed=true;lifetime.abort();unlisten?.();},{once:true});
  document.body.classList.add('desktop-framed');
  const bar=element('header','desktop-titlebar');
  const appIcon=element('img','icon');appIcon.src=appIconUrl;appIcon.alt='';appIcon.draggable=false;appIcon.dataset.iconName='desktop:app';appIcon.dataset.iconSource='project-brand';
  const drag=element('div','desktop-title-drag',appIcon,element('span','','MiHome'));
  // 左上角家庭 pill 的插槽：首页渲染时把头像和家庭名挪进来（参考控制中心的标题栏布局）。
  const homeSlot=element('div','desktop-title-home');
  const spacer=element('div','desktop-title-drag desktop-title-spacer');
  const actions=element('div','desktop-window-actions');
  const monitorActions=element('div','desktop-monitor-actions');
  const exit=element('button','desktop-monitor-action','退出监控');exit.type='button';exit.addEventListener('click',()=>window.dispatchEvent(new Event('monitor-exit')));
  const fullscreen=element('button','desktop-monitor-action','全屏');fullscreen.type='button';fullscreen.addEventListener('click',()=>{void setNativeFullscreen(!nativeFullscreen()).catch(()=>{});});
  window.addEventListener('desktop-fullscreen-state',()=>{fullscreen.textContent=nativeFullscreen()?'退出全屏':'全屏';},{signal:lifetime.signal});
  if(isTauri()){
    let ownsNative=false;
    let transition=Promise.resolve();
    document.addEventListener('fullscreenchange',()=>{
      transition=transition.then(async()=>{
        if(disposed)return;
        if(document.fullscreenElement){
          if(!ownsNative&&!nativeFullscreen()){await setNativeFullscreen(true);ownsNative=true;}
        }else if(ownsNative){
          await setNativeFullscreen(false);ownsNative=false;
        }
      }).catch(error=>console.warn('Window fullscreen failed',error));
    },{signal:lifetime.signal});
  }
  monitorActions.append(exit,fullscreen);
  const run=(operation:()=>Promise<void>)=>{void operation().catch(error=>console.warn('Window action failed',error));};
  // 标题栏功能按钮：消息（铃铛，汇总所有监控报警）、深浅色切换（深色显示月亮、浅色显示太阳）、桌面小组件、设置。
  mountAlertInbox(actions);
  const titleAction=(className:string,label:string,glyph:TitleActionIcon,operation:()=>void)=>{
    const node=element('button',`desktop-window-button desktop-title-action ${className}`,titleActionIcon(glyph));
    node.type='button';node.setAttribute('aria-label',label);node.title=label;
    node.addEventListener('click',operation);actions.append(node);return node;
  };
  const themeButton=element('button','desktop-window-button desktop-title-action desktop-theme-action');
  themeButton.type='button';themeButton.addEventListener('click',()=>toggleAppearance());actions.append(themeButton);
  const paintTheme=()=>{
    const dark=document.documentElement.dataset.theme==='dark',label=dark?'切换到浅色背景':'切换到深色背景';
    themeButton.replaceChildren(titleActionIcon(dark?'moon':'sun'));
    themeButton.setAttribute('aria-label',label);themeButton.title=label;
  };
  paintTheme();
  window.addEventListener('appearance-change',paintTheme,{signal:lifetime.signal});
  titleAction('desktop-widgets-action','桌面小组件','widgets',()=>window.dispatchEvent(new Event('desktop-open-widgets')));
  titleAction('desktop-settings-action','设置','settings',()=>window.dispatchEvent(new Event('desktop-open-settings')));
  const control=(label:string,asset:CaptionIcon,operation:()=>Promise<void>)=>{
    const button=element('button','desktop-window-button',captionIcon(asset));
    button.type='button';button.setAttribute('aria-label',label);button.setAttribute('aria-description',label);
    button.addEventListener('click',()=>run(operation));actions.append(button);return button;
  };
  control('最小化','minimize',()=>native.minimize());
  const maximize=control('最大化','maximize',()=>native.toggleMaximize());
  control('关闭窗口','close',()=>native.close()).classList.add('desktop-window-close');
  const update=async()=>{
    if(native.isMinimized)window.dispatchEvent(new CustomEvent('desktop-window-state',{detail:{minimized:await native.isMinimized()}}));
    const maximized=await native.isMaximized();
    if(disposed)return;
    maximize.replaceChildren(captionIcon(maximized?'restore':'maximize'));
    maximize.setAttribute('aria-label',maximized?'还原':'最大化');maximize.setAttribute('aria-description',maximized?'还原':'最大化');
    maximize.setAttribute('aria-pressed',String(maximized));
  };
  const beginDrag=(event:MouseEvent)=>{
    if(event.button!==0)return;
    // 家庭 pill 里的按钮自己要响应点击，不能当拖拽区。
    if(event.target instanceof Element&&event.target.closest('button'))return;
    run(()=>event.detail===2?native.toggleMaximize():native.startDragging());
  };
  drag.addEventListener('mousedown',beginDrag);
  spacer.addEventListener('mousedown',beginDrag);
  run(update);run(async()=>{const release=await native.onResized(()=>run(update));if(disposed)release();else unlisten=release;});
  bar.append(drag,homeSlot,spacer,monitorActions,actions);document.body.prepend(bar);return bar;
}

export function setupDesktopFrame():void {
  if(isTauri()){mountDesktopFrame(getCurrentWindow());void showThemedWindow().catch(error=>console.warn('Window show failed',error));}
}
