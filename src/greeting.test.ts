import {expect,it} from 'vitest';
import {clockText,dateText,greetingWord} from './greeting';

const at=(hour:number,minute=0,second=0)=>new Date(2026,11,13,hour,minute,second);

it('greets by time of day and flips on the exact boundaries',()=>{
 expect(greetingWord(at(5,59))).toBe('半夜好');
 expect(greetingWord(at(6))).toBe('早上好');
 expect(greetingWord(at(10,59))).toBe('早上好');
 expect(greetingWord(at(11))).toBe('中午好');
 expect(greetingWord(at(12,59))).toBe('中午好');
 expect(greetingWord(at(13))).toBe('下午好');
 expect(greetingWord(at(16,8))).toBe('下午好');
 expect(greetingWord(at(17,59))).toBe('下午好');
 expect(greetingWord(at(18))).toBe('晚上好');
 expect(greetingWord(at(22,59))).toBe('晚上好');
 expect(greetingWord(at(23))).toBe('半夜好');
 expect(greetingWord(at(4,59))).toBe('半夜好');
});

it('prints the clock with zero padding down to seconds',()=>{
 expect(clockText(at(13,25,3))).toBe('13:25:03');
 expect(clockText(at(9,5,40))).toBe('09:05:40');
 expect(clockText(at(0,0,0))).toBe('00:00:00');
});

it('prints the date with the weekday name',()=>{
 // 2026-12-13 是星期日。
 expect(dateText(at(13))).toBe('2026年12月13日 星期日');
 expect(dateText(new Date(2027,0,1,8))).toBe('2027年1月1日 星期五');
});
