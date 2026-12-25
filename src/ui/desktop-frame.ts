import {isTauri} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';
import appIconUrl from '../assets/brand/app-icon-blue.svg?url';
import {element} from './dom';
import './desktop-frame.css';
import {nativeFullscreen,setNativeFullscreen} from '../desktop-fullscreen';
import {showThemedWindow,toggleAppearance} from '../appearance';
import {mountAlertInbox} from './alert-inbox-panel';
import {titlebarIcon} from './titlebar-icon';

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
function captionIcon(kind:CaptionIcon):SVGSVGElement { return titlebarIcon(kind); }

type TitleActionIcon='sun'|'moon'|'settings'|'widgets';
function titleActionIcon(kind:TitleActionIcon):SVGSVGElement { return titlebarIcon(kind); }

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
