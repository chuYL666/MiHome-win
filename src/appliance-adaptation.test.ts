import {describe,it,expect} from 'vitest';
import {applianceDetailCategory,applianceReadingPage,unavailableApplianceDetail} from './appliance-details';
import {presentationReady} from './device-presentation-route';
import {unavailableNote} from './ui/device-unavailable';
import type {Device,DevicePanel} from './types';

function toothbrushPanel():DevicePanel{
 return {
  did:'blt.3.16kl15dp45c00',model:'soocare.toothbrush.m1s',
  specType:'urn:miot-spec-v2:device:toothbrush:0000A07E:soocare-m1s:1',
  services:[
   {siid:1,name:'device-information',description:'Device Information',actions:[],events:[],
    properties:[{siid:1,piid:4,name:'firmware-revision',description:'Current Firmware Version',format:'string',
      access:['read'],unit:null,value:'1.1.4_0000',code:0,valueList:null,valueRange:null,unsupportedReason:null}]},
   {siid:2,name:'battery',description:'Battery',actions:[],events:[],
    properties:[{siid:2,piid:1,name:'battery-level',description:'Battery Level',format:'uint8',
      access:['read'],unit:'percentage',value:null,code:-704010000,
      lastReported:{value:57,updatedAt:1784173096,retrievedAt:1796223079},
      valueList:null,valueRange:[0,100,1],unsupportedReason:null}]},
  ],
 } as unknown as DevicePanel;
}

const device:Device={did:'blt.3.16kl15dp45c00',model:'soocare.toothbrush.m1s',name:'老婆牙刷',
  online:false,roomId:'',roomName:'出租屋客厅',
  specType:'urn:miot-spec-v2:device:toothbrush:0000A07E:soocare-m1s:1'} as Device;

describe('小家电适配',()=>{
 it('不再把牙刷整类拦成不可用',()=>{
  expect(applianceDetailCategory(device)).toBe('toothbrush');
  expect(unavailableApplianceDetail('toothbrush',device.model)).toBe(false);
  expect(applianceReadingPage('toothbrush')).toBe(true);
 });
 it('桌宠、网关类仍然保持不可用',()=>{
  expect(unavailableApplianceDetail('flowerpot','pio.flowerpot.ivy01')).toBe(true);
  expect(unavailableApplianceDetail('gateway','lumi.gateway.aqhm01')).toBe(true);
 });
 it('只有电量读数也算设备已就绪，页面不会卡在等待层',()=>{
  expect(presentationReady(device,toothbrushPanel())).toBe(true);
 });
});

/** 艾灸器有完整云端描述，按摩器是蓝牙设备（云端无 Spec）。
 * 两者此前都在「不可用」名单里，点开只有一句空白提示。 */
describe('共享的健康设备不再打开空白页',()=>{
 const moxa:Device={did:'274520155',model:'zdeer.ajh.a9',name:'艾灸器',online:false,
  roomId:'',roomName:'出租屋卧室',sharedReadOnly:true,
  specType:'urn:miot-spec-v2:device:moxibustion:0000A08B:zdeer-a9:2'} as Device;
 const massager:Device={did:'blt.3.12tboig74e800',model:'janshi.magic_touch.g2',name:'按摩器',
  online:false,roomId:'',roomName:'出租屋卧室',sharedReadOnly:true,specType:''} as Device;

 it('艾灸器走标准读数页，开关与温度都能读',()=>{
  expect(applianceDetailCategory(moxa)).toBe('moxibustion');
  expect(unavailableApplianceDetail('moxibustion',moxa.model)).toBe(false);
  expect(applianceReadingPage('moxibustion')).toBe(true);
 });

 it('按摩器不再被型号名单拦死，交给设备信息页说明原因',()=>{
  expect(unavailableApplianceDetail(applianceDetailCategory(massager),massager.model)).toBe(false);
 });

 it('信息页对蓝牙设备给出具体原因，而不是只说暂不支持',()=>{
  expect(unavailableNote(massager)).toContain('蓝牙');
  expect(unavailableNote(massager)).toContain('设备附近');
  const shared={...massager,sharedReadOnly:true,did:'123',model:'zdeer.ajh.a9'};
  expect(unavailableNote(shared)).toContain('共享');
 });
});
