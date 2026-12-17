import './ui/widget-base.css';
import './theme.css';
import './ui/home-card-motion.css';
import './ui/widget.css';
import './ui/data-widget.css';
import './ui/monitor-wall.css';
import './ui/monitor-widget.css';
import {invoke} from '@tauri-apps/api/core';
import {backgroundWork,ResourceRevisions,setVisualWorkPaused,type ResourceState} from './background-work';
import {listenResourceState} from './resource-events';
import {HostFrames} from './host-frames';
import {listen} from '@tauri-apps/api/event';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {desktopWidgets,widgetSizeAvailable,externalIntentSupersedes,type WidgetView,type HostCard,type HostFrame} from './desktop-widgets';
import {deviceCardView} from './ui/device-card-view';
import {deviceArtwork,deviceArtworkKey} from './ui/device-artwork';
import {cardCaption,cardDisplay,cardReportedIntent,cardActive,deviceCardWorking} from './home-cards';
import {confirmGroupCaption,projectCardStatus,retainConfirmedStatus} from './home-card-display';
import type {DisplayIntent} from './local-display-intent';
import {updateHomeShortcut} from './ui/home-shortcut';
import {element,button} from './ui/dom';
import {CardPress} from './ui/card-press';
import {cardSize} from './card-size';
import {cardSizeMenu,cardMenuKeys,showLargeCardChoice} from './ui/card-size-menu';
import {applyCardMetrics,cancelCardMetrics} from './ui/card-metrics';
import {WidgetDrag} from './ui/widget-drag';
import {PropertyOperations} from './property-operations';
import {CardControlSession} from './card-control-session';
import {SwitchGroupSession} from './switch-group-session';
import type {UiSubmission,UiReadbackFailure} from './ui-control-events';
import {updateCardControls,cancelCardControls} from './ui/card-controls';
import type {Device,DeviceContext,HomeCardIntent} from './types';
import {dataWidgetCard,dataWidgetCatalog,type DataWidgetKind} from './ui/data-widget';
import type {DataWidgetData,MonitorCatalogDevice} from './desktop-widgets';
import {MonitorConnection,type MonitorTransport} from './monitor';
import {Tile} from './ui/monitor-tile';

const root=document.querySelector<HTMLElement>('#app')!,hostLabel=getCurrentWindow().label;
const cards=new Map<string,LiveCard|DataCard|MonitorCard>();let disposed=false,revision=-1,frame=0,queue=new HostFrames(),menu:HTMLElement|undefined;
const hintsLayer=element('div','widget-grid-hints');hintsLayer.setAttribute('aria-hidden','true');root.append(hintsLayer);
let previewColorKey='';let hintKey='';const hintNodes=new Map<string,HTMLElement>();
const resourceRevisions=new ResourceRevisions();let resource:ResourceState={version:1,revision:0,visible:true,refreshMs:30000};
let viewportTimer:ReturnType<typeof setTimeout>|undefined,viewportBusy=false,viewportKey='';
let viewportDirty=false;
const syncViewport=()=>{
 if(disposed)return;
 viewportDirty=true;clearTimeout(viewportTimer);
 viewportTimer=setTimeout(()=>{
  if(disposed||viewportBusy)return;
  viewportDirty=false;viewportBusy=true;
  void desktopWidgets.viewport(innerWidth,motion.matches,Math.max(0,revision)).then(v=>{if(v&&Math.abs(innerWidth-v.width)>1.25)viewportDirty=true;}).catch(()=>{}).finally(()=>{
   viewportBusy=false;if(viewportDirty)syncViewport();
  });
 },70);
};
window.addEventListener('resize',syncViewport);
const report=(error:unknown)=>{root.setAttribute('aria-description',(error as {message?:string})?.message??'操作暂不可用');};
const closeMenu=()=>{if(!menu)return;menu.remove();menu=undefined;void desktopWidgets.menu(null).catch(()=>{});};

