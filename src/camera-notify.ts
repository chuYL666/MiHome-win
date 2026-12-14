import type {CameraAlert} from './camera-alerts';

/**
 * 右下角气泡走系统通知：Windows 会把气泡挂在任务栏右下角，几秒后自动收起，
 * 点气泡时系统把动作回传给这里（只有气泡还在屏幕上时才回传，正好是这几秒）。
 * 插件按需加载，离线自检和监控窗口都不会因此多背一个依赖。
 */

type NotificationModule=typeof import('@tauri-apps/plugin-notification');
let loaded:Promise<NotificationModule>|undefined;

async function notificationModule():Promise<NotificationModule>{
 if(!loaded)loaded=import('@tauri-apps/plugin-notification');
 return loaded;
}

function clock(seconds:number):string{
 return new Date(seconds*1000).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false});
}

/** 弹一个摄像头报警气泡。系统不允许通知时安静跳过，不打扰用户。 */
export async function notifyCameraAlert(alert:CameraAlert):Promise<void>{
 const {isPermissionGranted,requestPermission,sendNotification}=await notificationModule();
 let granted=await isPermissionGranted();
 if(!granted)granted=(await requestPermission())==='granted';
 if(!granted)return;
 await sendNotification({
  title:`${alert.name} 报警`,
  body:`${alert.event.kind} ${clock(alert.event.time)} · 点击查看录像`,
  extra:{did:alert.did,date:alert.date,eventId:alert.event.id},
 });
}

/**
 * 监听气泡上的点击。气泡弹出后系统只在这一小段时间里回报点击，
 * 所以监听要一直挂着，不能等报警发生了才注册。
 */
export async function listenCameraAlertClicks(open:(did:string,date:string,eventId:string)=>void):Promise<()=>void>{
 const {onAction}=await notificationModule();
 const listener=await onAction(event=>{
  if(event.actionId!=='tap')return;
  const extra=event.notification?.extra;
  if(!extra)return;
  const did=typeof extra.did==='string'?extra.did:'';
  const date=typeof extra.date==='string'?extra.date:'';
  const eventId=typeof extra.eventId==='string'?extra.eventId:'';
  if(!did||!date||!eventId)return;
  open(did,date,eventId);
 });
 return ()=>{void listener.unregister();};
}
