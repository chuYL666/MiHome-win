import {hasMediaFrame,mediaView} from '../media-surface';
import {dismissOutsideMenu} from './dialog-dismiss';
import {cameraIcon,monitorTool,renderMonitorQuality} from './camera-control-view';
import {CameraPlayer,type CameraFrameNotice} from '../camera-page';
import {api} from '../api';
import {cameraQualityOptions} from '../camera-quality';
import {deviceSurfaces} from './device-surfaces';
import type {DeviceContext} from '../types';
import type {CameraEvent,CameraOperation} from '../camera-types';
import type {MonitorRow,MonitorOperation} from '../monitor';
import type {CameraFeatures,CameraReply,SavedCameraMedia} from '../camera-types';
import {normalizeError} from '../logic';
import {DECODER_WAITING} from '../playback-error';
import {cameraOutlineIcon,type CameraOutlineIcon} from './camera-outline-icons';
import {cameraSoundIcon} from './camera-sound-icons';
import {showCameraMediaSaved,clearCameraMediaToast} from './camera-media-toast';
import {cameraTalkingStatus} from './camera-talking-status';
import type {AppError,Device} from '../types';
import {button,element} from './dom';
export interface MonitorTileActions {
 label?:string;
 fullscreenInWall:()=>boolean;
 initialQuality?:string;
 rememberQuality?:(quality:string)=>void;
 lensLayoutChange?:()=>void;
 stalled?:(attempt:number)=>void;
 recovered?:()=>void;
 command:(revision:number,operation:MonitorOperation)=>Promise<CameraReply>;
 screenshot:(revision:number,png:string)=>Promise<SavedCameraMedia|null>;
 open:()=>void;
 context?:DeviceContext;
 detailCommand?:(revision:number,operation:CameraOperation)=>Promise<CameraReply>;
 microphone?:(revision:number,packet:string)=>Promise<void>;
 beforeTalk?:()=>Promise<void>;
}
/** 九宫格瓦片命令走 monitor_command；只读监听/对讲在详情弹窗借用时走 detailCommand。 */
export function isMonitorTileCommand(kind:string,borrowed:boolean):boolean{
 return kind==='quality'||kind==='record'||kind==='zoom'||kind==='ptz'||!borrowed&&(kind==='listen'||kind==='talk');
}
/** 局域网标签只在画面确实走内网直连时出现：离线、云端回放都撤掉，别让人误判链路。 */
export function showsLocalTag(route:string|null|undefined,state:string,mode:string):boolean{
 return route==='local'&&mode!=='cloud'&&!['offline','closed','error'].includes(state);
}
export class Tile {
 private readonly openedAt=performance.now();
 readonly root=element('section','monitor-tile');readonly page:CameraPlayer;private viewKey='';private events:CameraEvent[]=[];private features?:CameraFeatures;private poster?:HTMLImageElement;
 private label=element('span','monitor-name');private laneLabel=element('span','monitor-name monitor-lane-name');private lanMark=element('span','monitor-lan-mark','局域网');private state=element('div','monitor-state');private spinner=element('i','monitor-spinner');private text=element('span');private retry:HTMLButtonElement;
 private footer=element('div','monitor-tile-footer');
 private revision=-1;private failed=false;private disposed=false;
 private tools=element('div','monitor-tile-tools camera-toolbar-motion');private qualityMenu=element('div','monitor-quality-menu');private recordingMark=element('span','monitor-recording-mark','正在录制');
 private closeQualityListeners?:()=>void;
 private talkingMark=cameraTalkingStatus('monitor-talking-mark');
 private recoveryQuality?:string;private qualityRecoveries=0;private pendingQuality?:string;private qualityWriting=false;private quality='sd';private qualities:CameraFeatures['qualities']=[];private recording=false;private busy=false;private actionEpoch=0;
 private splitAllowed=false;private dualSeen=false;
 private session=-1;private stallTimer?:ReturnType<typeof setTimeout>;private stallRetries=0;private lastFrameAt=performance.now();private lastError?:AppError|null;
 private static readonly stallDelays=[20000,20000,25000,30000];
 get blocksSuspension():boolean{return this.resourcePaused?this.protectedWork:this.recording||this.busy||this.qualityWriting||this.page.blocksSuspension;}
 private resourcePaused=false;
 get resourceIsPaused():boolean{return this.resourcePaused;}
 get protectedWork():boolean{return this.recording||this.busy||this.qualityWriting||this.page.controls.mode!=='live'||this.page.protectedWork;}
 setResourcePaused(paused:boolean,presentationHidden=false):boolean{
  this.page.setMonitorHidden(paused||presentationHidden);
  if(paused&&this.protectedWork)return false;
  if(this.resourcePaused===paused)return this.resourcePaused;
  this.resourcePaused=paused;
  if(paused){this.events=[];delete this.root.dataset.playing;this.hideQuality();}
  else{this.lastFrameAt=performance.now();this.stallRetries=0;delete this.root.dataset.stallCount;this.armStall();}
  this.page.setMonitorPreviewPaused(paused);
  return paused;
 }
 private fullscreenButton=this.tool('画面全屏','fullscreen',()=>{void this.fullscreen();});
 private shotButton=this.tool('截图','snapshot',()=>{void this.snapshot();});
 private recordButton=this.tool('开始录像','record',()=>{void this.record();});
 private soundButton=this.tool('打开声音','muted',()=>{void this.page.toggleSound();});
 private talkButton=this.tool('开始通话','microphone',()=>{void this.page.toggleTalk();});
 private talkGlyph=element('span','camera-talk-glyph');
 private qualityButton=button('流畅','monitor-tile-button monitor-quality-button',()=>{if(!this.qualityMenu.hidden){this.hideQuality();return;}this.hideZoom();this.hidePtz();this.qualityMenu.hidden=false;this.renderQuality();this.closeQualityListeners=dismissOutsideMenu(this.tools,this.qualityMenu,()=>this.hideQuality());this.qualityMenu.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus();});
 // 九宫格瓦片上的变焦：点倍率按钮弹出 1×–9× 滑杆，松手后经监控命令写 MIoT 属性 6.23。
 private zoomButton=button('1.0×','monitor-tile-button monitor-zoom-button',()=>{if(!this.zoomMenu.hidden){this.hideZoom();return;}this.hideQuality();this.hidePtz();this.zoomMenu.hidden=false;this.zoomButton.setAttribute('aria-expanded','true');this.zoomRange.focus({preventScroll:true});});
 private zoomMenu=element('div','monitor-zoom-menu');
 private zoomRange=element('input','monitor-zoom-range');
 private zoomLabel=element('span','monitor-zoom-value','1.0×');
 private zoomLevel=1;private zoomPending?:ReturnType<typeof setTimeout>;private zoomEpoch=0;
 private ptzButton=button('','monitor-tile-button monitor-ptz-button',()=>{if(!this.ptzMenu.hidden){this.hidePtz();return;}this.hideQuality();this.hideZoom();this.ptzMenu.hidden=false;this.ptzButton.setAttribute('aria-expanded','true');this.ptzMenu.querySelector<HTMLButtonElement>('.monitor-ptz-direction')?.focus({preventScroll:true});});
 private ptzMenu=element('div','monitor-ptz-menu');
 private ptzSending=new Set<HTMLButtonElement>();
 /** 上一次的花名册在线状态：离线直接拆了流，恢复在线要自己重连一次。 */
 private deviceOnline?:boolean;
 private wasUnavailable=false;
 private lastReconnectAt=0;
 constructor(public device:Device,private reconnect:()=>void,private decoderFailed:()=>void,private actions:MonitorTileActions){
  this.recoveryQuality=actions.initialQuality;
  this.page=new CameraPlayer(()=>this.actions.open(),{
   monitor:true,cameraPower:api.cameraPower,changeCameraPower:api.changeCameraPower,
   cameraAuxiliary:api.cameraAuxiliary,changeCameraAuxiliary:api.changeCameraAuxiliary,
   cameraCare:api.cameraCare,cameraCareVideo:api.cameraCareVideo,
   cameraCareThumbnail:api.cameraCareThumbnail,saveCloudVideo:api.saveCloudVideo,
   cameraFeatures:async()=>this.features??{qualities:this.qualities,listen:false,talk:false,ptz:false,playback:false},
   startCamera:async()=>String(this.revision),stopCamera:async()=>{},readCamera:async()=>this.events.splice(0),
   cameraCommand:async(_c,_id,operation)=>{
    const revision=Number(_id);
    if(revision!==this.revision||this.disposed)throw Error('摄像机会话已改变。');
    if(operation.kind==='talk'&&operation.enabled){
     const {talkEpoch}=this.page.audioControls;
     await this.actions.beforeTalk?.();
     const current=this.page.audioControls;
     if(!current.talkPending||current.talkEpoch!==talkEpoch||revision!==this.revision||this.disposed)throw Error('通话已取消。');
    }
    // 变焦和画质/录像一样属于九宫格瓦片命令，必须走 monitor_command 的 MIoT 6.23
    // 支路；走 detailCommand 只在详情弹窗打开时才有连接，九宫格里点变焦会直接
    // 报「详情连接已关闭」而画面毫无变化。
    const tileCommand=isMonitorTileCommand(operation.kind,this.isBorrowed);
    let reply:CameraReply|undefined;try{reply=tileCommand?await (operation.kind==='quality'?this.sendQuality(revision,operation.quality):this.actions.command(revision,operation as MonitorOperation)):await this.actions.detailCommand?.(revision,operation);}catch(error){if(operation.kind==='quality'&&normalizeError(error).kind==='cameraQualityUncertain'){this.qualityRecoveries=0;this.recoverQuality(operation.quality);}throw error;}
    if(revision!==this.revision||this.disposed)throw Error('摄像机会话已改变。');
    if(!reply)throw {kind:'staleContext',message:'请重新打开设备详情。',retryable:false};
    if(reply.state!=='cancelled'){if(operation.kind==='quality')this.rememberQuality(operation.quality);if(operation.kind==='record')this.recording=operation.enabled;this.page.syncControls(this.quality,this.recording,operation.kind==='record'&&operation.enabled?operation.lensId:undefined);this.updateButtons();}
    return reply;
   },cameraMicrophone:async(_c,id,packet)=>{
    const revision=Number(id);
    if(revision!==this.revision||this.disposed||!this.actions.microphone)throw Error('对讲连接已关闭。');
    await this.actions.microphone(revision,packet);
   },
   cameraScreenshot:(_c,_id,png)=>this.actions.screenshot(this.revision,png),
  },()=>this.fail());
  this.root.dataset.did=device.did;this.setLabel(actions.label??device.name);this.page.video.setAttribute('aria-label',device.name+'实时画面');
  this.retry=button('重新连接','monitor-retry',()=>{if(this.root.dataset.state==='closed')void this.wakeCamera();else reconnect();});this.state.append(this.spinner,this.text,this.retry);
  this.qualityButton.setAttribute('aria-description','切换画质');this.qualityButton.setAttribute('aria-label','切换画质');this.qualityButton.setAttribute('aria-expanded','false');this.qualityButton.setAttribute('aria-haspopup','menu');
  this.soundButton.classList.add('monitor-audio-button');this.talkButton.classList.add('monitor-audio-button');this.talkGlyph.append(...this.talkButton.childNodes);this.talkButton.append(this.talkGlyph);
  this.zoomButton.hidden=true;this.zoomButton.setAttribute('aria-label','变焦');this.zoomButton.setAttribute('aria-description','变焦');this.zoomButton.setAttribute('aria-expanded','false');this.zoomButton.setAttribute('aria-haspopup','dialog');
  this.zoomMenu.hidden=true;this.zoomMenu.setAttribute('role','dialog');this.zoomMenu.setAttribute('aria-label','变焦倍率');
  this.zoomRange.type='range';this.zoomRange.min='1';this.zoomRange.max='9';this.zoomRange.step='0.1';this.zoomRange.value='1';this.zoomRange.setAttribute('aria-label','变焦倍率');
  this.zoomRange.addEventListener('input',()=>this.previewZoom(Number(this.zoomRange.value)));
  this.zoomRange.addEventListener('change',()=>this.previewZoom(Number(this.zoomRange.value),true));
  const zoomStep=(delta:number)=>button('','monitor-zoom-step',()=>this.previewZoom(this.zoomLevel+delta,true),delta<0?'minus':'plus');
  this.zoomMenu.append(element('div','monitor-zoom-row',element('span','monitor-zoom-title','变焦'),this.zoomLabel),element('div','monitor-zoom-row',zoomStep(-0.5),this.zoomRange,zoomStep(0.5)));
  this.ptzButton.hidden=true;this.ptzButton.append(cameraIcon('ptz'));this.ptzButton.setAttribute('aria-label','云台控制');this.ptzButton.setAttribute('aria-description','云台控制');this.ptzButton.setAttribute('aria-expanded','false');this.ptzButton.setAttribute('aria-haspopup','dialog');
  this.ptzMenu.hidden=true;this.ptzMenu.setAttribute('role','dialog');this.ptzMenu.setAttribute('aria-label','云台控制');
  const chevron='M6 9l6 6 6-6';
  for(const [direction,label]of [['up','向上'],['left','向左'],['right','向右'],['down','向下']]as const){
   const b=button('','monitor-ptz-direction',()=>this.ptz(direction,b));b.dataset.direction=direction;b.setAttribute('aria-label',label);
   const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');svg.setAttribute('class','icon');
   const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',chevron);path.setAttribute('fill','none');path.setAttribute('stroke','currentColor');path.setAttribute('stroke-width','1.8');path.setAttribute('stroke-linecap','round');path.setAttribute('stroke-linejoin','round');svg.append(path);b.append(svg);this.ptzMenu.append(b);
  }
  this.tools.setAttribute('role','toolbar');this.tools.setAttribute('aria-label','摄像头工具');this.tools.append(this.fullscreenButton,this.shotButton,this.recordButton,this.soundButton,this.talkButton,this.ptzButton,this.zoomButton,this.qualityButton);
  this.qualityMenu.hidden=true;this.qualityMenu.setAttribute('role','menu');this.qualityMenu.setAttribute('aria-label','视频画质');this.recordingMark.hidden=true;
  this.root.tabIndex=0;this.root.setAttribute('aria-label',device.name+'，双击打开设备详情');
  this.lanMark.hidden=true;this.lanMark.title='电脑与这台摄像机在同一局域网，画面走内网直连';
  this.footer.append(element('div','monitor-tile-tags',this.label,this.lanMark),this.tools);this.root.append(deviceSurfaces(this.page.stage),this.footer,this.laneLabel,this.state,this.recordingMark,this.talkingMark,this.qualityMenu,this.zoomMenu,this.ptzMenu);
  this.root.addEventListener('dblclick',event=>{if(this.isFullscreen||(event.target as Element).closest('button,.monitor-quality-menu,.monitor-zoom-menu,.monitor-ptz-menu'))return;event.preventDefault();this.actions.open();});
  this.root.addEventListener('keydown',event=>{if(event.key==='Enter'&&event.target===this.root&&!this.isFullscreen){event.preventDefault();this.actions.open();}else if(event.key==='Escape'&&!this.ptzMenu.hidden){event.preventDefault();event.stopPropagation();this.hidePtz();this.ptzButton.focus();}else if(event.key==='Escape'&&!this.zoomMenu.hidden){event.preventDefault();event.stopPropagation();this.hideZoom();this.zoomButton.focus();}else if(event.key==='Escape'&&!this.qualityMenu.hidden){event.preventDefault();event.stopPropagation();this.hideQuality();this.qualityButton.focus();}});
  this.root.addEventListener('pointerleave',()=>{if(!this.ptzMenu.contains(document.activeElement))this.hidePtz();if(!this.qualityMenu.contains(document.activeElement))this.hideQuality();if(!this.zoomMenu.contains(document.activeElement))this.hideZoom();});
  this.root.addEventListener('pointerdown',event=>{if(!(event.target as Element).closest('.monitor-tile-tools,.monitor-quality-menu,.monitor-zoom-menu,.monitor-ptz-menu')){this.hideQuality();this.hideZoom();this.hidePtz();}});
  this.root.addEventListener('focusout',event=>{if(!this.root.contains(event.relatedTarget as Node|null)){this.hideQuality();this.hideZoom();this.hidePtz();}});
  document.addEventListener('fullscreenchange',this.fullscreenChanged);
  this.page.stage.addEventListener('camera-recording-state',event=>{const detail=(event as CustomEvent<{recording:boolean;text:string}>).detail;this.recording=detail.recording;this.recordingMark.textContent=detail.text;this.updateButtons();});
  this.page.stage.addEventListener('camera-recording-saved',event=>this.mediaSaved((event as CustomEvent<SavedCameraMedia>).detail));
  this.page.stage.addEventListener('camera-audio-state',()=>this.updateAudioButtons());
  this.page.stage.addEventListener('camera-frame',event=>this.onFrame((event as CustomEvent<CameraFrameNotice>).detail));
  this.status(device.online?'connecting':'offline');
  this.updateButtons();
  this.armStall();
 }
 private tool(label:string,glyph:CameraOutlineIcon,run:()=>void):HTMLButtonElement{return monitorTool(label,glyph,run);}
 /** 双摄瓦片占两格时右半幅单独再挂一次名字，不然右画面没有标签。 */
 private setLabel(text:string):void{
  this.label.textContent=text;
  this.laneLabel.textContent=text;
  this.laneLabel.setAttribute('aria-hidden','true');
 }
 /** 花名册刷新：摄像头重新上线时主动重连，否则格子会一直停在「摄像机离线」。 */
 setDevice(device:Device):void{
  const recovered=(this.deviceOnline??this.device.online)===false&&device.online;
  this.deviceOnline=device.online;
  this.device=device;
  if(recovered)this.reconnectSoon();
 }
 /** 同一波刷新可能同时命中两条恢复路径，三秒内只重连一次。 */
 private reconnectSoon():void{
  if(this.disposed||this.failed)return;
  const now=performance.now();
  if(now-this.lastReconnectAt<3000)return;
  this.lastReconnectAt=now;
  this.reconnect();
 }
 /** A tile whose stream stopped delivering frames reconnects itself instead of spinning until the wall is reopened. */
 private armStall(delay=20000):void{
  if(this.disposed)return;
  if(this.stallTimer!==undefined)clearTimeout(this.stallTimer);
  this.stallTimer=setTimeout(()=>{this.stallTimer=undefined;this.checkStall();},delay);
 }
 private checkStall():void{
  if(this.disposed)return;
  const state=this.root.dataset.state??'';
  if(this.resourcePaused||!['connecting','waiting-frame','live','error'].includes(state)){this.armStall();return;}
  const gap=performance.now()-this.lastFrameAt;
  this.root.dataset.stallAge=String(Math.round(gap));
  if(this.lastFrameAt>0&&gap<20000){this.stallRetries=0;this.armStall();return;}
  this.stallRetries=Math.min(this.stallRetries+1,3);
  this.root.dataset.stallCount=String(this.stallRetries);
  // Stop the wedged pipeline right away, then let the wall replace this tile with a
  // brand new player. Disposing the player here used to leave the tile without any
  // path back to a mounted player, so it stayed black until the wall was reopened.
  this.disposePlayer();
  if(this.actions.stalled)this.actions.stalled(this.stallRetries);
  // Without a wall handler the tile is on its own: dispose the player and clear the
  // view key so the next row remounts it from scratch.
  else{this.page.dispose();this.viewKey='';}
  this.armStall(Tile.stallDelays[this.stallRetries]);
 }
 private get isFullscreen():boolean{return document.fullscreenElement===this.root||this.root.hasAttribute('data-wall-fullscreen');}
 private fullscreenChanged=()=>{const full=this.isFullscreen;this.fullscreenButton.setAttribute('aria-label',full?'退出画面全屏':'画面全屏');this.fullscreenButton.setAttribute('aria-description',full?'退出画面全屏':'画面全屏');this.fullscreenButton.setAttribute('aria-pressed',String(full));};
 setWallFullscreen(value:boolean):void{this.root.toggleAttribute('data-wall-fullscreen',value);this.fullscreenChanged();}
 private async fullscreen():Promise<void>{try{if(document.fullscreenElement===this.root)await document.exitFullscreen();else if(!this.actions.fullscreenInWall())await this.root.requestFullscreen();}catch(error){if(!this.disposed)this.showNotice(normalizeError(error).message);}}
 private hideQuality():void{this.closeQualityListeners?.();this.closeQualityListeners=undefined;this.qualityMenu.hidden=true;this.qualityButton.setAttribute('aria-expanded','false');}
 private hideZoom():void{this.zoomMenu.hidden=true;this.zoomButton.setAttribute('aria-expanded','false');}
 private hidePtz():void{this.ptzMenu.hidden=true;this.ptzButton.setAttribute('aria-expanded','false');}
 private ptz(direction:'up'|'down'|'left'|'right',control:HTMLButtonElement):void{
  if(this.features?.ptz!==true||this.disposed||this.ptzSending.has(control))return;
  const revision=this.revision;this.ptzSending.add(control);control.classList.add('is-sending');
  void this.actions.command(revision,{kind:'ptz',direction}).catch(error=>{if(!this.disposed)this.showNotice(normalizeError(error).message);}).finally(()=>{this.ptzSending.delete(control);control.classList.remove('is-sending');});
 }
 private resetZoom():void{clearTimeout(this.zoomPending);this.zoomPending=undefined;++this.zoomEpoch;this.zoomLevel=1;this.zoomRange.value='1';this.zoomLabel.textContent='1.0×';this.zoomButton.textContent='1.0×';this.hideZoom();}
 private previewZoom(value:number,immediate=false):void{
  if(this.features?.zoom!==true)return;
  const next=Math.round(Math.min(9,Math.max(1,value))*10)/10;
  this.zoomLevel=next;this.zoomRange.value=String(next);this.zoomLabel.textContent=`${next.toFixed(1)}×`;this.zoomButton.textContent=`${next.toFixed(1)}×`;
  clearTimeout(this.zoomPending);this.zoomPending=undefined;
  const epoch=this.zoomEpoch,revision=this.revision;
  const send=()=>{this.zoomPending=undefined;if(epoch!==this.zoomEpoch||revision!==this.revision||this.disposed||this.features?.zoom!==true)return;void this.actions.command(revision,{kind:'zoom',value:next}).catch(error=>{if(!this.disposed)this.showNotice(normalizeError(error).message);});};
  if(immediate)send();else this.zoomPending=setTimeout(send,220);
 }
 dismissOverlay():boolean{if(!this.ptzMenu.hidden){this.hidePtz();this.ptzButton.focus();return true;}if(!this.zoomMenu.hidden){this.hideZoom();this.zoomButton.focus();return true;}if(this.qualityMenu.hidden)return false;this.hideQuality();this.qualityButton.focus();return true;}
 private updateButtons():void{
  this.updateAudioButtons();
  if(!this.qualityWriting){const label=this.page.qualityButtonLabel(this.quality),span=this.qualityButton.querySelector('span');if(span){if(span.textContent!==label)span.textContent=label;}else this.qualityButton.replaceChildren(element('span','',label));const title=`切换画质：${label}`;if((this.qualityButton.getAttribute('aria-description')??'')!==title)this.qualityButton.setAttribute('aria-description',title);if(this.qualityButton.getAttribute('aria-label')!==title)this.qualityButton.setAttribute('aria-label',title);}
  if(!this.qualityMenu.hidden){
   const options=cameraQualityOptions(this.page.qualityProfiles,this.page.qualitySizes()),choices=[...this.qualityMenu.querySelectorAll<HTMLButtonElement>('[data-quality]')];
   if(options.length!==choices.length||options.some((q,i)=>q.id!==choices[i]?.dataset.quality)){this.renderQuality();}
   else for(const [i,choice]of choices.entries()){const q=options[i],span=choice.querySelector('span');if(span&&span.textContent!==q.label)span.textContent=q.label;choice.setAttribute('aria-checked',String(q.id===this.quality||q.aliases.includes(this.quality)));}
  }
  if(this.retry)this.retry.disabled=this.busy||this.root.dataset.state==='closed'&&!!this.device.sharedReadOnly;
  const ready=this.root.dataset.playing==='true'&&!this.failed;
  this.shotButton.disabled=this.busy||!ready||!this.page.hasDecodedVideo;this.recordButton.disabled=this.busy||this.qualityWriting||!this.recording&&(!ready||!hasMediaFrame(this.page.primaryVideo));this.qualityButton.disabled=this.busy||this.recording||!ready||!this.qualities.length;
  const ptzSupported=this.features?.ptz===true;
  this.ptzButton.hidden=!ptzSupported;if(!ptzSupported&&!this.ptzMenu.hidden)this.hidePtz();
  const ptzDisabled=this.busy||!ready||!ptzSupported;this.ptzButton.disabled=ptzDisabled;
  for(const b of this.ptzMenu.querySelectorAll<HTMLButtonElement>('.monitor-ptz-direction'))b.disabled=ptzDisabled;
  const zoomSupported=this.features?.zoom===true;
  this.zoomButton.hidden=!zoomSupported;if(!zoomSupported&&!this.zoomMenu.hidden)this.hideZoom();
  const zoomDisabled=this.busy||!ready||!zoomSupported;this.zoomButton.disabled=zoomDisabled;this.zoomRange.disabled=zoomDisabled;
  for(const b of this.zoomMenu.querySelectorAll<HTMLButtonElement>('.monitor-zoom-step'))b.disabled=zoomDisabled;
  this.zoomButton.setAttribute('aria-label',`变焦（当前 ${this.zoomLevel.toFixed(1)}×）`);this.zoomButton.setAttribute('aria-description',`变焦（当前 ${this.zoomLevel.toFixed(1)}×）`);
  if(this.root.dataset.zoom!==String(this.zoomLevel))this.root.dataset.zoom=String(this.zoomLevel);
  if(this.recordButton.dataset.recording!==String(this.recording))this.recordButton.replaceChildren(cameraOutlineIcon(this.recording?'stop':'record'));
  this.recordButton.setAttribute('aria-label',this.recording?'结束录像':'开始录像');this.recordButton.setAttribute('aria-description',this.recording?'结束录像':'开始录像');this.recordButton.setAttribute('aria-pressed',String(this.recording));this.recordButton.dataset.recording=String(this.recording);this.recordingMark.hidden=!this.recording;
 }
 private updateAudioButtons():void{
  if(!this.page)return;const state=this.page.audioControls;
  this.talkingMark.hidden=!state.talking||state.talkPending;
  const sound=state.listening?'on':'off';if(this.soundButton.dataset.sound!==sound){this.soundButton.dataset.sound=sound;this.soundButton.replaceChildren(cameraSoundIcon(state.listening));}
  this.soundButton.disabled=state.soundDisabled;this.soundButton.setAttribute('aria-busy',String(state.soundPending));this.soundButton.setAttribute('aria-pressed',String(state.listening));this.soundButton.setAttribute('aria-description',state.listening?'关闭声音':'打开声音');this.soundButton.setAttribute('aria-label',(this.soundButton.getAttribute('aria-description')??''));
  const talk=state.talking?'on':'off';if(this.talkButton.dataset.talk!==talk){this.talkButton.dataset.talk=talk;this.talkGlyph.replaceChildren(cameraOutlineIcon('microphone'));}
  this.talkButton.disabled=state.talkDisabled;this.talkButton.setAttribute('aria-busy',String(state.talkPending));this.talkButton.setAttribute('aria-pressed',String(state.talking));this.talkButton.setAttribute('aria-description',state.talkLabel);this.talkButton.setAttribute('aria-label',state.talkLabel);this.talkButton.classList.toggle('is-speaking',state.speaking);
 }
 private showNotice(message:string):void{this.root.setAttribute('aria-description',message);}
 private mediaSaved(file:SavedCameraMedia):void{this.showNotice(file.kind==='screenshot'?'截图已保存':'录像已保存');showCameraMediaSaved(this.root,file);}
 private async perform(run:()=>Promise<void>):Promise<void>{if(this.busy||this.disposed)return;const epoch=++this.actionEpoch;this.busy=true;this.updateButtons();try{await run();}catch(error){if(epoch===this.actionEpoch&&!this.disposed)this.showNotice(normalizeError(error).message);}finally{if(epoch===this.actionEpoch&&!this.disposed){this.busy=false;this.updateButtons();}}}
 private async wakeCamera():Promise<void>{const context=this.actions.context;if(!context)return;await this.perform(async()=>{const state=await api.cameraPower(context);if(!state.writable||state.awake===null)throw Error(state.reason??'当前不能唤醒此摄像机。');await api.changeCameraPower(context,true,state.awake);});}
 private async snapshot():Promise<void>{if(!this.page.hasDecodedVideo)return;const epoch=this.actionEpoch+1,revision=this.revision;await this.perform(async()=>{const file=await this.actions.screenshot(revision,this.page.screenshotPixels());if(epoch===this.actionEpoch&&!this.disposed&&file)this.mediaSaved(file);});}
 private async record():Promise<void>{
  const video=this.page.primaryVideo,enabled=!this.recording;
  if(enabled&&!hasMediaFrame(video)||this.busy||this.disposed||this.qualityWriting)return;
  const operation:MonitorOperation=enabled?{kind:'record',enabled:true,width:mediaView(video).videoWidth,height:mediaView(video).videoHeight,lensId:this.page.primaryLensId,...this.page.recordingPoint}:{kind:'record',enabled:false,...this.page.recordingPoint};
  const revision=this.revision,epoch=this.actionEpoch+1,release=this.page.holdRecordingChange();
  try{await this.perform(async()=>{const reply=await this.actions.command(revision,operation);if(epoch!==this.actionEpoch||this.disposed)return;if(reply.state!=='cancelled'){this.recording=enabled;this.page.syncControls(this.quality,this.recording,operation.enabled?operation.lensId:undefined);if(reply.file)this.mediaSaved(reply.file);}});}
  finally{release();}
 }
 private renderQuality():void{
  this.qualityButton.setAttribute('aria-expanded',String(!this.qualityMenu.hidden));
  renderMonitorQuality(this.qualityMenu,this.page.qualityProfiles,this.quality,id=>{void this.changeQuality(id);},this.page.qualitySizes());
 }
 private sendQuality(revision:number,quality:string):Promise<CameraReply>{
  return this.actions.command(revision,{kind:'quality',quality});
 }
 private rememberQuality(quality:string):void{this.quality=quality;this.actions.rememberQuality?.(quality);}
 private async changeQuality(quality:string,recovering=false):Promise<void>{
  if(!recovering)this.qualityRecoveries=0;
  this.hideQuality();if(this.recording||!this.qualities.some(q=>q.id===quality))return;
  this.pendingQuality=quality;this.qualityButton.replaceChildren(element('span','',this.page.qualityButtonLabel(quality)));
  if(this.qualityWriting)return;this.qualityWriting=true;const epoch=this.actionEpoch,revision=this.revision;this.qualityButton.setAttribute('aria-busy','true');this.updateButtons();
  try{while(this.pendingQuality!==undefined&&epoch===this.actionEpoch&&!this.disposed){const next=this.pendingQuality;this.pendingQuality=undefined;if(next===this.quality)continue;this.page.beginQualityChange(next);try{const reply=await this.sendQuality(revision,next);if(epoch!==this.actionEpoch)return;if(reply.state==='cancelled'){this.page.cancelQualityChange();continue;}this.rememberQuality(next);this.page.syncControls(this.quality,this.recording);}catch(error){if(epoch===this.actionEpoch){this.page.cancelQualityChange();if(normalizeError(error).kind==='cameraQualityUncertain'&&this.recoverQuality(this.pendingQuality??next)){this.pendingQuality=undefined;break;}this.showNotice(normalizeError(error).message);}}}}
  finally{if(epoch===this.actionEpoch){this.qualityWriting=false;this.qualityButton.setAttribute('aria-busy','false');this.qualityButton.replaceChildren(element('span','',this.page.qualityButtonLabel(this.quality)));this.updateButtons();}}
 }