class LiveCard {
 gesture(phase:string,kind:'move'|'resize'='move',sequence?:number){
  if(sequence!==undefined&&sequence<this.sequence)return;
  if(phase==='started'&&this.kind===kind&&sequence!==undefined&&sequence===this.sequence)return;
  if(sequence!==undefined)this.sequence=sequence;
  if(phase==='started'){
   if(kind==='move'&&this.resizeAnimation){const at=this.resizeAnimation.currentTime;this.resizeAnimation.pause();this.resizeAnimation.currentTime=at;this.resizeFrozen=true;}
   this.kind=kind;if(!this.drag.active)this.drag.native(phase,kind);
  }else{
   const prior=this.kind??kind;this.kind=undefined;
   if(this.drag.active||phase==='tap')this.drag.native(phase,prior);
   // Move-only frames use the native hit target and need no DOM measurement.
   if(this.regionBusy)this.invalidateRegions();
  }
  if(this.card){this.templateControls.setActive(this.shown&&this.interactive&&!this.view?.error&&cardSize(this.view?.geometry.size)==='large'&&!this.gesturing);updateCardControls(this.card,this.templateControls.presentation,(id,value)=>this.templateControls.write(id,value),this.interactive&&!this.gesturing&&!this.view?.error);}
 }
 get gesturing(){return this.kind!==undefined||this.preview;}
 get suppressClick(){return this.gesturing||this.drag.suppressOpen;}
 get geometry(){return this.view?.geometry;}
 readbackFailure(event:UiReadbackFailure){const view=this.view;if(view?.homeId!==event.homeId||!view.device||!event.dids.includes(view.device.did))return;for(const field of event.fields){this.templateControls.rejectNative(field.id,field.sequence);this.switchGroup.rejectNative(field.id,field.sequence);if(`${view.card?.binding.siid}:${view.card?.binding.piid}`===field.id)this.operations.rejectNative(view.device.did,field.sequence);}}
 submission(event:UiSubmission):void{const view=this.view;if(!view?.device||view.homeId!==event.homeId||!event.dids.includes(view.device.did))return;this.templateControls.reflect(event.controlIds,event.value,event.sequence);if(view.card?.group)this.switchGroup.reflect(`${event.siid}:${event.piid}`,event.value===true||event.value===1,event.sequence);else if(view.card?.binding.siid===event.siid&&view.card.binding.piid===event.piid)this.operations.reflect(view.device.did,event.value===true||event.value===1?'on':'off',cardReportedIntent(view.card),event.sequence);}
 private preview=false;
 private sequence=-1;private kind?:'move'|'resize';private x=0;private y=0;
 private surface=element('div','widget-surface');
 reduceMotion(){if(this.resizeAnimation){this.resizeAnimation.cancel();this.resizeAnimation=undefined;this.invalidateRegions();}if(this.card)cancelCardMetrics(this.card);this.drag.reduceMotion();}
 invalidateRegions(){++this.regionEpoch;this.regionKey='';this.regionAttempts=0;clearTimeout(this.regionRetry);this.regionRetry=undefined;this.scheduleRegions();}
 readonly root=element('div','widget-placement');private card?:HTMLElement;private view?:WidgetView;private interactive=false;
 private shown=true;private regionFrame=0;private regionKey='';private regionRetry:ReturnType<typeof setTimeout>|undefined;private regionAttempts=0;
 private dead=false;private regionBusy=false;private regionDirty=false;private regionEpoch=0;private z?:number;private contentScale?:number;
 private baseWidth=240;private width=0;private height=0;private size?:string;private resizeAnimation?:Animation;private resizeFrozen=false;
 setShown(shown:boolean):void{if(shown===this.shown)return;this.shown=shown;this.switchGroup?.setActive(shown);this.templateControls?.setActive(shown&&this.interactive);setVisualWorkPaused(this.root,!shown);if(shown)this.render();else this.reduceMotion();}
 private press=new CardPress();private drag:WidgetDrag;private operations:PropertyOperations;private templateControls:CardControlSession;
 private switchGroup:SwitchGroupSession;
 constructor(readonly id:string){
  this.root.dataset.widgetId=id;this.drag=new WidgetDrag(id);
  const request=async(_key:string,value:unknown,confirm=false)=>{const r=await desktopWidgets.control(value as HomeCardIntent,confirm,undefined,id);return{outcome:r.verified?'confirmed' as const:'pending' as const,actual:r.actual??undefined,message:r.message};};
  this.operations=new PropertyOperations((k,v)=>request(k,v),(k,v)=>request(k,v,true),()=>this.render());root.append(this.root);
  this.switchGroup=new SwitchGroupSession((groupId,on,requestId,confirmOnly)=>desktopWidgets.switchGroup(this.id,groupId,on,requestId,confirmOnly),()=>this.render(),card=>{
   if(this.view)this.view={...this.view,card,status:confirmGroupCaption(this.view.status??undefined,card)??null};
  });
  this.templateControls=new CardControlSession(change=>desktopWidgets.cardControl(this.id,change),()=>this.render());
 }
 private applyMetrics(card:HTMLElement,size:ReturnType<typeof cardSize>,animate=false){
  const scale=this.contentScale??1,logicalWidth=this.width/scale,logicalHeight=this.height/scale;
  const geometry=this.view?.geometry,free=geometry?.height!==undefined;
  // 自由缩放的卡片按实际宽高排版；旧版栅格卡片继续沿用基准宽度。
  const width=free?logicalWidth:this.baseWidth,height=free?logicalHeight:this.baseWidth*.8;
  applyCardMetrics(card,width,height,size,animate,{width:logicalWidth,height:logicalHeight});
 }
 update(next:HostCard):void{
  const oldWidth=this.width,oldHeight=this.height,size=cardSize(next.view.geometry.size);this.preview=!!next.preview;
  if(next.gesture)this.gesture('started',next.gesture.kind,next.gesture.sequence);
  else if(next.gesture===null&&this.kind)this.gesture('ended');
  const dimensionsChanged=oldWidth!==next.width||oldHeight!==next.height,sizeChanged=this.size!==size;
  const animate=dimensionsChanged&&!!this.card&&!next.preview&&!this.kind&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  const from=animate?(this.resizeAnimation?this.root.getBoundingClientRect():{x:this.x,y:this.y,width:oldWidth,height:oldHeight}):undefined;
  if(this.resizeFrozen){this.resizeFrozen=false;this.resizeAnimation?.cancel();this.resizeAnimation=undefined;this.invalidateRegions();}
  if(this.x!==next.x||this.y!==next.y||this.z===undefined){
   this.x=next.x;this.y=next.y;this.root.style.transform=`translate3d(${next.x}px,${next.y}px,0)`;
  }
  if(this.z!==next.z){this.z=next.z;this.root.style.zIndex=String(next.z);}
  const scale=next.contentScale??1,scaleChanged=this.contentScale!==scale;
  if(scaleChanged){this.contentScale=scale;Object.assign(this.surface.style,{width:`${100/scale}%`,height:`${100/scale}%`,transform:`scale(${scale})`});}
  if(dimensionsChanged){
   this.width=next.width;this.height=next.height;this.resizeAnimation?.cancel();this.resizeAnimation=undefined;
   Object.assign(this.root.style,{width:`${next.width}px`,height:`${next.height}px`});
   if(from){
    const animation=this.root.animate([{transform:`translate3d(${from.x}px,${from.y}px,0)`,width:`${from.width}px`,height:`${from.height}px`},{transform:`translate3d(${next.x}px,${next.y}px,0)`,width:`${next.width}px`,height:`${next.height}px`}],{duration:300,easing:'cubic-bezier(.2,0,0,1)'});this.resizeAnimation=animation;
    const regions=()=>{if(this.resizeAnimation!==animation)return;this.scheduleRegions();requestAnimationFrame(regions);};requestAnimationFrame(regions);
    void animation.finished.then(()=>{if(this.resizeAnimation===animation){this.resizeAnimation=undefined;this.invalidateRegions();}}).catch(()=>{});
   }
  }
  const baseWidth=next.baseWidth??next.view.geometry.width,metricsChanged=baseWidth!==this.baseWidth||sizeChanged||dimensionsChanged;
  this.size=size;this.baseWidth=baseWidth;
  if(this.card&&(metricsChanged||scaleChanged)){if(sizeChanged)this.card.dataset.cardSize=size;this.applyMetrics(this.card,size,!next.preview&&(dimensionsChanged||sizeChanged));}
  if(dimensionsChanged)this.root.classList.toggle('widget-compact',next.height<48);
  const interactiveChanged=this.interactive!==next.interactive;
  if(interactiveChanged||!this.view){this.interactive=next.interactive;this.root.classList.toggle('widget-mirror',!next.interactive);this.root.inert=!next.interactive;this.invalidateRegions();}
  else if(metricsChanged||scaleChanged)this.scheduleRegions();
  if(this.view&&next.view.revision<=this.view.revision&&!interactiveChanged){this.view={...this.view,geometry:next.view.geometry};return;}
  if(next.view.device&&next.view.pending&&externalIntentSupersedes(`${hostLabel}:${this.id}`,next.view.origin,next.view.pending,this.operations.get(next.view.device.did)?.target))this.operations.cancel(next.view.device.did,false);
  const previous=this.view?.status;
  const observed=next.view.status?retainConfirmedStatus(previous??undefined,next.view.status):next.view.status;
  const group=next.view.groupIntent;
  this.view={...next.view,status:(group?.readback?confirmGroupCaption(observed??undefined,group.card):observed)??null};
  const device=next.view.device,error=next.view.error;
  const readable=!!device?.online&&!['authExpired','staleContext','permissionDenied'].includes(error?.kind??'');
  this.templateControls.setAccess(readable&&!device?.sharedReadOnly,readable);
  if(next.view.presentationStale)this.templateControls.unavailable();
  else if(next.view.presentation||size==='large')this.templateControls.accept(next.view.presentation??undefined);
  if(next.view.controlIntent)this.templateControls.receive(next.view.controlIntent);if(next.view.groupIntent){this.switchGroup.accept(next.view.groupIntent.card,false);this.switchGroup.receive(next.view.groupIntent);}this.render();
 }
 private scheduleRegions(){
  if(this.dead||!this.shown||!this.interactive)return;
  this.regionDirty=true;
  if(this.regionFrame||this.regionBusy)return;
  this.regionFrame=requestAnimationFrame(()=>{this.regionFrame=0;this.regionDirty=false;if(!this.card||!this.shown||!this.interactive||this.dead)return;
   const box=this.card.getBoundingClientRect();if(!box.width||!box.height)return;
   const regions:{kind:string;x:number;y:number;width:number;height:number}[]=[{kind:'body',x:0,y:0,width:box.width,height:box.height}];
   for(const node of this.card.querySelectorAll<HTMLElement>('.device-card-top > .device-shortcut,.card-control')){if(node.closest('[hidden]'))continue;const r=node.getBoundingClientRect(),x=Math.max(0,r.x-box.x),y=Math.max(0,r.y-box.y);if(r.width&&r.height)regions.push({kind:'control',x,y,width:Math.max(0,Math.min(r.width,box.width-x)),height:Math.max(0,Math.min(r.height,box.height-y))});}
   const presentation=this.root.getBoundingClientRect();const key=JSON.stringify([regions,presentation.x,presentation.y,presentation.width,presentation.height]);if(key===this.regionKey)return;
   const epoch=this.regionEpoch;
   this.regionBusy=true;
   void desktopWidgets.regions(this.id,box.width,box.height,regions,{x:presentation.x,y:presentation.y,width:presentation.width,height:presentation.height}).then(()=>{
    if(!this.dead&&epoch===this.regionEpoch){this.regionKey=key;this.regionAttempts=0;}
   }).catch(()=>{
    if(this.dead||epoch!==this.regionEpoch)return;
    this.regionKey='';if(this.regionAttempts++<10){clearTimeout(this.regionRetry);this.regionRetry=setTimeout(()=>this.scheduleRegions(),100);}
   }).finally(()=>{this.regionBusy=false;if(this.regionDirty)this.scheduleRegions();});
  });
 }
 private activate=(intent:HomeCardIntent)=>{closeMenu();const view=this.view,raw=view?.card;if(this.interactive&&view?.device&&!view.error&&raw?.enabled){if(raw.group){this.switchGroup.write(intent==='on');return;}this.operations.write(view.device.did,intent,cardReportedIntent(raw));}};
 private caption(view:WidgetView):string{const device=view.device!;const intents:DisplayIntent[]=[...this.switchGroup.displayIntents,...this.templateControls.confirmedCaption(view.status?.revision),...this.templateControls.displayIntents];const op=this.operations.get(device.did),binding=view.card?.binding;if(op?.pending&&binding&&['on','off'].includes(String(op.target)))intents.push({fieldId:`${binding.siid}:${binding.piid}`,value:op.target==='on',order:op.displayOrder??0});return cardCaption(device,device.roomName,view.status?[view.status]:[],projectCardStatus(view.status??undefined,intents));}
 private render():void{
  if(!this.shown)return;
  const view=this.view;if(!view?.device){if(!this.card)this.root.replaceChildren(element('div','widget-unavailable',view?.error?.message??'正在加载设备'));else{this.card.classList.add('offline');const control=this.card.querySelector<HTMLButtonElement>('.device-shortcut');if(control)control.disabled=true;updateCardControls(this.card,undefined,()=>{},false);const caption=this.card.querySelector('.device-room');if(caption)caption.textContent='设备暂不可用';}return;}
  const device=view.device,raw=view.card??undefined,op=this.operations.display(device.did,raw?cardReportedIntent(raw):undefined);
  this.templateControls.setActive(this.shown&&this.interactive&&!view.error&&cardSize(view.geometry.size)==='large'&&!this.gesturing);
  if(raw?.group)this.switchGroup.accept(raw);
  let shortcut=raw?.group?this.switchGroup.display:raw?cardDisplay(raw,device,(op.phase?op.value:view.pending??op.value),!!op.phase||!!view.pending):undefined;
  if(shortcut&&(view.error||!this.interactive))shortcut={...shortcut,enabled:false};
  const pending=!!this.operations.get(device.did)?.pending||!!view.pending;
  if(!this.card||this.card.dataset.deviceId!==device.did){
   this.drag.dispose();this.press.clear();this.card=deviceCardView({device,shortcut,pending,artwork:deviceArtwork(device),caption:this.caption(view),selected:false,open:()=>{if(this.interactive&&!this.drag.suppressOpen&&!menu)void desktopWidgets.open(this.id).catch(report);},activate:this.activate,working:deviceCardWorking(device,view.status?[view.status]:[])});
   this.press.bind(this.card,device.did);this.drag.bind(this.card,report);if(this.kind)this.drag.native('started',this.kind);
   this.surface.replaceChildren(this.card);this.root.replaceChildren(this.surface);
  }else{
   const heading=this.card.querySelector('.device-name-text')??this.card.querySelector('h3');if(heading&&heading.textContent!==device.name)heading.textContent=device.name;
   const art=this.card.querySelector<HTMLElement>('.device-artwork');if(art&&art.dataset.artworkKey!==deviceArtworkKey(device))art.replaceWith(deviceArtwork(device));
   const caption=this.card.querySelector('.device-room'),text=view.error?'设备暂不可用':this.caption(view);if(caption&&caption.textContent!==text)caption.textContent=text;
   this.card.classList.toggle('is-active',cardActive(shortcut,device));this.card.classList.toggle('is-working',deviceCardWorking(device,view.status?[view.status]:[]));this.card.classList.toggle('offline',!device.online);
   const old=this.card.querySelector('.device-status');if(old)updateHomeShortcut(old,device,shortcut,pending,this.activate);
  }
  const size=cardSize(view.geometry.size);this.card.dataset.cardSize=size;updateCardControls(this.card,this.templateControls.presentation,(id,value)=>this.templateControls.write(id,value),this.interactive&&!this.gesturing&&!view.error);this.applyMetrics(this.card,size);this.scheduleRegions();
  if(view.error)this.card.setAttribute('aria-description',view.error.message);else this.card.removeAttribute('aria-description');
 }
 dispose(){this.dead=true;this.shown=false;++this.regionEpoch;clearTimeout(this.regionRetry);cancelAnimationFrame(this.regionFrame);this.resizeAnimation?.cancel();if(this.card){cancelCardMetrics(this.card);cancelCardControls(this.card);}this.switchGroup.dispose();this.templateControls.dispose();this.operations.reset();this.drag.dispose();this.press.clear();this.root.remove();}
}


