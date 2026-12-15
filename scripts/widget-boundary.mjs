const FORBIDDEN=/\/(?:src\/(?:main(?:-entry)?|ui\/history-engine)\.(?:ts|js)|node_modules\/(?:echarts|zrender)\/)/;
const LAZY_ONLY=/\/node_modules\/mpegts\.js\//;
export function checkWidgetDependencies(entry,getInfo){
 const seen=new Set(),pending=[{id:entry,dynamic:false}];
 while(pending.length){
  const{id,dynamic}=pending.pop();const key=`${id}|${dynamic?1:0}`;if(seen.has(key))continue;seen.add(key);const file=id.replaceAll('\\','/');
  // Monitor cards need the camera player; mpegts.js may only be reached through its lazy dynamic import so the desktop host stays light until a stream plays.
  if(FORBIDDEN.test(file)||(LAZY_ONLY.test(file)&&!dynamic))throw Error(`Desktop widget loads a forbidden heavyweight module: ${file}`);
  const info=getInfo(id);if(!info)continue;
  for(const next of info.importedIds)pending.push({id:next,dynamic});
  for(const next of info.dynamicallyImportedIds)pending.push({id:next,dynamic:true});
 }
 return seen.size;
}
export function widgetBoundary(){return{name:'lightweight-widget-boundary',generateBundle(){const entry=[...this.getModuleIds()].find(id=>id.replaceAll('\\','/').endsWith('/src/widget.ts'));if(!entry)this.error('Desktop widget entry is missing');checkWidgetDependencies(entry,id=>this.getModuleInfo(id));}};}
