import {cameraDate} from './camera-time';
import type {CareEvent,CareReport} from './camera-care';
import type {DeviceContext} from './types';

/**
 * 看家助手气泡通知：每台摄像头一个开关。开关打开的摄像头一旦出现新的报警事件，
 * 就在电脑右下角弹一个系统气泡；点气泡直接跳到这台摄像头并播放那段报警录像。
 * 这里只放纯逻辑，通知和跳转由调用方接进来，方便离线自检用假传输跑。
 */

/** 每台摄像头的开关：`false` 表示用户把气泡关了。 */
export type CameraAlertSwitches=Record<string,boolean>;

/**
 * 气泡停留时长，秒。Windows 系统气泡原生只有「短」「长」两档（约 7 秒 / 25 秒），
 * 没有 10 秒这种精确值，所以给用户一个 7 / 25 的开关按使用场景自己选。
 * 这是全局偏好（不按账号/家庭隔离）：只是个显示时长，换账号不必重设。
 */
export type CameraAlertDuration=7|25;
const cameraAlertDurationKey='mijia.camera-alert-duration.v1';
/** 默认 7 秒：和原来的短气泡一致，不打扰用户。 */
export function readCameraAlertDuration():CameraAlertDuration{
 try{return localStorage.getItem(cameraAlertDurationKey)==='25'?25:7;}catch{return 7;}
}
export function writeCameraAlertDuration(value:CameraAlertDuration):void{
 try{localStorage.setItem(cameraAlertDurationKey,String(value));}catch{/* 存不下也不影响这次的时长。 */}
}

/** 已经报过的报警事件，避免重启后把旧事件再弹一遍。 */
export type CameraAlertSeen=Record<string,string[]>;

export function cameraAlertsKey(account:string|undefined,homeId:string|undefined):string|undefined{
 if(!account)return;
 return `mijia.camera-alerts.v1:${JSON.stringify([account,homeId??''])}`;
}

export function cameraAlertSeenKey(account:string|undefined,homeId:string|undefined):string|undefined{
 if(!account)return;
 return `mijia.camera-alerts.seen.v1:${JSON.stringify([account,homeId??''])}`;
}

function readJson(key:string|undefined):unknown{
 if(!key)return undefined;
 try{const raw=localStorage.getItem(key);return raw===null?undefined:JSON.parse(raw);}catch{return undefined;}
}

export function readCameraAlertSwitches(key:string|undefined):CameraAlertSwitches{
 const value=readJson(key);
 if(!value||typeof value!=='object'||Array.isArray(value))return{};
 const switches:CameraAlertSwitches={};
 for(const[did,on]of Object.entries(value as Record<string,unknown>))if(typeof on==='boolean')switches[did]=on;
 return switches;
}

export function writeCameraAlertSwitches(key:string|undefined,switches:CameraAlertSwitches):void{
 if(!key)return;
 try{localStorage.setItem(key,JSON.stringify(switches));}catch{/* 存不下也不影响这次的开关状态。 */}
}

export function readCameraAlertSeen(key:string|undefined):CameraAlertSeen{
 const value=readJson(key);
 if(!value||typeof value!=='object'||Array.isArray(value))return{};
 const seen:CameraAlertSeen={};
 for(const[did,ids]of Object.entries(value as Record<string,unknown>)){
  if(!Array.isArray(ids))continue;
  seen[did]=ids.filter((id):id is string=>typeof id==='string');
 }
 return seen;
}

export function writeCameraAlertSeen(key:string|undefined,seen:CameraAlertSeen):void{
 if(!key)return;
 try{localStorage.setItem(key,JSON.stringify(seen));}catch{/* 存不下就当这次没记住，下次再报一遍。 */}
}

/** 开关默认是关的：气泡属于「主动打扰」，必须用户自己打开这台摄像头的开关才会弹。 */
export function cameraAlertSwitchOn(switches:CameraAlertSwitches,did:string):boolean{
 return switches[did]===true;
}

export interface CameraAlertTarget{did:string;name:string;context:DeviceContext}

export interface CameraAlert{
 did:string;
 name:string;
 date:string;
 event:CareEvent;
}

