import {beforeEach,expect,it} from 'vitest';
import {CameraAlertCenter,cameraAlertSeenKey,cameraAlertsKey,cameraAlertSwitchOn,readCameraAlertDuration,writeCameraAlertDuration,readCameraAlertSeen,readCameraAlertSwitches,writeCameraAlertSeen,writeCameraAlertSwitches,type CameraAlert,type CameraAlertSeen,type CameraAlertSwitches,type CameraAlertTarget} from './camera-alerts';
import type {CareEvent,CareReport} from './camera-care';

function stubStorage(){
 const map=new Map<string,string>();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
  getItem:(key:string)=>map.get(key)??null,
  setItem:(key:string,value:string)=>{map.set(key,String(value));},
  removeItem:(key:string)=>{map.delete(key);},
  clear:()=>map.clear(),
 }});
}
beforeEach(()=>stubStorage());

const event=(id:string,time=1700000000):CareEvent=>({id,time,kind:'画面变动',duration:9,thumbnailAvailable:true,playbackAvailable:true});

function center(options:{events:Record<string,CareEvent[]>;switches?:CameraAlertSwitches;seen?:CameraAlertSeen;fail?:boolean}={events:{}}){
 const alerts:CameraAlert[]=[];
 const opened:string[]=[];
 const switches:CameraAlertSwitches={...(options.switches??{})};
 let seen:CameraAlertSeen={...(options.seen??{})};
 const targets:CameraAlertTarget[]=Object.keys(options.events).map(did=>({did,name:`摄像头 ${did}`,context:{homeId:'home',generation:1,did}}));
 const instance=new CameraAlertCenter({
  targets:()=>targets,
  read:async(_context,_date)=>{if(options.fail)throw Error('网络不通');return {events:options.events[targets[0]?.did??'']??[]} as CareReport;},
  switches:()=>switches,
  setSwitch:(did,on)=>{switches[did]=on;},
  seen:()=>seen,
  saveSeen:next=>{seen=next;},
  notify:alert=>{alerts.push(alert);},
  open:(did,date,eventId)=>{opened.push(`${did}|${date}|${eventId}`);},
 });
 return {instance,alerts,opened,switches};
}

it('keeps the bubble off until the user turns it on',()=>{
 expect(cameraAlertSwitchOn({},'a')).toBe(false);
 expect(cameraAlertSwitchOn({a:false},'a')).toBe(false);
 expect(cameraAlertSwitchOn({a:true},'a')).toBe(true);
});

it('defaults the bubble duration to 7 seconds and remembers 25 when chosen',()=>{
 expect(readCameraAlertDuration()).toBe(7);
 writeCameraAlertDuration(25);
 expect(readCameraAlertDuration()).toBe(25);
 writeCameraAlertDuration(7);
 expect(readCameraAlertDuration()).toBe(7);
});

it('stores the switches per account and home',()=>{
 const key=cameraAlertsKey('account','home');
 expect(key).toContain('account');
 expect(cameraAlertsKey(undefined,'home')).toBeUndefined();
 writeCameraAlertSwitches(key,{a:false,b:true});
 expect(readCameraAlertSwitches(key)).toEqual({a:false,b:true});
 expect(readCameraAlertSwitches(cameraAlertsKey('account','other'))).toEqual({});
});

it('remembers the reported events so a restart does not repeat them',()=>{
 const key=cameraAlertSeenKey('account','home');
 writeCameraAlertSeen(key,{a:['e1','e2']});
 expect(readCameraAlertSeen(key)).toEqual({a:['e1','e2']});
 expect(readCameraAlertSeen(cameraAlertSeenKey('account','other'))).toEqual({});
});

it('does not report the events that were already there when it started watching',async()=>{
 const {instance,alerts}=center({events:{a:[event('e1')]}});
 await instance.poll();
 expect(alerts).toEqual([]);
});

it('reports a new alarm and keeps it out of the next round',async()=>{
 const events={a:[event('e1')]};
 const {instance,alerts}=center({events,switches:{a:true}});
 await instance.poll();
 events.a=[event('e1'),event('e2')];
 await instance.poll();
 expect(alerts.map(alert=>alert.event.id)).toEqual(['e2']);
 expect(alerts[0].did).toBe('a');
 expect(alerts[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
 await instance.poll();
 expect(alerts).toHaveLength(1);
});

it('stays quiet until the user turns the bubble on',async()=>{
 const events={a:[event('e1')]};
 const {instance,alerts}=center({events});
 await instance.poll();
 events.a=[event('e1'),event('e2')];
 await instance.poll();
 expect(alerts).toEqual([]);
});

it('does not dump the old alarms when the bubble is turned back on',async()=>{
 const events={a:[event('e1')]};
 const {instance,alerts}=center({events,switches:{a:true}});
 await instance.poll();
 instance.setOn('a',false);
 events.a=[event('e1'),event('e2')];
 await instance.poll();
 expect(alerts).toEqual([]);
 instance.setOn('a',true);
 await instance.poll();
 expect(alerts).toEqual([]);
});

it('stays quiet for a camera whose bubble was turned off',async()=>{
 const events={a:[event('e1')]};
 const {instance,alerts}=center({events,switches:{a:false}});
 await instance.poll();
 events.a=[event('e1'),event('e2')];
 await instance.poll();
 expect(alerts).toEqual([]);
});

it('keeps polling when one camera fails to answer',async()=>{
 const {instance,alerts}=center({events:{a:[]},fail:true});
 await instance.poll();
 expect(alerts).toEqual([]);
});

it('only reports alarms that happen after the app opens, not the history from before',async()=>{
 const events={a:[event('old1'),event('old2')]};
 const {instance,alerts}=center({events,switches:{a:true},seen:{a:['evenOlder']}});
 instance.start();
 await instance.poll();
 expect(alerts).toEqual([]);
 // 新事件：时间在打开软件之后
 events.a=[...events.a,event('fresh',Math.floor(Date.now()/1000)+2)];
 await instance.poll();
 expect(alerts.map(alert=>alert.event.id)).toEqual(['fresh']);
 instance.stop();
});

it('swallows an old alarm that only shows up in the list after the app opened',async()=>{
 const events:{a:CareEvent[]}={a:[]};
 const {instance,alerts}=center({events,switches:{a:true}});
 instance.start();
 await instance.poll();
 events.a=[event('late',Math.floor(Date.now()/1000)-120)];
 await instance.poll();
 expect(alerts).toEqual([]);
 instance.stop();
});
