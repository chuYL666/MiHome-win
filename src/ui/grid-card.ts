import {element} from './dom';
import {api} from '../api';
import {icon} from '../icons';
import {dropdownSelect} from './dropdown';
import {sparkline} from './sparkline';
import {
 accountLabel,formatKwh,formatMoney,gridSummary,pickAccount,providerName,
 type UtilityState,
} from '../grid';
import './grid-card.css';

/** 卡片需要的后端能力；默认走 Tauri 命令，自测时可以换成假实现。 */
export interface GridService{
 sendCode(phone:string):Promise<void>;
 login(phone:string,code:string):Promise<UtilityState>;
 loginSgcc(account:string,password:string):Promise<UtilityState>;
 remove(id:string):Promise<UtilityState>;
}

const defaultService:GridService={
 sendCode:async phone=>{await api.utilityCsgSendCode(phone);},
 login:(phone,code)=>api.utilityCsgLogin(phone,code),
 loginSgcc:(account,password)=>api.utilitySgccLogin(account,password),
 remove:async id=>api.utilityRemoveAccount(id),
};

const LAST_PROVIDER_KEY='mijia.desktop.grid-provider.v1';

export interface GridCardOptions{
 selectedId?:string;
 onSelect?:(id:string)=>void;
 onChanged?:(state:UtilityState)=>void;
 /** 「立即刷新」：交给看板统一去拉（会顺带刷新设备与云端历史）。 */
 onRefresh?:()=>void;
 service?:GridService;
}

function errorText(error:unknown):string{
 if(error&&typeof error==='object'&&'message' in error&&typeof (error as {message:unknown}).message==='string')return (error as {message:string}).message;
 if(error instanceof Error)return error.message;
 return '操作失败，请稍后重试';
}

function clockText(at:number|null|undefined):string{
 if(!at)return '';
 const date=new Date(at*1000);
 return `${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')} 更新`;
}

/** 近 14 天逐日用电：与看板其他卡片同一套趋势曲线（面积渐变 + 悬停读数），纵轴从 0 起。 */
function dailyCurve(days:{date:string;value:number}[]):HTMLElement{
 const samples=days.map(day=>({value:Math.round(day.value*100)/100,at:new Date(`${day.date}T12:00:00`).getTime()}));
 return sparkline(samples,' kWh',true,days.length?'再攒一天就能看到趋势':'暂无每日用电记录');
}

