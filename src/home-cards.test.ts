import {describe,expect,it} from 'vitest';
import {cardActive,cardCaption,cardDisplay,cardIntent,cardReportedIntent,deviceCardWorking} from './home-cards';
import type {Device,HomeCardEntry} from './types';
const device:Device={did:'d',name:'Outlet',model:'fixture.only',online:true,roomId:'r',roomName:'Room'};
const card:HomeCardEntry={did:'d',kind:'power',selected:false,visible:true,highlight:false,enabled:true,reason:null,binding:{siid:2,piid:1},action:'on',cardType:1};
describe('official homepage state presentation',()=>{
  it('keeps switch captions to actual relay states, including cached mode migration',()=>{
    const sw={...device,model:'yeelink.switch.ylsw6'};
    expect(cardCaption(sw,'厨房',[{did:device.did,text:'无线开关 1路 · 灵动开关 2路'}])).toBe('厨房');
    expect(cardCaption(sw,'厨房',[{did:device.did,text:'开关关'}])).toBe('厨房 | 开 关 关');
    expect(cardCaption(sw,'厨房',[{did:device.did,text:'关 关 关'}])).toBe('厨房 | 关 关 关');
  });
  it('shows a device reading only when it belongs to this online device, with no online placeholder or dangling separator',()=>{
    expect(cardCaption(device,'客厅')).toBe('客厅');
    expect(cardCaption(device,'客厅',[{did:'another',text:'连接设备数 35'}])).toBe('客厅');
    expect(cardCaption(device,'餐厅',[{did:'d',text:'常温温度 25.0℃'}])).toBe('餐厅 | 常温温度 25.0℃');
    expect(cardCaption(device,'客厅',[{did:'d',text:'  '}])).toBe('客厅');
    expect(cardCaption({...device,online:false},'客厅',[{did:'d',text:'连接设备数 35'}])).toBe('客厅 | 离线');
  });
  it('never treats online or an unknown read as powered on',()=>{
    expect(cardActive(undefined,device)).toBe(false);
    const unknown=cardDisplay({...card,selected:null,enabled:false},device,null);
    expect(unknown.selected).toBe(null);expect(cardActive(unknown,device)).toBe(false);
  });
  it('shows the cleaner room and only appends verified live battery readings',()=>{
    const cleaner={...device,model:'whykid.cleaner.wk002'};
    const status={did:cleaner.did,text:'电量未读取',fields:[{
      id:'3:1003',value:0,text:'电量 0%',writable:false,visible:true,live:true,gates:[],
      format:{kind:'number' as const,label:'电量',options:[],unit:'%',precision:0,min:0,max:100,integral:true,percentage:true},
    }]};
    expect(cardCaption(cleaner,'储物间')).toBe('储物间');
    expect(cardCaption(cleaner,'储物间',[status])).toBe('储物间 | 电量 0%');
    status.fields[0].live=false;
    expect(cardCaption(cleaner,'储物间',[status])).toBe('储物间');
  });
  it('shows the toothbrush battery even when bluetooth leaves it offline',()=>{
    const brush={...device,model:'xiaomi.toothbrush.mj1',specType:'urn:miot-spec-v2:device:toothbrush:0000A0B2:xiaomi-mj1:1',online:false};
    const status={did:brush.did,text:'离线',fields:[{
      id:'2:1',value:92,text:'92%',writable:false,visible:true,live:true,gates:[],liveAt:1000,
      format:{kind:'number' as const,label:'电量',options:[],unit:'%',precision:0,min:0,max:100,integral:true,percentage:true},
    }]};
    expect(cardCaption(brush,'出租屋客厅',[status])).toBe('出租屋客厅 | 电量 92%');
    status.fields[0].live=false;
    expect(cardCaption(brush,'出租屋客厅',[status])).toBe('出租屋客厅 | 离线');
  });
  it('shows the washer remaining minutes only while it is actually washing',()=>{
    const washer={...device,model:'xiaomi.washer.v1',specType:'urn:miot-spec-v2:device:washer:0000A00A:xiaomi-washer:1'};
    const numberField=(label:string,unit:string,value:number)=>({id:'2:1',value,text:String(value),writable:false,visible:true,live:true,gates:[],
      format:{kind:'number' as const,label,options:[],unit,precision:0,min:0,max:1000,integral:true,percentage:false}});
    const stateField=(text:string,value:number)=>({id:'2:2',value,text,writable:false,visible:true,live:true,gates:[],
      format:{kind:'enum' as const,label:'洗衣状态',options:[{value,text}],unit:'',precision:null,min:null,max:null,integral:true,percentage:false}});
    const status=(fields:unknown[])=>({did:washer.did,text:'洗衣机',fields:fields as never});
    expect(cardCaption(washer,'阳台',[status([numberField('剩余时间',' 分钟',45),stateField('洗涤中',1)])])).toBe('阳台 | 剩余 45 分钟');
    expect(cardCaption(washer,'阳台',[status([numberField('剩余时间',' 分钟',45),stateField('预约中',2)])])).toBe('阳台 | 洗衣机');
    expect(cardCaption(washer,'阳台',[status([numberField('剩余时间',' 分钟',0),stateField('洗涤中',1)])])).toBe('阳台 | 洗衣机');
    expect(cardCaption({...washer,online:false},'阳台',[status([numberField('剩余时间',' 分钟',45),stateField('洗涤中',1)])])).toBe('阳台 | 离线');
  });
  it('drops the leftover remaining-time phrase once the washer is no longer working',()=>{
    const washer={...device,model:'xiaomi.washer.v1',specType:'urn:miot-spec-v2:device:washer:0000A00A:xiaomi-washer:1'};
    // 后端副标题里补的「剩余时间 0 分钟」：工作结束后不该再留在卡片上。
    expect(cardCaption(washer,'一楼浴室',[{did:washer.did,text:'已关机 剩余时间 0 分钟',fields:[]}])).toBe('一楼浴室 | 已关机');
    expect(cardCaption(washer,'一楼浴室',[{did:washer.did,text:'洗衣完成 剩余时间 12 分钟',fields:[]}])).toBe('一楼浴室 | 洗衣完成');
    // 真的还在洗的时候，这句话要留着。
    expect(cardCaption(washer,'一楼浴室',[{did:washer.did,text:'洗涤中 剩余时间 35 分钟',fields:[]}])).toBe('一楼浴室 | 洗涤中 剩余时间 35 分钟');
  });
  it('shows the cooker remaining minutes while a program is running',()=>{
    const cooker={...device,model:'xiaomi.cooker.v1',specType:'urn:miot-spec-v2:device:cooker:0000A00B:xiaomi-cooker:1'};
    const status={did:cooker.did,text:'电饭锅',fields:[{
      id:'2:3',value:12,text:'12',writable:false,visible:true,live:true,gates:[],
      format:{kind:'number' as const,label:'剩余时间',options:[],unit:' 分钟',precision:0,min:0,max:120,integral:true,percentage:false},
    }]};
    expect(cardCaption(cooker,'厨房',[status])).toBe('厨房 | 剩余 12 分钟');
  });
  it('hides the cooker remaining minutes once it switches to keep warm',()=>{
    const cooker={...device,model:'xiaomi.cooker.v1',specType:'urn:miot-spec-v2:device:cooker:0000A00B:xiaomi-cooker:1'};
    const field={id:'2:3',value:12,text:'12',writable:false,visible:true,live:true,gates:[],
      format:{kind:'number' as const,label:'剩余时间',options:[],unit:' 分钟',precision:0,min:0,max:120,integral:true,percentage:false}};
    expect(cardCaption(cooker,'厨房',[{did:cooker.did,text:'保温中',fields:[field]}])).toBe('厨房 | 保温中');
    expect(cardCaption(cooker,'厨房',[{did:cooker.did,text:'烹饪中',fields:[field]}])).toBe('厨房 | 剩余 12 分钟');
  });
  it('optimistically changes only a supported power card and keeps the desired intent explicit',()=>{
    const on=cardDisplay(card,device,'on',true);expect(cardActive(on,device)).toBe(true);expect(cardIntent(on)).toBe('off');
    const off=cardDisplay(on,device,'off',true);expect(cardActive(off,device)).toBe(false);expect(cardIntent(off)).toBe('on');
    expect(cardReportedIntent(card)).toBe('off');expect(card.selected).toBe(false);
  });
  it('gate, connectivity and shared permission suppress highlight independently of the last power value',()=>{
    for(const value of [{...card,enabled:false},{...card,visible:false}])expect(cardActive(cardDisplay(value,device,'on'),device)).toBe(false);
    for(const target of [{...device,online:false},{...device,sharedReadOnly:true}]){
      const hidden=cardDisplay(card,target,'on');expect(hidden.visible).toBe(false);expect(hidden.enabled).toBe(false);expect(cardActive(hidden,target)).toBe(false);
    }
  });
  it('curtain position and a pending motor action never produce a power highlight',()=>{
    const curtain={...card,kind:'curtain' as const,selected:true,action:'close' as const,cardType:3};
    const moving=cardDisplay(curtain,device,'open',true);
    expect(cardActive(moving,device)).toBe(false);expect(cardIntent(moving)).toBe('pause');expect(cardReportedIntent(curtain)).toBe(null);
  });
});

