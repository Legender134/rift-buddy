// Use Chromium's cascade, including nested surfaces and the real app layers.
function measurement(){
 const {combinationDialog}=require('../../src/draft-library-view.mjs');
 const html=combinationDialog(require('../../data/game.json'),{kind:'duos',style:'all',query:'寒冰'},[]);
 return `(async()=>{
  const {applyPresentation}=await import('./presentation-view.mjs'),{THEMES}=await import('./core/themes.mjs');
  const root=document.getElementById('overlay-root');
  root.innerHTML=${JSON.stringify(html)};
  const text=root.querySelector('.combo-row details .duo-play p.duo-economy');
  text.closest('details').querySelector('summary').click();
  if(!text.getClientRects().length)throw Error('Expanded economy instructions are hidden');
  return THEMES.map(({id})=>{
   applyPresentation({theme:id});
   const {color,backgroundColor}=getComputedStyle(text);
   return [id,color,backgroundColor];
  });
 })()`;
}
module.exports=measurement;
if(process.versions.electron){
 const {app,BrowserWindow,session}=require('electron');
 const path=require('node:path');
 app.setPath('userData',process.argv[2]);
 app.whenReady().then(async()=>{
  session.defaultSession.webRequest.onBeforeRequest(({url},done)=>done({cancel:/^https?:/.test(url)||url.endsWith('/src/app.mjs')}));
  const win=new BrowserWindow({show:false,webPreferences:{sandbox:true}});
  await win.loadFile(path.resolve('src/index.html'));
  const rows=await win.webContents.executeJavaScript(measurement());
  console.log(JSON.stringify(rows));
  app.quit();
 }).catch(error=>{console.error(error);app.exit(1);});
}
