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
const endedState=/预约|待机|保温|完成|关机|空闲|停止|未开始|已结束|idle|standby|off|delay|appointment|finish|done|keep.?warm/i;
const remainingCategories=new Set(['washer','dryer','clothes-dryer','cooker']);
/** 后端副标题里补的「剩余时间 N 分钟」：设备不在工作时不该留在卡片上。 */
const remainingPhrase=/(?:剩余时间|工作时间)\s*\d+(?:\.\d+)?\s*(?:分钟|分|小时|秒)/g;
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
  // 后端副标题里补的「剩余时间 N 分钟」只在设备真的还在工作时保留：
  // 工作完了（已关机/待机/完成）或读数已经归零，这句话就不该再挂在卡片上。
  const shown=status?.match(/(?:剩余时间|工作时间)\s*(\d+(?:\.\d+)?)\s*(?:分钟|分|小时|秒)/);
  if(shown){
    const state=[stateTextOf(liveField(statuses,device.did,'洗衣状态')),observed?.text??''].join(' ');
    if(!(Number(shown[1])>0)||endedState.test(state))
      status=status!.replace(remainingPhrase,'').replace(/\s{2,}/g,' ').trim()||undefined;
  }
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

/**
 * 设备是否真的「在工作中」——给卡片背景高亮用，和电源开关卡片同一套 is-active 样式。
 * 关键：**在线不等于工作**。只读设备上报的真实运行状态，不碰 device.online。
 *
 * 三类可靠信号（任一命中即工作）：
 * 1. 剩余时间读数有效且状态不是结束态（洗衣机/干衣机/电饭锅正在洗/煮）；
 * 2. 主状态文本是明确的工作词（烹饪中、洗衣中、烘干中、运行中…）且不是结束态；
 * 3. 布尔开关量（开/电源，或任意可见的 boolean field）读到 true——插座、风扇这类
 *    没有独立电源卡片、但确实开着工作的设备。
 */
const workingState=/烹饪|煮|洗衣|洗涤|脱水|漂洗|烘干|干燥|运行中|运行中|工作中|正在|制水|制冰|净化中|扫地|拖地|busy|running|cooking|washing|drying/i;
export function deviceCardWorking(device:Device,statuses:HomeCardStatus[]=[]):boolean {
  if(batteryOnlyCleaner(device))return false;
  const observed=statuses.find(status=>status.did===device.did);
  if(!observed||!observed.fields?.length)return false;
  const fields=observed.fields.filter(field=>field.live&&field.visible);
  if(!fields.length)return false;
  const stateText=[observed.text??'',...fields.map(field=>stateTextOf(field))].join(' ');
  // 明确的结束态一律不点亮，哪怕还残留着剩余时间读数。
  if(endedState.test(stateText))return false;
  // 1. 剩余时间：和 cardCaption 用同一判定，非结束态下还在走时就是工作。
  const remaining=fields.find(field=>field.format.label==='剩余时间');
  const minutes=numeric(remaining,1,600),unit=remaining?.format.unit??'';
  if(minutes!==undefined&&/分钟|hour|min|秒|second/i.test(unit))return true;
  // 2. 主状态文本命中工作词。
  if(workingState.test(observed.text??''))return true;
  // 3. 明确的「开关/电源」布尔量读到 true。只认电源类字段：童锁、指示灯这类
  //    布尔量开着不代表设备在工作，不能被误点亮。switch_states 的 label 为空，也算电源量。
  return fields.some(field=>{
    if(field.format.kind!=='boolean'||field.value!==true)return false;
    const label=field.format.label.trim();
    return label===''||/^(开关|电源|开|on|power|主开关)$/i.test(label);
  });
}
