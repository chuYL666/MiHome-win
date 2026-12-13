/** 首页右上角的问候语：按本机时间分三段，跨过边界时下一次 tick 自动换词。
 *  5:00–10:59 早上，11:00–17:59 中午，18:00–次日 4:59 晚上。 */
export function greetingWord(date=new Date()):string{
 const hour=date.getHours();
 if(hour>=5&&hour<11)return '早上好';
 if(hour>=11&&hour<18)return '中午好';
 return '晚上好';
}
const clockPad=(value:number)=>String(value).padStart(2,'0');
/** 时钟只到秒：13:25:03。 */
export function clockText(date=new Date()):string{
 return `${clockPad(date.getHours())}:${clockPad(date.getMinutes())}:${clockPad(date.getSeconds())}`;
}
const WEEKDAYS='日一二三四五六';
/** 日期行：2026年12月13日 星期日。 */
export function dateText(date=new Date()):string{
 return `${date.getFullYear()}年${date.getMonth()+1}月${date.getDate()}日 星期${WEEKDAYS[date.getDay()]}`;
}
