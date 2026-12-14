import profiles from './camera-profiles.json';
/** Shared with Rust; only models whose original storage adapters were inspected. */
export function cloudDoorbellProfile(model:string){return profiles.cloudDoorbells.find(p=>p.models.includes(model));}
export function cameraCardProfile(model:string){return profiles.sd.find(p=>p.models.includes(model));}
export function cameraMediaProfile(model:string){return profiles.media.find(p=>p.family==='miss'&&!p.minimumFirmware&&p.models.includes(model));}
/** 与 Rust 侧 `camera::profiles::care` 同口径：看家助手读的是账号云端事件列表，
 *  只要摄像头有可用的媒体档案就提供入口；`care` 字段只标记已逐一核实缩略图的机型。
 *  之前前端只看 `care`，导致双摄（isa.camera.hlmax）在设备页能用看家助手，
 *  看板铃铛和气泡通知却不认它。 */
export function cameraCareSupported(model:string){
 return profiles.media.some(p=>p.family==='miss'&&p.models.includes(model)&&(p.care||p.minimumFirmware==null));
}
/** Declared lens count: a dual camera fills two cells in the monitor wall. */
export function cameraLensCount(model:string):number{
 const lenses=(cameraMediaProfile(model) as {lenses?:readonly unknown[]}|undefined)?.lenses;
 return Array.isArray(lenses)?Math.max(1,lenses.length):1;
}
