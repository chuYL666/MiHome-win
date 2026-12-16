import './widget-gallery.css';
import {element,button} from './dom';
import {dismissOnBackdrop} from './dialog-dismiss';
import {bindDialogFocus} from './dialog-focus';
import {dataWidgetCatalog,type DataWidgetKind} from './data-widget';
import type {WidgetSupport} from '../desktop-widgets';

/** 桌面上能选的摄像头：名称、房间和在线状态，离线也能固定，只是画面要等它上线。 */
export interface WidgetGalleryCamera{did:string;name:string;roomName?:string;online?:boolean}

export interface WidgetGalleryOptions{
 /** 每次重绘都读最新的支持状态，固定/取消后组件面板自己刷新。 */
 support:()=>WidgetSupport;
 homeId:()=>string|undefined;
 cameras:()=>readonly WidgetGalleryCamera[];
 /** 设备卡片固定的是 did，桌面组件里只存 did，名称回首页设备列表里找。 */
 deviceName:(did:string)=>string;
 addData:(kind:DataWidgetKind)=>Promise<void>;
 addMonitor:(did:string)=>Promise<void>;
 removePin:(id:string)=>Promise<void>;
 close?:()=>void;
}

const dataPinDid=(kind:DataWidgetKind)=>`dashboard:${kind}`;

/**
 * 桌面小组件面板：把三类可固定的组件（数据看板、监控画面、设备卡片）集中在一个地方，
 * 不用再去右键菜单里找。所有增删都走后端已有命令，面板只负责把状态摆出来。
 */
export function openWidgetGallery(options:WidgetGalleryOptions):HTMLDialogElement{
 const dialog=element('dialog','widget-gallery') as HTMLDialogElement;
 const head=element('div','widget-gallery-head');
 const title=element('div','widget-gallery-title','桌面小组件');
 const close=button('关闭','widget-gallery-close',()=>dialog.close());close.setAttribute('aria-label','关闭');
 head.append(title,close);
 const body=element('div','widget-gallery-body');
 const foot=element('div','widget-gallery-foot');
 const hint=element('span','widget-gallery-hint','固定后会出现在桌面，可拖动、可缩放，双击标题能直接打开设备。');
 const done=button('完成','widget-gallery-done',()=>dialog.close());
 foot.append(hint,done);
 dialog.append(head,body,foot);

 let busy=false,notice='';
 const run=(action:()=>Promise<void>)=>()=>{
  if(busy)return;
  busy=true;notice='';render();
  action().catch((error:unknown)=>{
   notice=error instanceof Error&&error.message?error.message:'操作失败，稍后再试。';
  }).finally(()=>{busy=false;if(dialog.isConnected)render();});
 };

 const row=(name:string,detail:string,control:HTMLButtonElement)=>{
  const line=element('div','widget-gallery-row');
  const text=element('div','widget-gallery-text');
  text.append(element('span','widget-gallery-name',name));
  if(detail)text.append(element('span','widget-gallery-detail',detail));
  line.append(text,control);
  return line;
 };

 const section=(heading:string,note?:string)=>{
  const box=element('section','widget-gallery-section');
  box.append(element('h4','widget-gallery-heading',heading));
  if(note)box.append(element('p','widget-gallery-note',note));
  return box;
 };

 function render():void{
  const support=options.support(),home=options.homeId();
  const pins=support.pins.filter(pin=>!home||pin.homeId===home);
  const enabled=support.supported&&(support.enabledDisplays??0)>0;
  body.replaceChildren();

  if(!support.supported){
   body.append(element('p','widget-gallery-empty',support.reason||'当前系统暂不支持桌面小组件，只有 Windows 桌面版可以固定。'));
   return;
  }
  if(!enabled){
   body.append(element('p','widget-gallery-empty','还没有开启可放置桌面卡片的显示器，请到「设置 → 桌面卡片」开启对应屏幕后再试。'));
  }

  const dataBox=section('数据看板','温度、湿度、用电、用水各一张，固定后数据跟首页看板同源。');
  for(const card of dataWidgetCatalog){
   const pinned=pins.find(pin=>(pin.kind??'device')==='data'&&pin.did===dataPinDid(card.id));
   const action=pinned
    ?button('移除','widget-gallery-remove',run(()=>options.removePin(pinned.id)))
    :button('固定到桌面','widget-gallery-add',run(()=>options.addData(card.id)));
   action.disabled=busy||(!pinned&&!enabled);
   dataBox.append(row(card.label,pinned?'已固定':'未固定',action));
  }
  body.append(dataBox);

  const monitorPinned=pins.find(pin=>pin.kind==='monitor');
  const cameras=options.cameras();
  const monitorBox=section('监控画面','把一台摄像头固定到桌面，组件里直接播实时画面，带声音、对讲、截图和画质切换。');
  if(monitorPinned){
   monitorBox.append(row(options.deviceName(monitorPinned.did),'当前监控组件',button('移除','widget-gallery-remove',run(()=>options.removePin(monitorPinned.id)))));
  }
  if(cameras.length){
   const picker=element('select','widget-gallery-select') as HTMLSelectElement;
   picker.setAttribute('aria-label','选择摄像头');
   for(const camera of cameras){
    const option=element('option','',`${camera.name}${camera.roomName?` · ${camera.roomName}`:''}${camera.online===false?'（离线）':''}`) as HTMLOptionElement;
    option.value=camera.did;picker.append(option);
   }
   picker.disabled=busy||!enabled;
   monitorBox.append(picker);
   const add=button(monitorPinned?'更换摄像头':'固定到桌面','widget-gallery-add',run(()=>{
    const did=picker.value;
    if(did)return options.addMonitor(did);
    return Promise.resolve();
   }));
   add.disabled=busy||!enabled;
   monitorBox.append(add);
  }else{
   monitorBox.append(element('p','widget-gallery-note','这台摄像机还没接入可播画面，先把摄像头加进米家家庭再回来。'));
  }
  body.append(monitorBox);

  const deviceBox=section('设备卡片','在首页右键任意设备选「固定到桌面」，一盏灯、一个插座都能单独摆一张卡。');
  const devicePins=pins.filter(pin=>(pin.kind??'device')==='device');
  if(devicePins.length)for(const pin of devicePins){
   deviceBox.append(row(options.deviceName(pin.did),'设备卡片',button('移除','widget-gallery-remove',run(()=>options.removePin(pin.id)))));
  }else{
   deviceBox.append(element('p','widget-gallery-note','还没有固定的设备卡片。'));
  }
  body.append(deviceBox);

  if(notice)body.append(element('p','widget-gallery-notice',notice));
 }

 bindDialogFocus(dialog,()=>dialog.close());
 dismissOnBackdrop(dialog,()=>dialog.close());
 dialog.addEventListener('close',()=>{dialog.remove();options.close?.();});
 render();
 document.body.append(dialog);
 dialog.showModal();
 return dialog;
}