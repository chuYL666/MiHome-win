import './device-unavailable.css';
import type {Device} from '../types';
import {deviceArtwork} from './device-artwork';
import {deviceSurfaces} from './device-surfaces';
import {button,element} from './dom';

function fact(name:string,value:string):HTMLElement{
  return element('div','device-unavailable-fact',
    element('span','device-unavailable-key',name),
    element('span','device-unavailable-value',value));
}

/** 为什么这台设备只有基础信息。说法要具体到设备上，不能只说「暂不支持」——
 * 用户看到空白页时最需要知道的是「为什么」和「还能做什么」。
 * 技术原因优先于共享状态：共享只是来源，「蓝牙连不上」才是真正的限制。 */
export function unavailableNote(device:Device):string{
  const shared=device.sharedReadOnly?'这是别人共享给你的设备，':'';
  if(device.did.startsWith('blt.')||/^bluetooth\./.test(device.model))
    return `${shared}它是蓝牙设备，需要本机蓝牙并在设备附近才能连接，小米云不提供远程控制和状态回传。`;
  if(!device.specType)return `${shared}小米云没有返回它的功能描述，目前只能显示基础信息。`;
  if(device.sharedReadOnly)return '这是别人共享给你的设备，对方没有开放控制权限，所以只能查看基础信息。';
  return '这台设备的云端接口没有提供可读取的状态，暂时只能显示基础信息。';
}

export function deviceUnavailableContent(device:Device,artwork=()=>deviceArtwork(device,'',3,true),note?:string):HTMLElement{
  const product=element('div','category-product',artwork(),element('h1','',device.name));
  const image=product.querySelector('img');
  if(image)image.loading='eager';
  const state=element('span',`device-unavailable-state${device.online?' is-online':' is-offline'}`,device.online?'在线':'离线');
  const facts=element('div','device-unavailable-facts',
    element('div','device-unavailable-fact',
      element('span','device-unavailable-key','状态'),state),
    fact('房间',device.roomName||'未分配房间'),
    fact('型号',device.model));
  const card=element('div','native-card device-control-unit device-unavailable-card',
    element('p','',note??unavailableNote(device)));
  return element('div','device-controls-region device-unavailable-content',product,
    element('div','device-card-stack',facts,card));
}

export function deviceUnavailablePage(device:Device,back:()=>void,backLabel='返回家庭'):HTMLElement{
  const backButton=button('','page-icon-button',back,'back');
  backButton.setAttribute('aria-label',backLabel);
  const header=element('header','device-page-header',backButton,
    element('div','device-page-title',element('h2','',device.name)));
  const page=element('section','device-page page-unavailable',header,
    element('div','device-page-scroll',deviceUnavailableContent(device)));
  page.dataset.presentationTemplate='unavailable';
  page.tabIndex=-1;
  return deviceSurfaces(element('div','device-stage',page));
}