/** 看板「电网」卡片：一个缴费户号今日/本月/余额 + 近 14 天柱状图 + 每日明细。 */
export function gridCard(state:UtilityState|undefined,options:GridCardOptions={}):HTMLElement{
 const card=element('article','dashboard-card dashboard-grid');
 card.dataset.metric='grid';
 const service=options.service??defaultService;
 let selectedId=options.selectedId;
 let expanded=false;

 const paint=()=>{
  card.replaceChildren();
  const accounts=state?.accounts??[];
  const account=pickAccount(accounts,selectedId);
  if(account)selectedId=account.id;
  const summary=gridSummary(account);
  const head=element('header','dashboard-card-head dashboard-grid-head');
  const lead=element('div','dashboard-grid-lead',element('span','dashboard-card-label','电网'));
  if(accounts.length>1){
   const picker=dropdownSelect({
    label:'电网户号',
    className:'dashboard-grid-source',
    value:account?.id,
    options:accounts.map(item=>({value:item.id,label:`${accountLabel(item)} · 尾号${item.accountNo.slice(-4)}`})),
    change:next=>{selectedId=next;options.onSelect?.(next);paint();},
   });
   picker.title='切换要看的缴费户号';
   lead.append(picker);
  }else if(account){
   lead.append(element('span','dashboard-card-source',accountLabel(account)));
  }
  head.append(lead);
  if(state&&accounts.length){
   const when=element('span','dashboard-card-when',account?.lastError?'读取失败':clockText(account?.updatedAt)||'尚未更新');
   head.append(when);
   const manage=element('button','dashboard-grid-manage','管理');
   manage.type='button';
   manage.title='添加或移除电网账号';
   manage.dataset.focusKey='dashboard-grid-manage';
   manage.addEventListener('click',()=>openGridDialog(state,options,service));
   head.append(manage);
  }
  card.append(head);

  if(!state){
   card.append(element('p','dashboard-grid-placeholder','读取电网账号…'));
   return;
  }
  if(!account){
   const empty=element('div','dashboard-grid-empty');
   empty.append(
    element('p','dashboard-grid-empty-text','接入南方电网 / 国家电网，按天统计每个户号的用电量'),
   );
   const add=element('button','dashboard-grid-add','添加电网账号');
   add.type='button';
   add.dataset.focusKey='dashboard-grid-add';
   add.addEventListener('click',()=>openGridDialog(state,options,service));
   empty.append(add);
   card.append(empty);
   return;
  }

  card.append(element('p','dashboard-card-value',
   element('strong','',summary.latest?formatKwh(summary.latest.kwh):'--'),
   element('span','dashboard-card-unit',summary.latest?`kWh ${summary.headlineLabel}`:'暂无记录')));
  const parts:string[]=[];
  if(summary.monthKwh!==null)parts.push(`本月 ${formatKwh(summary.monthKwh)} kWh`);
  if(summary.balance!==null)parts.push(`余额 ¥${formatMoney(summary.balance)}`);
  if(summary.arrears!==null&&summary.arrears>0)parts.push(`欠费 ¥${formatMoney(summary.arrears)}`);
  parts.push(`${providerName(account.provider)} · 尾号${account.accountNo.slice(-4)}`);
  card.append(element('p','dashboard-energy-sub',parts.join(' · ')));

  if(account.lastError){
   const warn=element('div','dashboard-grid-warning');
   warn.append(element('span','dashboard-grid-warning-text',account.lastError));
   if(options.onRefresh){
    const retry=element('button','dashboard-grid-retry','重试');
    retry.type='button';
    retry.addEventListener('click',()=>options.onRefresh?.());
    warn.append(retry);
   }
   card.append(warn);
  }

  card.append(dailyCurve(summary.days));

  if(summary.days.length){
   const toggle=element('button','dashboard-grid-days-toggle',expanded?'收起每日明细':'每日明细');
   toggle.type='button';
   toggle.setAttribute('aria-expanded',String(expanded));
   toggle.addEventListener('click',()=>{expanded=!expanded;paint();});
   card.append(toggle);
   if(expanded){
    const rows=element('div','dashboard-grid-days');
    const byDate=new Map((account.daily??[]).map(row=>[row.date,row]));
    for(const day of [...summary.days].reverse()){
     const row=element('div','dashboard-grid-day');
     const temperature=byDate.get(day.date)?.temperature;
     row.append(
      element('span','dashboard-grid-day-date',day.date),
      element('span','dashboard-grid-day-value',`${formatKwh(day.value)} kWh`),
      element('span','dashboard-grid-day-temp',typeof temperature==='number'?`${temperature.toFixed(1)}°C`:''),
     );
     rows.append(row);
    }
    card.append(rows);
   }
  }
 };
 paint();
 return card;
}