/** 数据看板卡片：只读展示温度/湿度/用电/用水，标题按钮和右键都能直接切换看板。 */
class DataCard {
 readonly root=element('div','widget-placement');
 private surface=element('div','widget-surface');
 private card?:HTMLElement;private view?:WidgetView;private interactive=false;shown=true;
 private x=0;private y=0;private z?:number;private contentScale?:number;private width=0;private height=0;private size:ReturnType<typeof cardSize>='medium';
 private dead=false;private regionFrame=0;private regionKey='';private regionBusy=false;private regionDirty=false;private regionEpoch=0;private regionAttempts=0;private regionRetry?:ReturnType<typeof setTimeout>;
 private drag:WidgetDrag;private kindValue?:'move'|'resize';private sequence=-1;private preview=false;
 constructor(readonly id:string){this.root.dataset.widgetId=id;this.drag=new WidgetDrag(id);this.root.append(this.surface);root.append(this.root);}
 get gesturing(){return this.kindValue!==undefined||this.preview;}
 get suppressClick(){return this.gesturing||this.drag.suppressOpen;}
 get geometry(){return this.view?.geometry;}
 get dataKind():DataWidgetKind|undefined{return this.view?.data?.kind;}
 gesture(phase:string,kind:'move'|'resize'='move',sequence?:number){
  if(sequence!==undefined&&sequence<this.sequence)return;
  if(phase==='started'&&this.kindValue===kind&&sequence!==undefined&&sequence===this.sequence)return;
  if(sequence!==undefined)this.sequence=sequence;
  if(phase==='started'){this.kindValue=kind;if(!this.drag.active)this.drag.native(phase,kind);}
  else{const prior=this.kindValue??kind;this.kindValue=undefined;if(this.drag.active||phase==='tap')this.drag.native(phase,prior);if(this.regionBusy)this.invalidateRegions();}
 }
 reduceMotion(){}
 submission(_event:UiSubmission):void{}
 readbackFailure(_event:UiReadbackFailure):void{}
 setShown(shown:boolean){if(shown===this.shown)return;this.shown=shown;setVisualWorkPaused(this.root,!shown);if(shown){this.render();this.scheduleRegions();}}
 showRefreshing(){this.card?.classList.add('is-refreshing');setTimeout(()=>this.card?.classList.remove('is-refreshing'),1800);}
 invalidateRegions(){++this.regionEpoch;this.regionKey='';this.regionAttempts=0;clearTimeout(this.regionRetry);this.regionRetry=undefined;this.scheduleRegions();}
 update(next:HostCard):void{
  const oldWidth=this.width,oldHeight=this.height,size=cardSize(next.view.geometry.size);this.preview=!!next.preview;
  if(next.gesture)this.gesture('started',next.gesture.kind,next.gesture.sequence);else if(next.gesture===null&&this.kindValue)this.gesture('ended');
  if(this.x!==next.x||this.y!==next.y||this.z===undefined){this.x=next.x;this.y=next.y;this.root.style.transform=`translate3d(${next.x}px,${next.y}px,0)`;}
  if(this.z!==next.z){this.z=next.z;this.root.style.zIndex=String(next.z);}
  const scale=next.contentScale??1,scaleChanged=this.contentScale!==scale;
  if(scaleChanged){this.contentScale=scale;Object.assign(this.surface.style,{width:`${100/scale}%`,height:`${100/scale}%`,transform:`scale(${scale})`});}
  if(oldWidth!==next.width||oldHeight!==next.height){
   this.width=next.width;this.height=next.height;
   Object.assign(this.root.style,{width:`${next.width}px`,height:`${next.height}px`});
   this.root.classList.toggle('widget-compact',next.height<48);
  }
  const interactiveChanged=this.interactive!==next.interactive;
  if(interactiveChanged){this.interactive=next.interactive;this.root.classList.toggle('widget-mirror',!next.interactive);this.root.inert=!next.interactive;}
  const changed=!this.view||next.view.revision>this.view.revision||this.view.data!==next.view.data||this.view.error!==next.view.error;
  this.view=next.view;this.size=size;
  if(changed||!this.card||this.card.dataset.cardSize!==size||oldWidth!==next.width||oldHeight!==next.height)this.render();
  if(interactiveChanged||scaleChanged||oldWidth!==next.width||oldHeight!==next.height||changed)this.scheduleRegions();
 }
 private render():void{
  if(!this.shown)return;
  const view=this.view,data=(view?.data??undefined) as DataWidgetData|undefined,size=this.size;
  const card=dataWidgetCard(data,size,anchor=>{const box=anchor.getBoundingClientRect();openDataMenu(this,box.x,box.bottom+4);},view?.error?.message);
  this.card=card;this.drag.bind(card,report);this.surface.replaceChildren(card);this.root.replaceChildren(this.surface);
 }
 private scheduleRegions(){
  if(this.dead||!this.shown||!this.interactive)return;
  this.regionDirty=true;
  if(this.regionFrame||this.regionBusy)return;
  this.regionFrame=requestAnimationFrame(()=>{
   this.regionFrame=0;this.regionDirty=false;
   if(!this.card||!this.shown||!this.interactive||this.dead)return;
   const box=this.card.getBoundingClientRect();if(!box.width||!box.height)return;
   const regions=[{kind:'body',x:0,y:0,width:box.width,height:box.height}];
   const presentation=this.root.getBoundingClientRect();
   const key=JSON.stringify([box.width,box.height,presentation.x,presentation.y,presentation.width,presentation.height]);
   if(key===this.regionKey)return;
   const epoch=this.regionEpoch;
   this.regionBusy=true;
   void desktopWidgets.regions(this.id,box.width,box.height,regions,{x:presentation.x,y:presentation.y,width:presentation.width,height:presentation.height}).then(()=>{
    if(!this.dead&&epoch===this.regionEpoch){this.regionKey=key;this.regionAttempts=0;}
   }).catch(()=>{
    if(this.dead||epoch!==this.regionEpoch)return;
    this.regionKey='';if(this.regionAttempts++<10){clearTimeout(this.regionRetry);this.regionRetry=setTimeout(()=>this.scheduleRegions(),100);}
   }).finally(()=>{this.regionBusy=false;if(this.regionDirty)this.scheduleRegions();});
  });
 }
 dispose(){this.dead=true;this.shown=false;++this.regionEpoch;clearTimeout(this.regionRetry);cancelAnimationFrame(this.regionFrame);this.drag.dispose();this.root.remove();}
}


