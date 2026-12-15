import {describe,expect,it} from 'vitest';
import {isMonitorTileCommand} from './monitor-tile';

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
});
