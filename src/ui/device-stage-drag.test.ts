import {describe,expect,it} from 'vitest';
import {dragLimits,floatingCard,type DragBox} from './device-stage-drag';

function box(left:number,top:number,width:number,height:number):DragBox{
 return {left,top,width,height,right:left+width,bottom:top+height};
}

describe('device page drag',()=>{
 it('lets a centered card travel until its edge meets the stage edge',()=>{
  // 800×900 的舞台里放 240×630 的卡片：左右各 280px、上下各 135px 的余量，扣掉 8px 边距。
  const limits=dragLimits(box(280,135,240,630),box(0,0,800,900));
  expect(limits).toEqual({minX:-272,maxX:272,minY:-127,maxY:127});
 });

 it('accounts for a card that already sits off centre',()=>{
  const limits=dragLimits(box(400,100,240,630),box(0,0,800,900));
  expect(limits.minX).toBe(-392);
  expect(limits.maxX).toBe(152);
  expect(limits.minY).toBe(-92);
  expect(limits.maxY).toBe(162);
 });

 it('pins a card that is wider than the stage instead of letting it drift',()=>{
  const limits=dragLimits(box(-100,0,1000,400),box(0,0,800,900));
  expect(limits.minX).toBe(0);
  expect(limits.maxX).toBe(0);
  // 竖直方向还能走到舞台底边以内。
  expect(limits.minY).toBe(8);
  expect(limits.maxY).toBe(492);
 });

 it('only treats a card as floating when the stage shows background around it',()=>{
  expect(floatingCard(box(280,135,240,630),box(0,0,800,900))).toBe(true);
  // 整页铺满（手机、监控墙格子）没有可移动的余地。
  expect(floatingCard(box(0,0,800,900),box(0,0,800,900))).toBe(false);
  // 只有上下留白时仍算浮起：至少还能上下挪。
  expect(floatingCard(box(0,100,800,600),box(0,0,800,900))).toBe(true);
 });
});
