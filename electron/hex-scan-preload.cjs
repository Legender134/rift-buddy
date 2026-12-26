const {contextBridge,ipcRenderer}=require('electron');
// The diagnostic window is click-through except for this bounded close button.
function showDiagnosticClose(value){
 if(typeof document==='undefined'||!document.body)return value;
 let button=document.getElementById('diagnostic-close');
 if(!value?.diagnosticOnly){button?.remove();return value;}
 if(!button){
  button=document.createElement('button');
  button.id='diagnostic-close';button.textContent='关闭诊断';
  Object.assign(button.style,{position:'fixed',right:'4px',top:'4px',width:'80px',height:'28px',
   zIndex:'10',pointerEvents:'auto',background:'#152334',color:'#fff',border:'1px solid #83abcb',borderRadius:'6px'});
  button.addEventListener('click',()=>ipcRenderer.invoke('hex-scan-close').catch(()=>{}));
  document.body.append(button);
 }
 return value;
}
contextBridge.exposeInMainWorld('hexScan',Object.freeze({
 bootstrap:async()=>showDiagnosticClose(await ipcRenderer.invoke('hex-scan-bootstrap')),
 pick:(id,layoutVersion)=>ipcRenderer.invoke('hex-scan-pick',id,layoutVersion),
 regions:(rows,view)=>ipcRenderer.invoke('hex-scan-regions',rows,view),
 override:(slot,id,offerRevision)=>ipcRenderer.invoke('hex-scan-override',{slot,id,offerRevision}),
 rescan:()=>ipcRenderer.invoke('hex-scan-rescan'),
 close:()=>ipcRenderer.invoke('hex-scan-close'),
 onUpdate:handler=>{const listener=(_,value)=>handler(showDiagnosticClose(value));ipcRenderer.on('hex-scan-update',listener);return()=>ipcRenderer.removeListener('hex-scan-update',listener);},
}));