/** 监控画面卡片：在桌面直接看一台摄像头，标题按钮和右键菜单可随时换别的摄像头。 */
class MonitorCard {
 readonly root=element('div','widget-placement');
 private surface=element('div','widget-surface');
 private card?:HTMLElement;private titleText?:HTMLElement;
 private view?:WidgetView;private interactive=false;shown=true;
 private x=0;private y=0;private z?:number;private contentScale?:number;private width=0;private height=0;
 private dead=false;private regionFrame=0;private regionKey='';private regionBusy=false;private regionDirty=false;private regionEpoch=0;private regionAttempts=0;private regionRetry?:ReturnType<typeof setTimeout>;
 private drag:WidgetDrag;private kindValue?:'move'|'resize';private sequence=-1;private preview=false;
 private tile?:Tile;private connection?:MonitorConnection;private observer?:MutationObserver;
 private catalog:MonitorCatalogDevice[]=[];private generation?:number;private quality?:string;private openKey='';private pendingOpen=false;
 alwaysOnTop=false;private lockBusy=false;
 constructor(readonly id:string){this.root.dataset.widgetId=id;this.drag=new WidgetDrag(id);this.root.append(this.surface);root.append(this.root);}
 get gesturing(){return this.kindValue!==undefined||this.preview;}
 get suppressClick(){return this.gesturing||this.drag.suppressOpen;}
 get geometry(){return this.view?.geometry;}
 get currentDid():string|undefined{return this.view?.device?.did;}
 get catalogDevices():readonly MonitorCatalogDevice[]{return this.catalog;}
 gesture(phase:string,kind:'move'|'resize'='move',sequence?:number){
  if(sequence!==undefined&&sequence<this.sequence)return;
  if(phase==='started'&&this.kindValue===kind&&sequence!==undefined&&sequence===this.sequence)return;
  if(sequence!==undefined)this.sequence=sequence;
  if(phase==='started'){
   this.kindValue=kind;if(!this.drag.active)this.drag.native(phase,kind);
   // 开始拖动卡片时收起画面上的弹出面板和卡片菜单，免得留在桌面上。
   this.tile?.dismissOverlay();
   if(menu?.dataset.widgetId===this.id)closeMenu();
  }else{const prior=this.kindValue??kind;this.kindValue=undefined;if(this.drag.active||phase==='tap')this.drag.native(phase,prior);if(this.regionBusy)this.invalidateRegions();}
 }
 reduceMotion(){}
 submission(_event:UiSubmission):void{}
 readbackFailure(_event:UiReadbackFailure):void{}
 setShown(shown:boolean){
  if(shown===this.shown)return;
  this.shown=shown;setVisualWorkPaused(this.root,!shown);
  if(shown){
   this.tile?.setResourcePaused(false);
   if(this.pendingOpen&&this.tile&&this.connection&&this.view&&this.generation!==undefined){
    this.pendingOpen=false;this.connection.setPollingPaused(false);this.connection.open({homeId:this.view.homeId,generation:this.generation},[this.tile.device.did]);
   }else this.connection?.setPollingPaused(false);
   this.scheduleRegions();
  }else{
   this.tile?.setResourcePaused(true);
   this.connection?.setPollingPaused(true);
  }
 }
 invalidateRegions(){++this.regionEpoch;this.regionKey='';this.regionAttempts=0;clearTimeout(this.regionRetry);this.regionRetry=undefined;this.scheduleRegions();}
 update(next:HostCard):void{
  const oldWidth=this.width,oldHeight=this.height,size=cardSize(next.view.geometry.size);this.preview=!!next.preview;
  if(next.gesture)this.gesture('started',next.gesture.kind,next.gesture.sequence);else if(next.gesture===null&&this.kindValue)this.gesture('ended');
  if(this.x!==next.x||this.y!==next.y||this.z===undefined){this.x=next.x;this.y=next.y;this.root.style.transform=`translate3d(${next.x}px,${next.y}px,0)`;}
  if(this.z!==next.z){this.z=next.z;this.root.style.zIndex=String(next.z);}
  const scale=next.contentScale??1,scaleChanged=this.contentScale!==scale;
  if(scaleChanged){this.contentScale=scale;Object.assign(this.surface.style,{width:`${100/scale}%`,height:`${100/scale}%`,transform:`scale(${scale})`});}
  const resized=oldWidth!==next.width||oldHeight!==next.height;
  if(resized){
   this.width=next.width;this.height=next.height;
   Object.assign(this.root.style,{width:`${next.width}px`,height:`${next.height}px`});
   this.root.classList.toggle('widget-compact',next.height<48);
  }
  const interactiveChanged=this.interactive!==next.interactive;
  if(interactiveChanged){this.interactive=next.interactive;this.root.classList.toggle('widget-mirror',!next.interactive);this.root.inert=!next.interactive;}
  this.view=next.view;this.catalog=next.view.monitor?.catalog??[];
  if(!this.card)this.buildShell();
  this.syncLockUi(!!next.view.alwaysOnTop);
  this.card!.dataset.cardSize=size;
  const name=next.view.device?.name??'监控画面';
  if(this.titleText&&this.titleText.textContent!==name)this.titleText.textContent=name;
  this.syncStream();
  if(interactiveChanged||scaleChanged||resized)this.invalidateRegions();else this.scheduleRegions();
 }
 private buildShell(){
  const card=element('div','widget-monitor-card');
  const title=element('button','widget-monitor-title');title.type='button';title.setAttribute('aria-haspopup','menu');
  const text=element('span','widget-monitor-title-text','监控画面');const caret=element('span','widget-monitor-caret','▾');
  title.append(text,caret);title.addEventListener('click',()=>{const box=title.getBoundingClientRect();openMonitorMenu(this,box.x,box.bottom+6);});
  const head=element('div','widget-monitor-head',title);
  card.append(head);this.card=card;this.titleText=text;
  this.syncLockUi(this.alwaysOnTop);
  // 工具栏默认隐藏，悬停显示、移走收起；class 变化会被 MutationObserver 捕获并重算可点区域。
  const settleHover=()=>{if(!card.matches(':hover'))card.classList.remove('is-hovering');};
  card.addEventListener('pointerenter',()=>card.classList.add('is-hovering'));
  card.addEventListener('pointerleave',()=>card.classList.remove('is-hovering'));
  card.addEventListener('pointercancel',()=>card.classList.remove('is-hovering'));
  document.addEventListener('pointerdown',event=>{if(!card.contains(event.target as Node))card.classList.remove('is-hovering');},true);
  window.addEventListener('blur',()=>card.classList.remove('is-hovering'));
  document.addEventListener('mouseleave',()=>card.classList.remove('is-hovering'));
  window.setInterval(settleHover,500);
  this.drag.bind(card,report);this.surface.replaceChildren(card);this.root.replaceChildren(this.surface);
 }
 private teardownStream(){
  this.observer?.disconnect();this.observer=undefined;
  const tile=this.tile;this.tile=undefined;if(tile)tile.dispose();
  const connection=this.connection;this.connection=undefined;if(connection)connection.close();
  this.card?.classList.remove('has-stream');
  this.openKey='';this.pendingOpen=false;
 }
 private showPlaceholder(text:string){
  const card=this.card;if(!card)return;
  let node=card.querySelector<HTMLElement>('.widget-monitor-placeholder');
  if(!node){node=element('div','widget-monitor-placeholder widget-unavailable');card.append(node);}
  if(node.textContent!==text)node.textContent=text;
 }
 /** 按当前设备、代次决定是复用、重建还是拆掉视频会话；刷新卡片状态不会打断正在播放的画面。 */
 private syncStream(){
  const view=this.view,card=this.card;if(!card||!view)return;
  const generation=view.monitor?.generation;this.generation=generation;
  const device=view.device;
  if(!device||generation===undefined){
   if(this.openKey||this.tile)this.teardownStream();
   this.showPlaceholder(view.error?.message??'正在加载监控画面');
   return;
  }
  const key=`${view.homeId}|${generation}|${device.did}|${device.model}`;
  if(this.openKey!==key){
   this.teardownStream();
   card.querySelector('.widget-monitor-placeholder')?.remove();
   this.openKey=key;
   this.buildStream(device,generation);
   return;
  }
  this.tile?.setDevice(device);
 }
 private buildStream(device:Device,generation:number){
  const card=this.card,view=this.view;if(!card||!view)return;
  const context:DeviceContext={homeId:view.homeId,generation,did:device.did};
  const transport:MonitorTransport={
   create:(c,dids)=>desktopWidgets.monitorCreate(this.id,c.homeId,c.generation,dids),
   read:(c,id)=>desktopWidgets.monitorRead(this.id,c.homeId,c.generation,id),
   retry:(c,id,did)=>desktopWidgets.monitorRetry(this.id,c.homeId,c.generation,id,did),
   stop:(c,id)=>desktopWidgets.monitorStop(this.id,c.homeId,c.generation,id),
   command:(c,id,did,revision,operation)=>desktopWidgets.monitorCommand(this.id,{homeId:c.homeId,generation:c.generation,viewerId:id,did,revision},operation),
   screenshot:(c,id,did,revision,png)=>desktopWidgets.monitorScreenshot(this.id,{homeId:c.homeId,generation:c.generation,viewerId:id,did,revision},png),
   detailOpen:(c,id,did,revision)=>desktopWidgets.monitorDetailOpen(this.id,{homeId:c.homeId,generation:c.generation,viewerId:id,did,revision}),
   detailCommand:(c,id,did,revision,leaseId,operation)=>desktopWidgets.monitorDetailCommand(this.id,{homeId:c.homeId,generation:c.generation,viewerId:id,did,revision},leaseId,operation),
   microphone:(c,id,did,revision,leaseId,packet)=>desktopWidgets.monitorMicrophone(this.id,{homeId:c.homeId,generation:c.generation,viewerId:id,did,revision},leaseId,packet),
   detailClose:(c,id,did,revision,leaseId)=>desktopWidgets.monitorDetailClose(this.id,{homeId:c.homeId,generation:c.generation,viewerId:id,did,revision},leaseId),
  };
  const connection=new MonitorConnection(transport,rows=>{
   if(this.connection!==connection)return;
   const tile=this.tile;if(!tile)return;
   for(const row of rows)if(row.did===tile.device.did)tile.update(row,connection.generation);
  },error=>{if(this.connection===connection)report(error);});
  this.connection=connection;
  const tile=new Tile(device,()=>connection.retry(device.did),()=>connection.decoderFailed(device.did),{
   fullscreenInWall:()=>true,
   initialQuality:this.quality,
   rememberQuality:quality=>{this.quality=quality;},
   stalled:()=>{connection.retryStream(device.did);},
   recovered:()=>{},
   command:(revision,operation)=>connection.command(device.did,revision,operation),
   screenshot:(revision,png)=>connection.screenshot(device.did,revision,png),
   open:()=>{void desktopWidgets.open(this.id).catch(report);},
   context,
   microphone:(revision,packet)=>connection.microphone(device.did,revision,null,packet),
   beforeTalk:async()=>{},
  });
  this.tile=tile;card.append(tile.root);card.classList.add('has-stream');
  // 工具栏按钮、弹出菜单的显隐都会改变可点区域，用观察器跟上这些 DOM 变化。
  const observer=new MutationObserver(()=>{if(this.observer===observer)this.scheduleRegions();});
  observer.observe(card,{subtree:true,attributes:true,attributeFilter:['hidden','disabled','class','aria-expanded','data-state'],childList:true});
  this.observer=observer;
  if(this.shown)connection.open(context,[device.did]);
  else{this.pendingOpen=true;tile.setResourcePaused(true);connection.setPollingPaused(true);}
 }
 /** 常显锁定：通过右键菜单开启/关闭；开启后监控卡片始终置顶，可同时锁定多张。 */
 async toggleAlwaysOnTop(){
  if(this.lockBusy||this.dead)return;
  this.lockBusy=true;const wanted=!this.alwaysOnTop;
  try{const enabled=await desktopWidgets.monitorAlwaysOnTop(this.id,wanted);this.syncLockUi(!!enabled);}
  catch(error){report(error);}
  finally{this.lockBusy=false;}
 }
 private syncLockUi(on:boolean){
  this.alwaysOnTop=on;
  this.card?.classList.toggle('is-locked',on);
 }
 /** 菜单里的「重新连接」：强制这台摄像头重新起流。 */
 reconnectNow(){
  const did=this.tile?.device.did;
  if(did&&this.connection)this.connection.retryStream(did);
  else this.syncStream();
 }
 private scheduleRegions(){
  if(this.dead||!this.shown||!this.interactive)return;
  this.regionDirty=true;
  if(this.regionFrame||this.regionBusy)return;
  this.regionFrame=requestAnimationFrame(()=>{
   this.regionFrame=0;this.regionDirty=false;
   if(!this.card||!this.shown||!this.interactive||this.dead)return;
   const box=this.card.getBoundingClientRect();if(!box.width||!box.height)return;
   const regions:{kind:string;x:number;y:number;width:number;height:number}[]=[{kind:'body',x:0,y:0,width:box.width,height:box.height}];
   const nodes=this.card.querySelectorAll<HTMLElement>('.widget-monitor-title,.monitor-tile-tools>.monitor-tile-button,.monitor-quality-menu button,.monitor-zoom-menu .monitor-zoom-step,.monitor-zoom-menu .monitor-zoom-range,.monitor-ptz-menu .monitor-ptz-direction,.monitor-retry');
   for(const node of nodes){
    if(node.hidden||node.closest('[hidden]'))continue;
    const style=getComputedStyle(node);if(style.display==='none'||style.visibility==='hidden'||style.pointerEvents==='none')continue;
    const r=node.getBoundingClientRect(),x=Math.max(0,r.x-box.x),y=Math.max(0,r.y-box.y);
    if(r.width<2||r.height<2||x>=box.width||y>=box.height)continue;
    regions.push({kind:'control',x,y,width:Math.max(0,Math.min(r.width,box.width-x)),height:Math.max(0,Math.min(r.height,box.height-y))});
    if(regions.length>=64)break;
   }
   const presentation=this.root.getBoundingClientRect();
   const key=JSON.stringify([regions,presentation.x,presentation.y,presentation.width,presentation.height]);if(key===this.regionKey)return;
   const epoch=this.regionEpoch;this.regionBusy=true;
   void desktopWidgets.regions(this.id,box.width,box.height,regions,{x:presentation.x,y:presentation.y,width:presentation.width,height:presentation.height}).then(()=>{
    if(!this.dead&&epoch===this.regionEpoch){this.regionKey=key;this.regionAttempts=0;}
   }).catch(()=>{
    if(this.dead||epoch!==this.regionEpoch)return;
    this.regionKey='';if(this.regionAttempts++<10){clearTimeout(this.regionRetry);this.regionRetry=setTimeout(()=>this.scheduleRegions(),100);}
   }).finally(()=>{this.regionBusy=false;if(this.regionDirty)this.scheduleRegions();});
  });
 }
 dispose(){this.dead=true;this.shown=false;++this.regionEpoch;clearTimeout(this.regionRetry);cancelAnimationFrame(this.regionFrame);this.observer?.disconnect();this.observer=undefined;this.teardownStream();if(menu?.dataset.widgetId===this.id)closeMenu();this.drag.dispose();this.root.remove();}
}

