import {invoke} from '@tauri-apps/api/core';
import type {Device,HomeCardEntry,HomeCardStatus,HomeCardIntent,HomeCardResult,DeviceContext,AppError} from './types';
import type {DashboardHistory} from './dashboard';
import type {DataWidgetKind} from './ui/data-widget';
import type {MonitorRow,MonitorOperation,MonitorDetail} from './monitor';
import type {CameraReply,CameraOperation,SavedCameraMedia} from './camera-types';
export type DataWidgetData=DashboardHistory&{kind:DataWidgetKind};
export interface MonitorCatalogDevice{did:string;name:string;model?:string;roomName?:string;online?:boolean;sharedReadOnly?:boolean}
export interface MonitorWidgetData{kind:'monitor';generation?:number;catalog?:MonitorCatalogDevice[]}
export interface MonitorTarget{homeId:string;generation:number;viewerId:string;did:string;revision:number}
export type DesktopGridPreset='6x4'|'8x6';
export interface WidgetGeometry{size?:import('./card-size').CardSize;monitor:string;x:number;y:number;width:number;height?:number;span?:number;aspect?:number;grid?:{preset:DesktopGridPreset;column:number;halfRow:number;step:number}}
export interface WidgetView{id:string;homeId:string;revision:number;device:Device|null;card:HomeCardEntry|null;status:HomeCardStatus|null;presentation?:import('./types').HomeCardPresentation|null;presentationStale?:boolean;groupIntent?:import('./types').SwitchGroupResult|null;controlIntent?:import('./types').CardControlResult|null;pending:HomeCardIntent|null;origin?:string|null;error:AppError|null;data?:DataWidgetData|null;monitor?:MonitorWidgetData|null;geometry:WidgetGeometry;alwaysOnTop?:boolean}
export interface HostViewport{clip?:{x:number;y:number;width:number;height:number};monitor:string;width:number;height:number;scale:number}
export interface WidgetGesture{sequence:number;kind:'move'|'resize'}
export interface HostCard{baseWidth?:number;preview?:boolean;gesture?:WidgetGesture|null;contentScale?:number;view:WidgetView;x:number;y:number;width:number;height:number;z:number;interactive:boolean}
export interface GridHint{x:number;y:number;width:number;height:number;state:string}
export interface HostFrame{revision:number;reset:boolean;viewport:HostViewport;cards:HostCard[];removed:string[];hints?:GridHint[]}
export interface DesktopPadding{top:number;right:number;bottom:number;left:number}
export interface DesktopDisplayPatch{enabled?:boolean;padding?:DesktopPadding}
export interface DesktopGridSettings{supported:boolean;displays:{id:string;name:string;primary?:boolean;width:number;height:number;scale:number;enabled:boolean;padding:DesktopPadding;preset:DesktopGridPreset;available:DesktopGridPreset[]}[]}
export interface WidgetSupport{enabledDisplays?:number;supported:boolean;reason:string|null;pins:{id:string;homeId:string;did:string;kind?:'device'|'data'|'monitor'}[]}
/** Availability is visual only; the native save rechecks the current layout. */
export function widgetSizeAvailable(geometry:WidgetGeometry,size:import('./card-size').CardSize,others:readonly WidgetGeometry[]):boolean{
 const at=geometry.grid;if(!at)return true;const cols=at.preset==='6x4'?6:8,halfRows=at.preset==='6x4'?8:12;
 const monitor=geometry.aspect!=null;
 const w=monitor?(size==='small'?1:size==='medium'?2:4):(size==='large'?2:1);
 const h=monitor?w*2:(size==='small'?1:2);
 const column=at.column,row=monitor?at.halfRow:(size==='small'?at.halfRow:Math.floor(at.halfRow/2)*2);
 if(column+w>cols||row+h>halfRows)return false;
 return others.every(g=>{const p=g.grid;if(g.monitor!==geometry.monitor||!p)return true;const gm=g.aspect!=null;const width=gm?(g.size==='small'?1:g.size==='medium'?2:4):(g.size==='large'?2:1);const height=gm?width*2:(g.size==='small'?1:2);const grow=gm?p.halfRow:(g.size==='small'?p.halfRow:Math.floor(p.halfRow/2)*2);return column>=p.column+width||column+w<=p.column||row>=grow+height||row+h<=grow;});
}
export const desktopWidgets={
 grids:(monitor?:string,preset?:DesktopGridPreset,patch?:DesktopDisplayPatch)=>invoke<DesktopGridSettings>('desktop_widget_grids',{monitor,preset,...patch}),
 regions:(widgetId:string,width:number,height:number,regions:{kind:string;x:number;y:number;width:number;height:number}[],presentation?:{x:number;y:number;width:number;height:number})=>invoke<void>('desktop_widget_regions',{widgetId,width,height,regions,presentation}),
 support:()=>invoke<WidgetSupport>('desktop_widget_support'),
 pin:(c:DeviceContext)=>invoke<WidgetSupport>('desktop_widget_pin',{...c}),
 pinData:(homeId:string,generation:number,kind:DataWidgetKind)=>invoke<WidgetSupport>('desktop_widget_pin_data',{homeId,generation,kind}),
 switchData:(widgetId:string,kind:DataWidgetKind)=>invoke<void>('desktop_widget_switch_data',{widgetId,kind}),
 refreshData:(widgetId:string)=>invoke<void>('desktop_widget_data_refresh',{widgetId}),
 pinMonitor:(homeId:string,generation:number,did:string)=>invoke<WidgetSupport>('desktop_widget_pin_monitor',{homeId,generation,did}),
 switchMonitor:(widgetId:string,did:string)=>invoke<void>('desktop_widget_switch_monitor',{widgetId,did}),
 monitorAlwaysOnTop:(widgetId:string,enabled:boolean)=>invoke<boolean>('desktop_widget_monitor_always_on_top',{widgetId,enabled}),
 monitorCreate:(widgetId:string,homeId:string,generation:number,dids:string[])=>invoke<string>('desktop_widget_monitor_create',{widgetId,homeId,generation,dids}),
 monitorRead:(widgetId:string,homeId:string,generation:number,viewerId:string)=>invoke<MonitorRow[]>('desktop_widget_monitor_read',{widgetId,homeId,generation,viewerId}),
 monitorRetry:(widgetId:string,homeId:string,generation:number,viewerId:string,did:string)=>invoke<void>('desktop_widget_monitor_retry',{widgetId,homeId,generation,viewerId,did}),
 monitorStop:(widgetId:string,homeId:string,generation:number,viewerId:string)=>invoke<void>('desktop_widget_monitor_stop',{widgetId,homeId,generation,viewerId}),
 monitorCommand:(widgetId:string,target:MonitorTarget,operation:MonitorOperation)=>invoke<CameraReply>('desktop_widget_monitor_command',{widgetId,target,operation}),
 monitorScreenshot:(widgetId:string,target:MonitorTarget,png:string)=>invoke<SavedCameraMedia|null>('desktop_widget_monitor_screenshot',{widgetId,target,png}),
 monitorDetailOpen:(widgetId:string,target:MonitorTarget)=>invoke<MonitorDetail>('desktop_widget_monitor_detail_open',{widgetId,target}),
 monitorDetailCommand:(widgetId:string,target:MonitorTarget,leaseId:string,operation:CameraOperation)=>invoke<CameraReply>('desktop_widget_monitor_detail_command',{widgetId,target,leaseId,operation}),
 monitorMicrophone:(widgetId:string,target:MonitorTarget,leaseId:string|null,packet:string)=>invoke<void>('desktop_widget_monitor_detail_microphone',{widgetId,target,leaseId,packet}),
 monitorDetailClose:(widgetId:string,target:MonitorTarget,leaseId:string)=>invoke<void>('desktop_widget_monitor_detail_close',{widgetId,target,leaseId}),
 unpin:(id?:string)=>invoke<void>('desktop_widget_unpin',{id}),
 snapshot:()=>invoke<HostFrame>('desktop_widget_snapshot'),
 viewport:(cssWidth:number,reducedMotion:boolean,revision:number)=>invoke<HostViewport>('desktop_widget_viewport',{cssWidth,reducedMotion,revision}),
 resize:(widgetId:string,size:import('./card-size').CardSize)=>invoke<WidgetGeometry>('desktop_widget_geometry',{widgetId,size}),
 largeAvailable:(widgetId:string)=>invoke<boolean>('desktop_widget_large_available',{widgetId}),
 menu:(rect:{x:number;y:number;width:number;height:number}|null)=>invoke<void>('desktop_widget_menu',{rect}),
 control:(intent:HomeCardIntent,confirm=false,context?:DeviceContext,widgetId?:string)=>{
  const guard=import.meta.env.DEV?(window as Window&{__MIJIA_UI_TEST_GUARD?:{blocked:number}}).__MIJIA_UI_TEST_GUARD:undefined;
  if(guard&&!confirm){guard.blocked++;return Promise.reject({kind:'uiTestWriteBlocked',message:'界面验证已阻止原生写入。',retryable:false});}
  return invoke<HomeCardResult>('desktop_widget_control',{intent,confirm,...context,widgetId});
 },
 open:(widgetId?:string)=>invoke<void>('desktop_widget_open',{widgetId}),
 switchGroup:(widgetId:string,groupId:string,on:boolean,requestId:string,confirmOnly=false)=>{
  const guard=import.meta.env.DEV?(window as Window&{__MIJIA_UI_TEST_GUARD?:{blocked:number}}).__MIJIA_UI_TEST_GUARD:undefined;if(guard&&!confirmOnly){guard.blocked++;return Promise.reject({kind:'permissionDenied',message:'测试禁止真实设备操作。'});}
  return invoke<import('./types').SwitchGroupResult>('desktop_widget_switch_group',{widgetId,groupId,on,requestId,confirmOnly});
 },
 cardControl:(widgetId:string,change:import('./types').CardControlChange)=>{
  const guard=import.meta.env.DEV?(window as Window&{__MIJIA_UI_TEST_GUARD?:{blocked:number}}).__MIJIA_UI_TEST_GUARD:undefined;
  if(guard&&!change.confirmOnly){guard.blocked++;return Promise.reject({kind:'uiTestWriteBlocked',message:'界面验证已阻止原生写入。',retryable:false});}
  return invoke<import('./types').CardControlResult>('desktop_widget_card_control',{widgetId,change});
 },
 gesture:(widgetId:string,phase:'arm'|'begin'|'move'|'end'|'cancel',kind?:'move'|'resize')=>invoke<WidgetGeometry>('desktop_widget_gesture',{widgetId,change:{phase,kind}}),
};
/** Window-independent intent/result revision gate; stale readbacks cannot win. */
export class WidgetRevisions{
 private revisions=new Map<string,number>();
 accept(home:string,did:string,revision:number):boolean{const key=JSON.stringify([home,did]);if(revision<(this.revisions.get(key)??0))return false;this.revisions.set(key,revision);return true;}
 clear(){this.revisions.clear();}
}
/** Preserve locally queued taps, but relinquish an older, conflicting intent
 * when another window has already submitted its replacement. */
export function externalIntentSupersedes(own:string,origin:string|null|undefined,intent:HomeCardIntent,target:unknown):boolean{
 if(!origin||origin===own||target===undefined)return false;
 const normalized=typeof target==='boolean'?(target?'on':'off'):target===100?'open':target===0?'close':target;
 return normalized!==intent;
}