describe('device card working highlight',()=>{
  const cooker={...device,did:'cooker',model:'xiaomi.cooker.v1',specType:'urn:miot-spec-v2:device:cooker:0000A00B:xiaomi-cooker:1'};
  const numberField=(label:string,value:number,unit:string)=>({id:'2:3',value,text:String(value),writable:false,visible:true,live:true,gates:[],
    format:{kind:'number' as const,label,options:[],unit,precision:0,min:0,max:600,integral:true,percentage:false}});
  const boolField=(label:string,value:boolean)=>({id:'2:1',value,text:value?'开':'关',writable:true,visible:true,live:true,gates:[],
    format:{kind:'boolean' as const,label,options:[],unit:'',precision:null,min:null,max:null,integral:false,percentage:false}});

  it('never lights up from online status alone',()=>{
    // 在线但没有真实运行状态：不点亮——在线不等于工作。
    expect(deviceCardWorking({...cooker,online:true},[])).toBe(false);
    expect(deviceCardWorking({...cooker,online:true},[{did:'cooker',text:'',fields:[]}])).toBe(false);
    // 非实时的旧读数也不算。
    const stale={...numberField('剩余时间',12,' 分钟'),live:false};
    expect(deviceCardWorking(cooker,[{did:'cooker',text:'烹饪中',fields:[stale]}])).toBe(false);
  });
  it('lights the cooker while cooking via remaining time, but not while keeping warm',()=>{
    const remaining=numberField('剩余时间',28,' 分钟');
    expect(deviceCardWorking(cooker,[{did:'cooker',text:'烹饪中',fields:[remaining]}])).toBe(true);
    expect(deviceCardWorking(cooker,[{did:'cooker',text:'保温中',fields:[remaining]}])).toBe(false);
    expect(deviceCardWorking(cooker,[{did:'cooker',text:'预约中',fields:[remaining]}])).toBe(false);
  });
  it('lights an explicit working state text even without a remaining-time field',()=>{
    const state={id:'2:2',value:'washing',text:'洗衣中',writable:false,visible:true,live:true,gates:[],
      format:{kind:'enum' as const,label:'洗衣状态',options:[{value:'washing',text:'洗衣中'}],unit:'',precision:null,min:null,max:null,integral:false,percentage:false}};
    expect(deviceCardWorking({...cooker,did:'washer'},[{did:'washer',text:'洗衣中',fields:[state]}])).toBe(true);
    expect(deviceCardWorking({...cooker,did:'washer'},[{did:'washer',text:'已完成',fields:[state]}])).toBe(false);
  });
  it('lights a device whose boolean switch reads on, and dims when off',()=>{
    expect(deviceCardWorking(device,[{did:'d',text:'开',fields:[boolField('开关',true)]}])).toBe(true);
    expect(deviceCardWorking(device,[{did:'d',text:'关',fields:[boolField('开关',false)]}])).toBe(false);
  });
});