/** 数据看板卡片的右键/标题菜单：四张看板直接切换，另有卡片大小、立即刷新和取消固定。 */
function openDataMenu(live:DataCard,x:number,y:number){
 if(!live.shown||live.gesturing)return;
 const frame=live.geometry,current=live.dataKind;if(!frame||!current)return;
 // 再点一次标题按钮是收起菜单；右键时上层已先关掉旧菜单，不受这里影响。
 if(menu?.dataset.widgetId===live.id){closeMenu();return;}
 closeMenu();
 const group=element('div','card-size-menu widget-data-menu-kinds');group.setAttribute('role','group');group.setAttribute('aria-label','切换数据看板');
 for(const option of dataWidgetCatalog){
  const item=button(option.label,`account-menu-item widget-data-menu-item${option.id===current?' is-current':''}`,()=>{
   if(option.id===current){closeMenu();return;}
   const active=menu;if(!active)return;
   void desktopWidgets.switchData(live.id,option.id).then(()=>{if(menu===active)closeMenu();}).catch(error=>{
    if(menu!==active)return;
    report(error);active.querySelector('[role=alert]')?.remove();
    const message=element('small','settings-error',(error as {message?:string})?.message??'看板未能切换');message.setAttribute('role','alert');active.append(message);placeMenu(x,y);
   });
  });
  item.setAttribute('role','menuitemradio');item.setAttribute('aria-checked',String(option.id===current));
  item.prepend(element('span','widget-data-menu-tick',option.id===current?'✓':''));
  group.append(item);
 }
 const choices=cardSizeMenu(cardSize(frame.size),size=>{
  if(size===cardSize(frame.size)){closeMenu();return;}
  const active=menu;if(!active)return;
  const enabled=[...active.querySelectorAll<HTMLButtonElement>('button')].filter(b=>!b.disabled);
  enabled.forEach(b=>b.disabled=true);
  void desktopWidgets.resize(live.id,size).then(()=>{if(menu===active)closeMenu();}).catch(error=>{
   if(menu!==active)return;
   report(error);active.querySelector('[role=alert]')?.remove();
   const message=element('small','settings-error',(error as {message?:string})?.message??'卡片尺寸未能保存');message.setAttribute('role','alert');active.append(message);enabled.forEach(b=>b.disabled=false);placeMenu(x,y);
  });
 },()=>true,false);
 const separator=element('div','widget-menu-separator');separator.setAttribute('role','separator');
 const refresh=button('立即刷新','account-menu-item widget-refresh-menu-item',()=>{closeMenu();live.showRefreshing();void desktopWidgets.refreshData(live.id).catch(report);});
 refresh.setAttribute('role','menuitem');
 const remove=button('取消固定','account-menu-item widget-unpin-menu-item',()=>{closeMenu();void desktopWidgets.unpin(live.id).catch(report);});remove.setAttribute('role','menuitem');
 menu=element('div','widget-menu widget-data-menu device-context-menu',element('div','widget-menu-heading','数据看板'),group,separator,choices,refresh,remove);
 menu.setAttribute('role','menu');menu.setAttribute('aria-label','数据看板选项');menu.dataset.widgetId=live.id;
 menu.addEventListener('pointerdown',event=>event.stopPropagation());menu.addEventListener('click',event=>event.stopPropagation());
 cardMenuKeys(menu,closeMenu);root.append(menu);placeMenu(x,y);
 menu.querySelector<HTMLButtonElement>('button:not(:disabled):not([hidden])')?.focus({preventScroll:true});
}


