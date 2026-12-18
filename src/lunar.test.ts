import {expect,it} from 'vitest';
import {lunarText,lunarYearText,solarToLunar} from './lunar';

// 锚点取自 lunar-javascript（1900–2100 全量逐日比对一致）。
const cases:readonly [number,number,number,string,string,string][]=[
  [2026,12,18,'丙午','马','冬月初十'],
  [2024,2,10,'甲辰','龙','正月初一'],
  [2025,1,29,'乙巳','蛇','正月初一'],
  [2023,3,22,'癸卯','兔','闰二月初一'],
  [2023,4,20,'癸卯','兔','三月初一'],
  [2000,1,1,'己卯','兔','冬月廿五'],
  [1949,10,1,'己丑','牛','八月初十'],
  [2100,12,31,'庚申','猴','腊月初一'],
];

it('converts solar dates into lunar dates',()=>{
  for(const [year,month,day,ganzhi,animal,text] of cases){
    const lunar=solarToLunar(new Date(year,month-1,day));
    expect(lunar,`${year}-${month}-${day}`).not.toBeNull();
    expect(lunar!.ganzhi).toBe(ganzhi);
    expect(lunar!.animal).toBe(animal);
    expect(lunar!.monthName+lunar!.dayName).toBe(text);
  }
});

it('formats the greeting bar sentences',()=>{
  expect(lunarText(new Date(2026,11,18))).toBe('农历冬月初十');
  expect(lunarYearText(new Date(2026,11,18))).toBe('丙午年 · 马年');
  expect(lunarText(new Date(2023,2,22))).toBe('农历闰二月初一');
});

it('returns nothing outside the supported range',()=>{
  expect(solarToLunar(new Date(1899,11,31))).toBeNull();
  expect(solarToLunar(new Date(2101,0,1))).toBeNull();
  expect(lunarText(new Date(1899,11,31))).toBe('');
});
