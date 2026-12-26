const {contextBridge,ipcRenderer}=require('electron');
let layout;
function seen(value){
 if(Number.isSafeInteger(value?.layoutVersion))layout=value.layoutVersion;
 return value;
}
const edit=(channel,...args)=>ipcRenderer.invoke(channel,...args,...(layout===undefined?[]:[layout]));
contextBridge.exposeInMainWorld('hexHud',Object.freeze({
 bootstrap:async()=>{
  const before=layout,value=await ipcRenderer.invoke('hex-hud-bootstrap');
  return before===layout?seen(value):value;
 },
 pick:id=>edit('hex-hud-pick',id),
 dismissRecent:()=>edit('hex-hud-dismiss'),
 remove:id=>edit('hex-hud-remove',id),
 clear:()=>edit('hex-hud-clear'),
 regions:(rows,view)=>ipcRenderer.invoke('hex-hud-regions',rows,view),
 onUpdate:fn=>{const h=(_,v)=>fn(seen(v));ipcRenderer.on('hex-hud-update',h);return ()=>ipcRenderer.removeListener('hex-hud-update',h);},
}));
