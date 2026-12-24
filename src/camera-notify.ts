import {invoke} from '@tauri-apps/api/core';
import {listen} from '@tauri-apps/api/event';
import type {CameraAlert,CameraAlertDuration} from './camera-alerts';

export interface CameraAlertWatcherTarget{did:string;name:string;homeId:string;generation:number;notify:boolean}

/** 把当前家庭的报警开关同步给 Rust 后台轮询：主窗口隐藏/关闭到托盘后仍能弹通知。 */
export async function configureCameraAlertWatcher(scope:string,duration:CameraAlertDuration,targets:CameraAlertWatcherTarget[]):Promise<void>{
 try{await invoke('camera_alert_configure',{scope,duration,targets});}catch{/* 后台通知不可用时不影响界面。 */}
}

/** 退出登录或离开家庭：停止后台轮询。 */
export async function clearCameraAlertWatcher():Promise<void>{
 try{await invoke('camera_alert_configure',{scope:'',duration:7,targets:[]});}catch{/* 同上。 */}
}

/**
 * 摄像头报警气泡走 Windows 系统通知：右下角弹出，几秒后自动收进通知中心。
 *
 * 发送和点击回传都走 Rust 自己的 command（camera_alert_notify）：它把点击回调挂在
 * toast 上，横幅还在屏幕上时点、收进通知中心后再点，都会 emit `camera-alert-click`。
 * 不用通知插件的 onAction——它在 Windows 上是一次性通道，气泡过期那一下就把通道
 * 关了，之后再点通知中心里的那条就完全没有回传（表现为「点了没反应」）。
 */

function clock(seconds:number):string{
 return new Date(seconds*1000).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false});
}

/** 弹一个摄像头报警气泡。系统不允许通知时安静跳过，不打扰用户。 */
export async function notifyCameraAlert(alert:CameraAlert,duration:CameraAlertDuration=7):Promise<void>{
 await invoke('camera_alert_notify',{
  title:`${alert.name} 报警`,
  body:`${alert.event.kind} ${clock(alert.event.time)} · 点击查看录像`,
  did:alert.did,
  date:alert.date,
  eventId:alert.event.id,
  duration,
 });
}

/** 气泡点击回传的事件载荷。 */
interface CameraAlertClick{did:string;date:string;eventId:string}

/**
 * 监听气泡上的点击。监听要一直挂着：点击可能在气泡弹出后几秒内发生，
 * 也可能是用户稍后从通知中心点那条通知——两条路径都走同一个事件。
 */
export async function listenCameraAlertClicks(open:(did:string,date:string,eventId:string)=>void):Promise<()=>void>{
 return listen<CameraAlertClick>('camera-alert-click',event=>{
  const {did,date,eventId}=event.payload??{} as Partial<CameraAlertClick>;
  if(typeof did==='string'&&typeof date==='string'&&typeof eventId==='string'&&did&&date&&eventId){
   open(did,date,eventId);
  }
 });
}
