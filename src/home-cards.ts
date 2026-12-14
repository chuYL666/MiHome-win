import type {Device,HomeCardEntry,HomeCardIntent,HomeCardStatus,HomeCardStatusField,Json} from './types';
import {capabilityCategory,readOnlyCategory} from './device-capabilities';
import {batteryOnlyCleaner,cleanerBatteryCaption} from './cleaner-battery';

/** 卡片副标题用的实时读数：只认这块设备自己、最新一次读到、且没被门控隐藏的字段。 */
function liveField(statuses:HomeCardStatus[],did:string,label:string):HomeCardStatusField|undefined{
  return statuses.find(status=>status.did===did)?.fields?.find(field=>field.live&&field.visible&&field.format.label===label);
}
function numeric(field:HomeCardStatusField|undefined,min:number,max:number):number|undefined{
  const value=field?.value;
  return typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max?value:undefined;
}
/** 结束态（待机/保温/完成/预约…）的剩余时间不是「还要洗/煮多久」，不往卡片上写。 */
const endedState=/预约|待机|保温|完成|关机|空闲|停止|idle|standby|off|delay|appointment|finish|done|keep.?warm/i;
const remainingCategories=new Set(['washer','dryer','clothes-dryer','cooker']);
function stateTextOf(field:HomeCardStatusField|undefined):string{
  if(!field)return '';
  const option=field.format.options.find(choice=>choice.value===field.value)?.text;
  return [option,field.text].filter(Boolean).join(' ');
}

export function cardCaption(device:Device,room:string,statuses:HomeCardStatus[]=[],projected?:string):string {
  const observed=statuses.find(status=>status.did===device.did);
  if(batteryOnlyCleaner(device)){
    const battery=observed?.fields?.find(field=>field.live&&field.format.label==='电量'&&field.format.unit==='%');
    return [room,device.online?cleanerBatteryCaption(battery?.value):'离线'].filter(Boolean).join(' | ');
  }
  const category=capabilityCategory(device.specType)??'';
  // 牙刷/电动牙刷基本靠蓝牙上报，长期处于「离线」，电量仍取云端最近一次记录，所以不按在线与否过滤。
  if(category==='toothbrush'){
    const battery=liveField(statuses,device.did,'电量'),percent=numeric(battery,0,100);
    if(percent!==undefined)return [room,`电量 ${Math.round(percent)}%`].filter(Boolean).join(' | ');
  }
  // 洗衣机/干衣机/电饭锅工作时的剩余时间：结束态（保温、待机、预约）不显示。
  if(remainingCategories.has(category)&&device.online){
    const remaining=liveField(statuses,device.did,'剩余时间'),minutes=numeric(remaining,1,600);
    const unit=remaining?.format.unit??'';
    // 结束态同时看状态字段（洗衣机的洗衣状态）与卡片主状态文本（电饭煲的烹饪中/保温）。
    const state=[stateTextOf(liveField(statuses,device.did,'洗衣状态')),observed?.text??''].join(' ');
    if(minutes!==undefined&&/分钟|hour|min|秒|second/i.test(unit)&&!endedState.test(state))
      return [room,`剩余 ${Math.round(minutes)} 分钟`].filter(Boolean).join(' | ');
  }
  let status=device.online?(projected??observed?.text)?.trim():'离线';
  // A pre-update cached caption may still contain the old relay-mode summary.
  // Suppress only that obsolete switch caption until actual on/off reads arrive.
  if((device.specType?.split(':')[3]==='switch'||/\.switch\./.test(device.model))&&/^(?:无线开关|灵动开关)/.test(status??''))status=undefined;
  if((device.specType?.split(':')[3]==='switch'||/\.switch\./.test(device.model))&&/^[开关]{2,}$/.test(status??''))status=[...status!].join(' ');
  return [room,status].filter(Boolean).join(' | ');
}

/** Online is connectivity, never power. Unknown readings remain unselected. */
export function cardIntent(card:HomeCardEntry):HomeCardIntent {
  return card.kind==='power'?(card.selected?'off':'on'):card.action;
}
export function cardReportedIntent(card:HomeCardEntry):Json {
  return card.kind==='power'&&card.selected!==null?(card.selected?'on':'off'):null;
}
export function cardDisplay(card:HomeCardEntry,device:Device,value:Json|undefined,pending=false):HomeCardEntry {
  const selected=card.kind==='power'?(value==='on'?true:value==='off'?false:null):pending&&['open','close'].includes(String(value))?value==='open':card.selected;
  const visible=card.visible&&device.online&&!device.sharedReadOnly&&!readOnlyCategory(device.specType),enabled=card.enabled&&visible;
  return {...card,selected,visible,enabled,highlight:visible&&enabled&&card.kind==='power'&&selected===true,
    action:card.kind==='curtain'&&pending&&['open','close'].includes(String(value))?'pause':card.action};
}
export function cardActive(card:HomeCardEntry|undefined,device:Device):boolean {
  return !!card&&device.online&&!batteryOnlyCleaner(device)&&card.highlight;
}