/** 监控画面卡片的标题/右键菜单：切换摄像头、卡片大小、重新连接、打开设备详情和取消固定。 */
function openMonitorMenu(live:MonitorCard,x:number,y:number){
 if(!live.shown||live.gesturing)return;
 const frame=live.geometry;if(!frame)return;
 if(menu?.dataset.widgetId===live.id){closeMenu();return;}
 closeMenu();
 const current=live.currentDid,catalog=live.catalogDevices;
 const heading=element('div','widget-menu-heading','切换摄像头');
 const group=element('div','widget-monitor-menu-list');group.setAttribute('role','group');group.setAttribute('aria-label','切换摄像头');
 for(const option of catalog){
  const label=option.roomName?`${option.name} · ${option.roomName}`:option.name;
  const item=button(label,`account-menu-item widget-monitor-menu-item${option.did===current?' is-current':''}`,()=>{
   if(option.did===current){closeMenu();return;}
   const active=menu;if(!active)return;
   const buttons=[...active.querySelectorAll<HTMLButtonElement>('button')];buttons.forEach(b=>b.disabled=true);
   void desktopWidgets.switchMonitor(live.id,option.did).then(()=>{if(menu===active)closeMenu();}).catch(error=>{
    if(menu!==active)return;
    report(error);active.querySelector('[role=alert]')?.remove();
    const message=element('small','settings-error',(error as {message?:string})?.message??'摄像头未能切换');message.setAttribute('role','alert');active.append(message);buttons.forEach(b=>b.disabled=false);placeMenu(x,y);
   });
  });
  item.setAttribute('role','menuitemradio');item.setAttribute('aria-checked',String(option.did===current));
  item.prepend(element('span','widget-data-menu-tick',option.did===current?'✓':''));
  if(option.online===false)item.append(element('span','widget-monitor-offline','离线'));
  group.append(item);
 }
 if(!catalog.length)group.append(element('div','widget-monitor-empty-hint','本家庭暂无可切换的摄像头'));
 else if(catalog.length===1&&catalog[0].did===current)group.append(element('div','widget-monitor-empty-hint','当前家庭没有其它摄像头'));
 const choices=cardSizeMenu(cardSize(frame.size),size=>{
  if(size===cardSize(frame.size)){closeMenu();return;}
  const active=menu;if(!active)return;
  const enabled=[...active.querySelectorAll<HTMLButtonElement>('button')].filter(b=>!b.disabled);enabled.forEach(b=>b.disabled=true);
  void desktopWidgets.resize(live.id,size).then(()=>{if(menu===active)closeMenu();}).catch(error=>{
   if(menu!==active)return;report(error);active.querySelector('[role=alert]')?.remove();
   const message=element('small','settings-error',(error as {message?:string})?.message??'卡片尺寸未能保存');message.setAttribute('role','alert');active.append(message);enabled.forEach(b=>b.disabled=false);placeMenu(x,y);
  });
 },()=>true,true);
 const reconnect=button('重新连接','account-menu-item widget-refresh-menu-item',()=>{closeMenu();live.reconnectNow();});reconnect.setAttribute('role','menuitem');
 const lock=button(live.alwaysOnTop?'常显锁定（已开启）':'常显锁定','account-menu-item widget-monitor-lock-menu-item',()=>{closeMenu();void live.toggleAlwaysOnTop();});
 lock.setAttribute('role','menuitemcheckbox');lock.setAttribute('aria-checked',String(live.alwaysOnTop));lock.prepend(element('span','widget-data-menu-tick',live.alwaysOnTop?'✓':''));
 const open=button('打开设备详情','account-menu-item',()=>{closeMenu();void desktopWidgets.open(live.id).catch(report);});open.setAttribute('role','menuitem');
 const separator=element('div','widget-menu-separator');separator.setAttribute('role','separator');
 const remove=button('取消固定','account-menu-item widget-unpin-menu-item',()=>{closeMenu();void desktopWidgets.unpin(live.id).catch(report);});remove.setAttribute('role','menuitem');
 menu=element('div','widget-menu widget-monitor-menu-popup device-context-menu',heading,group,separator,choices,reconnect,lock,open,remove);
 menu.setAttribute('role','menu');menu.setAttribute('aria-label','监控画面选项');menu.dataset.widgetId=live.id;
 menu.addEventListener('pointerdown',event=>event.stopPropagation());menu.addEventListener('click',event=>event.stopPropagation());
 cardMenuKeys(menu,closeMenu);root.append(menu);placeMenu(x,y);
 menu.querySelector<HTMLButtonElement>('button:not(:disabled):not([hidden])')?.focus({preventScroll:true});
}

