/** 首页右上角的问候语：按本机时间分五段，跨过边界时下一次 tick 自动换词。
 *  6:00–10:59 早上，11:00–12:59 中午，13:00–17:59 下午，18:00–22:59 晚上，23:00–次日 5:59 半夜。 */
export function greetingWord(date=new Date()):string{
 const hour=date.getHours();
 if(hour>=6&&hour<11)return '早上好';
 if(hour>=11&&hour<13)return '中午好';
 if(hour>=13&&hour<18)return '下午好';
 if(hour>=18&&hour<23)return '晚上好';
 return '半夜好';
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