export interface CameraAlertCenterOptions{
 /** 当前家庭里能报看家助手事件的摄像头。 */
 targets:()=>CameraAlertTarget[];
 read:(context:DeviceContext,date:string)=>Promise<CareReport>;
 switches:()=>CameraAlertSwitches;
 setSwitch:(did:string,on:boolean)=>void;
 seen:()=>CameraAlertSeen;
 saveSeen:(seen:CameraAlertSeen)=>void;
 /** 弹系统气泡。 */
 notify:(alert:CameraAlert)=>void|Promise<void>;
 /** 点气泡之后：跳到这台摄像头并播放报警录像。 */
 open:(did:string,date:string,eventId:string)=>void;
 now?:()=>number;
 /** 轮询间隔，默认一分钟。 */
 interval?:number;
}

/** 每台摄像头最多记住这么多个事件，够用又不至于把本地存储撑大。 */
const seenLimit=60;

export class CameraAlertCenter{
 private timer?:ReturnType<typeof setTimeout>;
 private polling=false;
 private epoch=0;
 private started=false;
 /** 本次打开软件的时间（秒）：只推送这之后产生的告警，打开前的历史告警不弹。 */
 private armedAt=0;
 constructor(private options:CameraAlertCenterOptions){}
 get interval():number{return this.options.interval??60_000;}
 /** 某台摄像头的气泡开关。 */
 isOn(did:string):boolean{return cameraAlertSwitchOn(this.options.switches(),did);}
 /** 改开关：打开时立刻查一次，不用等下一轮轮询。 */
 setOn(did:string,on:boolean):void{
  this.options.setSwitch(did,on);
  if(!on)return;
  // 重新打开时重新取基线：关着的那段时间里攒下的旧报警，不该在打开的一瞬间全弹一遍。
  const seen=this.options.seen();
  if(did in seen){delete seen[did];this.options.saveSeen(seen);}
  // 桌面端由 Rust 后台轮询（主窗口隐藏后前端定时器会被挂起）；浏览器预览才在这里立刻查。
  if(this.started)void this.poll();
 }
 start():void{
  if(this.started)return;
  this.started=true;
  const now=this.options.now??Date.now;
  this.armedAt=Math.floor(now()/1000);
  // 每次打开软件都重新取基线：上次会话记住的事件不算数。
  // 首轮轮询只把当时已有的事件记为已知，不弹气泡，避免重启时把关闭期间攒下的历史告警全弹一遍。
  const seen=this.options.seen();
  if(Object.keys(seen).length){
   for(const did of Object.keys(seen))delete seen[did];
   this.options.saveSeen(seen);
  }
  this.schedule(8000);
 }
 stop():void{
  this.started=false;++this.epoch;
  if(this.timer!==undefined)clearTimeout(this.timer);
  this.timer=undefined;
 }
 private schedule(delay:number):void{
  if(!this.started)return;
  if(this.timer!==undefined)clearTimeout(this.timer);
  this.timer=setTimeout(()=>{this.timer=undefined;void this.poll().finally(()=>this.schedule(this.interval));},delay);
 }
 /** 查一轮所有开着气泡的摄像头，把新出现的事件弹出来。 */
 async poll():Promise<void>{
  if(this.polling)return;
  const targets=this.options.targets().filter(target=>this.isOn(target.did));
  if(!targets.length)return;
  this.polling=true;
  const epoch=++this.epoch;
  const date=cameraDate((this.options.now??Date.now)()/1000);
  const seen=this.options.seen();
  try{
   for(const target of targets){
    if(epoch!==this.epoch)return;
    let report:CareReport;
    try{report=await this.options.read(target.context,date);}catch{continue;}
    if(epoch!==this.epoch)return;
    const events=report.events??[];
    if(!(target.did in seen)){
     // 第一次盯上这台摄像头：把今天已有的事件记下来，不要把旧报警再弹一遍。
     seen[target.did]=events.map(event=>event.id).slice(0,seenLimit);
     continue;
    }
    const known=new Set(seen[target.did]);
    for(const event of events){
     if(known.has(event.id))continue;
     known.add(event.id);
     // 只推送打开软件之后产生的告警：打开前发生、只是晚一点才在云端列表里出现的事件也吞掉。
     if(this.armedAt&&event.time<this.armedAt)continue;
     await this.report({did:target.did,name:target.name,date,event});
    }
    seen[target.did]=events.map(event=>event.id).slice(0,seenLimit);
   }
   this.options.saveSeen(seen);
  }finally{this.polling=false;}
 }
 private async report(alert:CameraAlert):Promise<void>{
  try{await this.options.notify(alert);}catch{/* 弹不出来就算了，不能影响下一轮轮询。 */}
 }
}