function apply(next:HostFrame){
 const dragged=next.cards.find(c=>c.gesture?.kind==='move');if(dragged&&previewColorKey!==`${dragged.view.id}:${dragged.gesture?.sequence}`){previewColorKey=`${dragged.view.id}:${dragged.gesture?.sequence}`;const node=cards.get(dragged.view.id)?.root.querySelector('.device-card');if(node)hintsLayer.style.setProperty('--drop-color',getComputedStyle(node).backgroundColor);}
 if(next.revision<revision)return;revision=next.revision;
 const hk=JSON.stringify(next.hints??[]);if(hk!==hintKey){
  hintKey=hk;const keep=new Set<string>();
  for(const h of next.hints??[]){
   const key=JSON.stringify([h.x,h.y,h.width,h.height]);keep.add(key);let node=hintNodes.get(key);
   if(!node){node=element('div','widget-grid-hint');Object.assign(node.style,{left:`${h.x}px`,top:`${h.y}px`,width:`${h.width}px`,height:`${h.height}px`});hintNodes.set(key,node);hintsLayer.append(node);}
   node.className=`widget-grid-hint ${h.state}`;
  }
  for(const[key,node]of hintNodes)if(!keep.has(key)){node.remove();hintNodes.delete(key);}
 }

 const key=JSON.stringify(next.viewport);if(viewportKey!==key||next.reset){viewportKey=key;const c=next.viewport.clip;root.style.clipPath=c?`inset(${c.y}px ${Math.max(0,next.viewport.width-c.x-c.width)}px ${Math.max(0,next.viewport.height-c.y-c.height)}px ${c.x}px)`:'none';syncViewport();}
 if(next.reset){const keep=new Set(next.cards.map(c=>c.view.id));for(const[id,card]of cards)if(!keep.has(id)){card.dispose();cards.delete(id);}}
 for(const id of next.removed){cards.get(id)?.dispose();cards.delete(id);}
 if(next.reset&&!next.cards.length)closeMenu();
 for(const card of next.cards){let live=cards.get(card.view.id);const created=!live;if(!live){live=card.view.monitor!==undefined&&card.view.monitor!==null?new MonitorCard(card.view.id):card.view.data!==undefined&&card.view.data!==null?new DataCard(card.view.id):new LiveCard(card.view.id);cards.set(card.view.id,live);}live.setShown(!!card.gesture||!!card.preview||(resource.visible&&(created||(resource.visibleCards?.includes(card.view.id)??true))));live.update(card);if(next.reset)live.invalidateRegions();}
}
function accept(next:HostFrame){if(!queue.push(next)||frame)return;frame=requestAnimationFrame(()=>{frame=0;const pending=queue.drain();if(pending)apply(pending);});}
function acceptResources(state:ResourceState){if(!resourceRevisions.accept(state))return;resource=state;backgroundWork.setPaused(!state.visible);const visible=state.visibleCards&&new Set(state.visibleCards);for(const[id,card]of cards)card.setShown(card.gesturing||(state.visible&&(!visible||visible.has(id))));}
function placeMenu(x:number,y:number){
 if(!menu)return;const rect=menu.getBoundingClientRect();menu.style.left=`${Math.max(4,Math.min(x,innerWidth-rect.width-4))}px`;menu.style.top=`${Math.max(4,Math.min(y,innerHeight-rect.height-4))}px`;
 const box=menu.getBoundingClientRect();void desktopWidgets.menu({x:box.x,y:box.y,width:box.width,height:box.height}).catch(report);
}
root.addEventListener('contextmenu',event=>{
 const placement=(event.target as Element).closest<HTMLElement>('.widget-placement');if(!placement||placement.inert)return;
 event.preventDefault();closeMenu();const id=placement.dataset.widgetId!,live=cards.get(id);if(!live||live.gesturing)return;
 if(live instanceof MonitorCard){openMonitorMenu(live,event.clientX,event.clientY);return;}
 if(live instanceof DataCard){openDataMenu(live,event.clientX,event.clientY);return;}
 const frame=live.geometry;if(!frame)return;
 const choices=cardSizeMenu(cardSize(frame.size),size=>{
  if(size===cardSize(frame.size)){closeMenu();return;}
  const active=menu;if(!active)return;const enabled=[...active.querySelectorAll<HTMLButtonElement>('button')].filter(b=>!b.disabled);enabled.forEach(b=>b.disabled=true);
  void desktopWidgets.resize(id,size).then(()=>{if(menu===active)closeMenu();}).catch(error=>{if(menu!==active)return;report(error);active.querySelector('[role=alert]')?.remove();const message=element('small','settings-error',(error as {message?:string})?.message??'卡片尺寸未能保存');message.setAttribute('role','alert');active.append(message);enabled.forEach(b=>b.disabled=false);placeMenu(event.clientX,event.clientY);});
 },size=>widgetSizeAvailable(frame,size,[...cards.values()].filter(c=>c!==live).flatMap(c=>c.geometry?[c.geometry]:[])));
 const remove=button('取消固定','account-menu-item widget-unpin-menu-item',()=>{closeMenu();void desktopWidgets.unpin(id).catch(report);});remove.setAttribute('role','menuitem');
 menu=element('div','widget-menu device-context-menu',choices,remove);menu.setAttribute('role','menu');menu.setAttribute('aria-label','设备选项');
 menu.addEventListener('pointerdown',e=>e.stopPropagation());menu.addEventListener('click',e=>e.stopPropagation());cardMenuKeys(menu,closeMenu);root.append(menu);placeMenu(event.clientX,event.clientY);menu.querySelector<HTMLButtonElement>('button:not(:disabled):not([hidden])')?.focus({preventScroll:true});
 const active=menu;
 if(cardSize(frame.size)!=='large')void desktopWidgets.largeAvailable(id).then(available=>{
  if(menu!==active||cards.get(id)!==live||live.geometry?.size!==frame.size)return;
  showLargeCardChoice(active,available);placeMenu(event.clientX,event.clientY);
 }).catch(()=>{});
});
root.addEventListener('keydown',event=>{if(event.key==='ContextMenu'||event.shiftKey&&event.key==='F10'){const placement=(event.target as Element).closest<HTMLElement>('.widget-placement');if(!placement)return;event.preventDefault();const box=placement.getBoundingClientRect();placement.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:box.x+box.width/2,clientY:box.y+box.height/2}));}});
// 原生拖动：按下后卡片跟随指针移动，松手时浏览器仍可能派发一次 click；拖动期间和刚结束时吞掉这次误触。
document.addEventListener('click',event=>{
 const placement=(event.target as Element|null)?.closest?.<HTMLElement>('.widget-placement');
 const live=placement?cards.get(placement.dataset.widgetId??''):undefined;
 if(!live?.suppressClick)return;
 event.preventDefault();event.stopImmediatePropagation();
},true);
// 低层鼠标钩子有时会漏掉（例如点在页面控件或视频区域上）：页面自己按下时再托底提一次。
document.addEventListener('pointerdown',()=>{void invoke('desktop_widget_raise').catch(()=>{});},true);
document.addEventListener('pointerdown',e=>{
 if(!menu||menu.contains(e.target as Node))return;
 // 数据看板/监控卡片的标题按钮自己负责开合菜单，按下时不能先把菜单关掉，否则点击会变成「关了又开」。
 const trigger=(e.target as Element).closest<HTMLElement>('.data-widget-kind,.widget-monitor-title'),placement=trigger?.closest<HTMLElement>('.widget-placement');
 if(trigger&&placement?.dataset.widgetId&&placement.dataset.widgetId===menu.dataset.widgetId)return;
 closeMenu();
},{capture:true});
const motion=matchMedia('(prefers-reduced-motion: reduce)'),motionChanged=()=>{if(motion.matches)for(const card of cards.values())card.reduceMotion();syncViewport();};motion.addEventListener('change',motionChanged);
const unlisten=await listen<HostFrame>('desktop-widget-host-state',event=>accept(event.payload));
const unmenu=await listen('desktop-widget-menu-dismiss',closeMenu);
const unsubmit=await listen<UiSubmission>('ui-control-submitted',event=>{for(const card of cards.values())card.submission(event.payload);});
const unreadback=await listen<UiReadbackFailure>('ui-control-readback-failed',event=>{for(const card of cards.values())card.readbackFailure(event.payload);});
const ungesture=await listen<{widgetId:string;phase:string;kind?:'move'|'resize';sequence?:number}>('desktop-widget-gesture',event=>cards.get(event.payload.widgetId)?.gesture(event.payload.phase,event.payload.kind,event.payload.sequence));

const unresources=await listenResourceState(hostLabel,acceptResources);
void invoke<ResourceState>('desktop_resource_snapshot').then(acceptResources).catch(()=>{});
for(let attempt=0;attempt<40&&!disposed;attempt++){try{accept(await desktopWidgets.snapshot());syncViewport();break;}catch{await new Promise(resolve=>setTimeout(resolve,200));}}
// 后端只在收到视口后才显示宿主窗口；快照失败时也必须上报，否则卡片永远不会出现。
syncViewport();setTimeout(()=>{if(!disposed)syncViewport();},1200);
window.addEventListener('pagehide',()=>{disposed=true;motion.removeEventListener('change',motionChanged);cancelAnimationFrame(frame);clearTimeout(viewportTimer);window.removeEventListener('resize',syncViewport);unlisten();unmenu();unsubmit();unreadback();ungesture();unresources();for(const card of cards.values())card.dispose();cards.clear();},{once:true});
