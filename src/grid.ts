/** 电网用电（南方电网 / 国家电网）的数据模型与纯函数：卡片只读这里算出来的汇总。 */

export interface GridDaily{date:string;kwh:number;temperature?:number|null}
export interface GridBill{month:string;amount?:number|null;kwh?:number|null}

/** 一个缴费户号在本地保存下来的数据（与 Rust 端 utility.rs 的视图一致）。 */
export interface GridAccount{
 id:string;
 provider:'csg'|'sgcc'|string;
 phone:string;
 accountNo:string;
 address:string;
 userName:string;
 balance?:number|null;
 arrears?:number|null;
 updatedAt?:number|null;
 lastError?:string|null;
 daily:GridDaily[];
 bills:GridBill[];
}

export interface UtilityState{accounts:GridAccount[]}

export interface GridSummary{
 /** 最近一天（不晚于今天）的用电记录。 */
 latest?:GridDaily;
 /** 主数字的说明：今日用电 / 昨日用电 / 12/20 用电。 */
 headlineLabel:string;
 /** 本月每天的用电之和；本月还没有数据时为 null。 */
 monthKwh:number|null;
 balance:number|null;
 arrears:number|null;
 /** 近 14 天的逐日用电，按日期升序。 */
 days:{date:string;value:number}[];
}

function pad(value:number):string{return String(value).padStart(2,'0');}

/** 本地时区的 YYYY-MM-DD（后端返回的日期也是本地日期）。 */
export function dateKey(date=new Date()):string{
 return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}`;
}

function shiftDays(date:Date,days:number):Date{
 const copy=new Date(date.getFullYear(),date.getMonth(),date.getDate());
 copy.setDate(copy.getDate()+days);
 return copy;
}

function valid(value:unknown):value is number{return typeof value==='number'&&Number.isFinite(value);}

/** 卡片汇总：最近一天、本月累计、近 14 天柱状图与余额。 */
export function gridSummary(account:GridAccount|undefined,now=new Date()):GridSummary{
 const empty:GridSummary={headlineLabel:'暂无记录',monthKwh:null,balance:null,arrears:null,days:[]};
 if(!account)return empty;
 const today=dateKey(now),yesterday=dateKey(shiftDays(now,-1));
 const month=today.slice(0,7);
 const rows=[...(account.daily??[])]
  .filter(row=>typeof row.date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(row.date)&&valid(row.kwh))
  .filter(row=>row.date<=today)
  .sort((first,second)=>first.date.localeCompare(second.date));
 const latest=rows[rows.length-1];
 let headlineLabel='暂无记录';
 if(latest){
  if(latest.date===today)headlineLabel='今日用电';
  else if(latest.date===yesterday)headlineLabel='昨日用电';
  else{
   const [,m,d]=latest.date.split('-');
   headlineLabel=`${Number(m)}/${Number(d)} 用电`;
  }
 }
 let monthKwh:number|null=null;
 for(const row of rows){
  if(!row.date.startsWith(month))continue;
  monthKwh=(monthKwh??0)+row.kwh;
 }
 const days=rows.slice(-14).map(row=>({date:row.date,value:row.kwh}));
 return {
  latest,
  headlineLabel,
  monthKwh:monthKwh===null?null:Math.round(monthKwh*100)/100,
  balance:valid(account.balance)?account.balance:null,
  arrears:valid(account.arrears)?account.arrears:null,
  days,
 };
}

export function formatKwh(value:number|null|undefined):string{
 if(!valid(value))return '--';
 if(value>=100)return value.toFixed(0);
 if(value>=10)return value.toFixed(1);
 return value.toFixed(2);
}

export function formatMoney(value:number|null|undefined):string{
 if(!valid(value))return '--';
 return value.toFixed(2);
}

/** 户号选择器里的名字：先用户名，没有就用地址，再没有就用户号尾四位。 */
export function accountLabel(account:GridAccount):string{
 const name=(account.userName||'').trim();
 if(name)return name;
 const address=(account.address||'').trim();
 if(address)return address.length>16?`${address.slice(0,16)}…`:address;
 const tail=(account.accountNo||'').slice(-4);
 return tail?`户号尾号 ${tail}`:'未命名户号';
}

export function providerName(provider:string):string{
 return provider==='sgcc'?'国家电网':'南方电网';
}

/** 按 id 找户号；存的 id 不在了（被移除）就退回第一个。 */
export function pickAccount(accounts:readonly GridAccount[],id:string|undefined):GridAccount|undefined{
 return accounts.find(account=>account.id===id)??accounts[0];
}