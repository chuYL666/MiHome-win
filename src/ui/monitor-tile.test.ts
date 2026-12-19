import {describe,expect,it} from 'vitest';
import {isMonitorTileCommand,showsLocalTag} from './monitor-tile';

describe('monitor tile command routing',()=>{
 it('routes zoom through the tile monitor_command path even without a detail dialog',()=>{
  expect(isMonitorTileCommand('zoom',false)).toBe(true);
  expect(isMonitorTileCommand('zoom',true)).toBe(true);
 });
 it('routes borrowed listen and talk through the detail connection',()=>{
  expect(isMonitorTileCommand('listen',false)).toBe(true);
  expect(isMonitorTileCommand('talk',false)).toBe(true);
  expect(isMonitorTileCommand('listen',true)).toBe(false);
  expect(isMonitorTileCommand('talk',true)).toBe(false);
 });
 it('keeps tile quality, recording, pan-tilt and zoom routing intact',()=>{
  expect(isMonitorTileCommand('quality',true)).toBe(true);
  expect(isMonitorTileCommand('record',true)).toBe(true);
  expect(isMonitorTileCommand('ptz',false)).toBe(true);
  expect(isMonitorTileCommand('ptz',true)).toBe(true);
 });

 it('shows the LAN tag only for a live local-route stream',()=>{
  expect(showsLocalTag('local','live','live')).toBe(true);
  expect(showsLocalTag('local','connecting','live')).toBe(true);
  expect(showsLocalTag('relay','live','live')).toBe(false);
  expect(showsLocalTag('punch','live','live')).toBe(false);
  expect(showsLocalTag(undefined,'live','live')).toBe(false);
  expect(showsLocalTag(null,'live','live')).toBe(false);
 });
 it('hides the LAN tag when the stream is not on the local network',()=>{
  expect(showsLocalTag('local','offline','live')).toBe(false);
  expect(showsLocalTag('local','error','live')).toBe(false);
  expect(showsLocalTag('local','closed','live')).toBe(false);
  expect(showsLocalTag('local','live','cloud')).toBe(false);
 });
});