 private recoverQuality(quality:string):boolean{if(this.qualityRecoveries>=1)return false;this.qualityRecoveries++;this.recoveryQuality=quality;this.reconnect();return true;}
 get routeRevision():number{return this.revision;}
 get isBorrowed():boolean{return !!this.poster;}
 /** The live stream currently carries both lenses, so the wall may give each picture its own cell. */
 get dualLenses():boolean{return this.page.dualLenses;}
 /** Side-by-side lens layout used when the wall lets this camera occupy two cells. */
 setSplitLenses(allowed:boolean):void{
  this.splitAllowed=allowed;
  if(this.page.splitLenses!==allowed)this.page.setSplitLenses(allowed);
  this.root.toggleAttribute('data-split-lenses',allowed&&this.page.dualLenses);
 }
 placeCell(row:number,column:number,span:number):void{
  const vertical=String(row+1),horizontal=span>1?`${column+1} / span ${span}`:String(column+1);
  if(this.root.style.gridRow!==vertical)this.root.style.gridRow=vertical;
  if(this.root.style.gridColumn!==horizontal)this.root.style.gridColumn=horizontal;
 }
 private syncDualLenses():void{
  const dual=this.page.dualLenses;
  if(dual===this.dualSeen)return;
  this.dualSeen=dual;this.root.toggleAttribute('data-dual-lenses',dual);
  this.root.toggleAttribute('data-split-lenses',dual&&this.splitAllowed);
  this.actions.lensLayoutChange?.();
 }
 takeView():HTMLElement {
  if(!this.poster){const image=document.createElement('img');image.className='monitor-last-frame';image.alt='';if(this.page.hasDecodedVideo)try{image.src='data:image/png;base64,'+this.page.screenshotPixels();}catch{/* Retain black placeholder when no frame is available. */}this.poster=image;this.root.prepend(image);}
  this.page.setMonitorPresentation(false);this.page.syncControls(this.quality,this.recording);return this.page.stage;
 }
 returnView():void{this.page.activatePower(false);this.page.setMonitorPresentation(true);if(this.disposed)return;this.root.prepend(this.page.stage);this.poster?.remove();this.poster=undefined;this.quality=this.page.controls.quality;this.recording=this.page.controls.recording;this.updateButtons();}
 update(row:MonitorRow,generation?:number):void {
  if(this.resourcePaused)return;
  if(generation!==undefined&&this.session!==generation){
   // The wall rebuilt its media group, so revisions restart from the new session.
   this.session=generation;this.revision=-1;this.failed=false;this.lastFrameAt=performance.now();this.stallRetries=0;this.disposePlayer();
  }
  if(this.disposed||row.revision<this.revision)return;
  if(row.revision>this.revision){++this.actionEpoch;this.busy=false;this.qualityWriting=false;this.pendingQuality=undefined;this.recording=false;this.hideQuality();this.resetZoom();this.hidePtz();this.disposePlayer();this.page.dispose();this.revision=row.revision;this.failed=false;this.lastFrameAt=performance.now();this.stallRetries=0;this.armStall();delete this.root.dataset.decoderFailed;this.root.dataset.decodedFrames='0';}
  if(row.qualities)this.qualities=row.qualities;if(row.features){this.features=row.features;this.page.applyFeatures(row.features);}
   this.setLabel(this.actions.label??this.device.name);this.root.dataset.revision=String(row.revision);this.root.dataset.state=row.state;this.lastError=row.error;
  if(row.timings)this.root.dataset.startupTimings=JSON.stringify(row.timings);
  const unavailable=['offline','closed','error'].includes(row.state),context=this.actions.context??{homeId:'monitor',generation:1,did:this.device.did};
  this.lanMark.hidden=!showsLocalTag(row.timings?.route,row.state,this.page.controls.mode);
  const recoveredRow=this.wasUnavailable&&!unavailable;this.wasUnavailable=unavailable;
  const viewKey=JSON.stringify([this.revision,this.device.name,this.device.online,unavailable]);if(this.viewKey!==viewKey){this.viewKey=viewKey;this.page.update(context,this.device,{loading:unavailable});}this.page.syncControls(this.quality,this.recording);
  if(unavailable){this.disposePlayer();this.page.unavailable(row.state);this.status(row.state);return;}
  // 离线时播放器已经拆掉，恢复在线后必须重新起一次流，不然一直停在「摄像机离线」。
  if(recoveredRow)this.reconnectSoon();
  if(this.failed)return;
  const cloud=this.page.controls.mode==='cloud';
  if(cloud)this.events.length=0;
  for(const event of row.events){
   if(event.file)this.mediaSaved(event.file);
   if(event.file||event.state==='recording-stopped')this.recording=false;
   if(event.state==='recording')this.recording=true;
   if(event.state==='operation-error'&&event.error)this.showNotice(event.error.message);
   if(!cloud)this.events.push(event);
  }
  if(this.root.dataset.playing!=='true')this.status(row.state==='preview-paused'?'preview-paused':'connecting');this.updateButtons();this.syncDualLenses();
 }
 private onFrame({lensId,count}:CameraFrameNotice):void{
  if(this.disposed||this.failed||this.resourcePaused)return;
  if(this.stallRetries>0){this.stallRetries=0;delete this.root.dataset.stallCount;this.actions.recovered?.();}
  this.lastFrameAt=performance.now();
  const data=this.root.dataset,ready=data.playing==='true';
  data.firstFrameMs??=(performance.now()-this.openedAt).toFixed(1);
  const view=mediaView(this.page.primaryVideo),width=String(view.videoWidth),height=String(view.videoHeight);
  const changed=data.videoWidth!==width||data.videoHeight!==height;
  if(changed){data.videoWidth=width;data.videoHeight=height;}
  if(lensId===this.page.primaryLensId)data.decodedFrames=String(count);
  if(!ready){data.playing='true';this.state.hidden=true;}
  if(!ready||changed)this.updateButtons();
  this.syncDualLenses();
  if(this.recoveryQuality&&!this.qualityWriting){const quality=this.recoveryQuality;this.recoveryQuality=undefined;void this.changeQuality(quality,true);}
 }
 private status(state:string):void {
  this.state.hidden=false;this.spinner.hidden=state!=='connecting';
  // 老 TUTK 等未接入的实时协议：重试无用，提示用户打开详情看云端录像。
  const unsupported=this.lastError?.kind==='videoProtocolUnsupported'||this.lastError?.kind==='videoNeedsLocalNetwork';
  this.retry.hidden=unsupported||!['error','closed'].includes(state);
  this.text.textContent=state==='offline'?'摄像机离线':state==='closed'?'摄像机休眠中':state==='preview-paused'?'窗口在后台，画面已暂停':state==='error'?(unsupported?this.lastError?.kind==='videoNeedsLocalNetwork'?'需同一 Wi-Fi · 看云端录像':'旧款设备 · 打开看云端录像':this.lastError?.kind==='videoStalled'?'画面已停止更新，正在重连':'无法连接'):this.page.waitingForDecoder?DECODER_WAITING:'';
  this.retry.textContent=state==='closed'?'唤醒摄像机':'重新连接';
  this.root.dataset.state=state;
  if(['offline','closed','error'].includes(state)){++this.actionEpoch;this.busy=false;this.qualityWriting=false;this.pendingQuality=undefined;this.recording=false;this.hideQuality();this.hideZoom();this.hidePtz();}this.updateButtons();
 }
 private fail():void {if(this.disposed||this.failed)return;this.failed=true;this.disposePlayer();this.status('error');this.root.dataset.decoderFailed='true';this.decoderFailed();}
 private disposePlayer():void{this.viewKey='';this.events=[];this.page.stop();delete this.root.dataset.playing;}

 dispose():void{this.disposed=true;++this.actionEpoch;if(this.stallTimer!==undefined)clearTimeout(this.stallTimer);this.stallTimer=undefined;clearTimeout(this.zoomPending);this.zoomPending=undefined;this.hideQuality();this.hideZoom();this.hidePtz();this.ptzSending.clear();clearCameraMediaToast(this.root);document.removeEventListener('fullscreenchange',this.fullscreenChanged);if(document.fullscreenElement===this.root)void document.exitFullscreen().catch(()=>{});this.disposePlayer();this.page.dispose();this.poster?.remove();this.root.remove();}
}