/** 添加/管理电网账号弹窗：南网在线短信验证码登录，登录后自动保存该手机号下全部户号。 */
export function openGridDialog(state:UtilityState,options:GridCardOptions={},service:GridService=defaultService):()=>void{
 document.querySelector('.grid-dialog-overlay')?.remove();
 const overlay=element('div','grid-dialog-overlay');
 overlay.setAttribute('role','presentation');
 const dialog=element('section','grid-dialog');
 dialog.setAttribute('role','dialog');
 dialog.setAttribute('aria-modal','true');
 dialog.setAttribute('aria-label','电网账号');
 overlay.append(dialog);

 let accounts=state.accounts??[];
 let provider:'csg'|'sgcc'='csg';
 try{const saved=localStorage.getItem(LAST_PROVIDER_KEY);if(saved==='sgcc'||saved==='csg')provider=saved;}catch{/* 存不下就默认南网 */}
 let countdown=0;
 let timer:number|undefined;
 let busy=false;
 // 切换页签或重绘表单时保留已经输入的账号/手机号，但不留密码。
 let phoneValue='',codeValue='',accountValue='';

 const close=()=>{
  if(timer!==undefined)clearInterval(timer);
  timer=undefined;
  overlay.remove();
  document.removeEventListener('keydown',onKey);
 };
 const onKey=(event:KeyboardEvent)=>{
  if(event.key==='Escape'&&!busy){event.stopPropagation();close();}
 };
 document.addEventListener('keydown',onKey);

 const paint=()=>{
  dialog.replaceChildren();
  const head=element('header','grid-dialog-head',element('h3','grid-dialog-title','电网账号'));
  const closeButton=element('button','grid-dialog-close',icon('close'));
  closeButton.type='button';
  closeButton.setAttribute('aria-label','关闭');
  closeButton.addEventListener('click',()=>{if(!busy)close();});
  head.append(closeButton);
  dialog.append(head);

  const body=element('div','grid-dialog-body');

  if(accounts.length){
   const list=element('div','grid-dialog-accounts');
   list.append(element('span','grid-dialog-section-label','已添加的户号'));
   for(const account of accounts){
    const row=element('div','grid-dialog-account');
    row.append(
     element('div','grid-dialog-account-main',
      element('span','grid-dialog-account-name',`${accountLabel(account)} · 尾号${account.accountNo.slice(-4)}`),
      element('span','grid-dialog-account-sub',`${providerName(account.provider)} · ${account.phone}`)),
    );
    const remove=element('button','grid-dialog-remove','移除');
    remove.type='button';
    remove.dataset.focusKey=`grid-remove-${account.id}`;
    remove.addEventListener('click',()=>{
     if(busy)return;
     busy=true;
     void service.remove(account.id).then(next=>{
      busy=false;
      accounts=next.accounts??[];
      state=next;
      options.onChanged?.(next);
      paint();
     }).catch(error=>{
      busy=false;
      paintError(errorText(error));
     });
    });
    row.append(remove);
    list.append(row);
   }
   body.append(list);
  }

  const error=element('p','grid-dialog-error');
  error.setAttribute('role','alert');
  const paintError=(message:string)=>{error.textContent=message;};

  const tabs=element('div','grid-dialog-tabs');
  tabs.setAttribute('role','tablist');
  const tabCsg=element('button',`grid-dialog-tab${provider==='csg'?' is-active':''}`,'南方电网（南网在线）');
  tabCsg.type='button';tabCsg.setAttribute('role','tab');tabCsg.setAttribute('aria-selected',String(provider==='csg'));
  const tabSgcc=element('button',`grid-dialog-tab${provider==='sgcc'?' is-active':''}`,'国家电网（网上国网）');
  tabSgcc.type='button';tabSgcc.setAttribute('role','tab');tabSgcc.setAttribute('aria-selected',String(provider==='sgcc'));
  const pick=(next:'csg'|'sgcc')=>{
   if(busy||provider===next)return;
   provider=next;
   try{localStorage.setItem(LAST_PROVIDER_KEY,provider);}catch{/* 存不下也不影响这次切换 */}
   paint();
  };
  tabCsg.addEventListener('click',()=>pick('csg'));
  tabSgcc.addEventListener('click',()=>pick('sgcc'));
  tabs.append(tabCsg,tabSgcc);
  body.append(tabs);

  const form=element('form','grid-form');
  const footer=element('div','grid-dialog-footer');
  const cancel=element('button','grid-dialog-cancel','关闭');
  cancel.type='button';
  cancel.addEventListener('click',()=>{if(!busy)close();});
  const submit=element('button','grid-dialog-submit','登录并添加');
  submit.type='submit';

  if(provider==='csg'){
   const phoneLabel=element('label','grid-field',element('span','grid-field-label','手机号'));
   const phoneInput=element('input','grid-input');
   phoneInput.type='tel';
   phoneInput.inputMode='numeric';
   phoneInput.maxLength=11;
   phoneInput.placeholder='南网在线绑定的手机号';
   phoneInput.autocomplete='tel';
   phoneInput.value=phoneValue;
   phoneInput.addEventListener('input',()=>{phoneValue=phoneInput.value;});
   phoneLabel.append(phoneInput);

   const codeLabel=element('label','grid-field',element('span','grid-field-label','短信验证码'));
   const codeRow=element('div','grid-code-row');
   const codeInput=element('input','grid-input grid-code-input');
   codeInput.type='text';
   codeInput.inputMode='numeric';
   codeInput.maxLength=6;
   codeInput.placeholder='6 位验证码';
   codeInput.autocomplete='one-time-code';
   codeInput.value=codeValue;
   codeInput.addEventListener('input',()=>{codeValue=codeInput.value;});
   const sendButton=element('button','grid-send-code',countdown>0?`${countdown}s 后重发`:'获取验证码');
   sendButton.type='button';
   sendButton.disabled=countdown>0||busy;
   codeRow.append(codeInput,sendButton);
   codeLabel.append(codeRow);
   const hint=element('p','grid-dialog-hint','验证码会发到你的手机。登录成功后自动读取该手机号下绑定的全部缴费户号，之后每天自动更新用电量，不用再验证。');

   sendButton.addEventListener('click',()=>{
    const phone=phoneInput.value.trim();
    if(!/^\d{6,11}$/.test(phone)){paintError('请先填写正确的手机号');phoneInput.focus();return;}
    paintError('');
    sendButton.disabled=true;sendButton.textContent='发送中…';
    void service.sendCode(phone).then(()=>{
     countdown=60;
     sendButton.textContent=`${countdown}s 后重发`;
     if(timer!==undefined)clearInterval(timer);
     timer=window.setInterval(()=>{
      countdown-=1;
      if(countdown<=0){
       if(timer!==undefined)clearInterval(timer);
       timer=undefined;
       sendButton.disabled=busy;
       sendButton.textContent='获取验证码';
      }else sendButton.textContent=`${countdown}s 后重发`;
     },1000);
     codeInput.focus();
    }).catch(problem=>{
     sendButton.disabled=false;sendButton.textContent='获取验证码';
     paintError(errorText(problem));
    });
   });

   form.append(phoneLabel,codeLabel,hint,error);
   footer.append(cancel,submit);
   form.append(footer);
   form.addEventListener('submit',event=>{
    event.preventDefault();
    if(busy)return;
    const phone=phoneInput.value.trim(),code=codeInput.value.trim();
    if(!/^\d{6,11}$/.test(phone)){paintError('请先填写正确的手机号');phoneInput.focus();return;}
    if(!/^\d{4,8}$/.test(code)){paintError('请填写短信验证码');codeInput.focus();return;}
    busy=true;submit.disabled=true;submit.textContent='登录中…';cancel.disabled=true;
    paintError('正在登录并拉取户号与逐日用电，稍等几秒…');
    void service.login(phone,code).then(next=>{
     busy=false;
     accounts=next.accounts??[];
     state=next;
     codeValue='';
     options.onChanged?.(next);
     paint();
     const done=element('p','grid-dialog-done',`已添加 ${accounts.length} 个户号，用电数据正在看板卡片里显示。`);
     dialog.querySelector('.grid-dialog-body')?.prepend(done);
    }).catch(problem=>{
     busy=false;submit.disabled=false;submit.textContent='登录并添加';cancel.disabled=false;
     paintError(errorText(problem));
    });
   });
  }else{
   const accountLabelEl=element('label','grid-field',element('span','grid-field-label','国网账号'));
   const accountInput=element('input','grid-input');
   accountInput.type='text';
   accountInput.placeholder='网上国网登录手机号 / 账号';
   accountInput.autocomplete='username';
   accountInput.value=accountValue;
   accountInput.addEventListener('input',()=>{accountValue=accountInput.value;});
   accountLabelEl.append(accountInput);

   const passwordLabelEl=element('label','grid-field',element('span','grid-field-label','密码'));
   const passwordInput=element('input','grid-input');
   passwordInput.type='password';
   passwordInput.placeholder='网上国网登录密码';
   passwordInput.autocomplete='current-password';
   passwordLabelEl.append(passwordInput);

   const hint=element('p','grid-dialog-hint','用「网上国网」的账号密码登录，密码只用于这次登录校验、不会保存。登录成功后自动读取该账号下绑定的全部户号与逐日用电；国网每天尝试次数有限，密码错误或遇到安全验证请稍后再试。');

   form.append(accountLabelEl,passwordLabelEl,hint,error);
   footer.append(cancel,submit);
   form.append(footer);
   form.addEventListener('submit',event=>{
    event.preventDefault();
    if(busy)return;
    const account=accountInput.value.trim(),password=passwordInput.value;
    if(!account){paintError('请先填写国网账号');accountInput.focus();return;}
    if(!password){paintError('请先填写国网密码');passwordInput.focus();return;}
    busy=true;submit.disabled=true;submit.textContent='登录中…';cancel.disabled=true;
    paintError('正在登录国网并拉取户号与逐日用电，可能要十几秒…');
    void service.loginSgcc(account,password).then(next=>{
     busy=false;
     accounts=next.accounts??[];
     state=next;
     passwordInput.value='';
     options.onChanged?.(next);
     paint();
     const done=element('p','grid-dialog-done',`已添加 ${accounts.length} 个户号，用电数据正在看板卡片里显示。`);
     dialog.querySelector('.grid-dialog-body')?.prepend(done);
    }).catch(problem=>{
     busy=false;submit.disabled=false;submit.textContent='登录并添加';cancel.disabled=false;
     paintError(errorText(problem));
    });
   });
  }
  body.append(form);
  dialog.append(body);
 };

 paint();
 overlay.addEventListener('pointerdown',event=>{if(event.target===overlay&&!busy)close();});
 document.body.append(overlay);
 dialog.querySelector<HTMLInputElement>('.grid-input')?.focus();
 return close;
}

/** 把后端失败提示成卡片上的一行字，仅供外部在刷新失败时调用。 */
export function gridErrorText(error:unknown):string{return errorText(error);}