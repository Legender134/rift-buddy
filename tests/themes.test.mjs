import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {electronExecutable} from '../scripts/electron-runtime.mjs';
import {createServer} from 'node:http';
import measurement from './fixtures/theme-contrast.cjs';
import {THEMES,DEFAULT_THEME,normalizeTheme,themeVariables} from '../src/core/themes.mjs';
import {normalizePresentation,changePresentation} from '../src/core/presentation.mjs';
import {applyPresentation,themeDialog,updateThemeDialog} from '../src/presentation-view.mjs';

const luminance=color=>{const rgb=color.slice(1).match(/../g).map(n=>parseInt(n,16)/255).map(n=>n<=.04045?n/12.92:((n+.055)/1.055)**2.4);return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;};
const contrast=(a,b)=>{const values=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (values[0]+.05)/(values[1]+.05);};
test('all eighteen selectable themes have readable text and bounded color values',()=>{
 assert.equal(THEMES.filter(p=>p.group==='client').length,9);assert.equal(THEMES.filter(p=>p.group==='other').length,9);
 assert.equal(new Set(THEMES.map(p=>p.id)).size,18);
 for(const theme of THEMES){
  assert.equal(normalizeTheme(theme.id),theme.id);
  assert.ok(Object.values(themeVariables(theme.id)).every(color=>/^#[0-9a-f]{6}$/i.test(color)),theme.id);
  assert.ok(contrast(theme.ink,theme.bg)>=7,theme.id+' text');
  assert.ok(contrast(theme.muted,theme.panel)>=4.5,theme.id+' secondary text');
  assert.ok(contrast(theme.action||theme.accent,theme.actionBg)>=4.5,theme.id+' action');
 }
});
test('theme switching preserves font and module choices; invalid saved colors migrate safely',()=>{
 const p=normalizePresentation({theme:'iris',textScale:1.25,guideModules:['skills','purchase']});
 for(const theme of THEMES)assert.deepEqual(changePresentation(p,{field:'theme',value:theme.id}),{...p,theme:theme.id});
 for(const value of ['__proto__','url(https://example.test)',{},null,12]){
  assert.equal(normalizeTheme(value),DEFAULT_THEME);assert.throws(()=>changePresentation(p,{field:'theme',value}));
 }
 assert.equal(normalizePresentation({theme:'removed-color'}).theme,DEFAULT_THEME);
 assert.equal(changePresentation(p,{field:'reset'}).theme,p.theme,'Resetting font/modules must preserve the separately selected palette');
});
test('picker exposes all themes with one selected choice and keeps earlier colors available',()=>{
 const html=themeDialog({theme:'daylight'});
 assert.equal((html.match(/data-field="theme"/g)||[]).length,18);
 assert.equal((html.match(/aria-pressed="true"/g)||[]).length,1);
 assert.match(html,/<details class="theme-other" open>/);
 assert.ok(html.indexOf('经典海克斯')<html.indexOf('曜石'));
});

test('a transparent HUD receives the desktop palette and all text sizes without painting its canvas',t=>{
 const previous=globalThis.document;
 t.after(()=>{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;});
 for(const hud of [true,false]){
  const variables=new Map();
  const root={dataset:{},style:{setProperty:(key,value)=>variables.set(key,String(value))},classList:{contains:name=>hud&&name==='hud-window'}};
  globalThis.document={documentElement:root};
  for(const theme of ['hextech','daylight'])for(const textScale of [1,1.1,1.25]){
   applyPresentation({theme,textScale});
   assert.equal(root.dataset.theme,theme);
   assert.equal(variables.get('--rb-accent'),themeVariables(theme)['--rb-accent']);
   assert.equal(variables.get('--rb-ours'),themeVariables(theme)['--rb-ours']);
   assert.equal(variables.get('--text-scale'),String(textScale));
   assert.equal(root.style.colorScheme,hud?undefined:theme==='daylight'?'light':'dark');
  }
 }
});

test('light-dark switches settle palette transitions once without stopping motion or resampling a stable theme',t=>{
 const previous=globalThis.document,done=[];
 t.after(()=>{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;});
 const root={dataset:{},style:{setProperty(){}},classList:{contains:()=>false}};
 let reads=0;
 const transition=(transitionProperty,playState='running')=>({transitionProperty,playState,finish:()=>done.push(transitionProperty)});
 globalThis.document={documentElement:root,getAnimations(){
  reads++;
  return [transition('color'),transition('background-color'),transition('transform'),transition('opacity'),
   transition('border-left-color','paused'),transition(undefined)];
 }};
 applyPresentation({theme:'hextech'});applyPresentation({theme:'hextech',textScale:1.1});
 assert.equal(reads,0);
 applyPresentation({theme:'daylight'});
 assert.deepEqual(done,['color','background-color']);
 applyPresentation({theme:'daylight'});assert.equal(reads,1);
 applyPresentation({theme:'hextech'});assert.equal(reads,2);
});

test('all nine standalone entries load the shared surface locally and both scrollbar palettes reach 3:1',async()=>{
 const source=name=>readFile(new URL('../src/'+name,import.meta.url),'utf8');
 for(const name of ['guide','skill','jungle','hex-hud','hex-micro','hex-scan','hex-tooltip','peek','postgame']){
  const html=await source(name+'.html');
  assert.match(html,/<html\b[^>]*class="hud-window"/,name);
  assert.match(html,/<link\b[^>]*href="\.\/hud-base\.css"/,name);
 }
 for(const name of ['tokens.css','themes.css']){
  const css=await source(name);
  const color=part=>css.match(new RegExp('--rb-scrollbar-'+part+':\\s*(#[0-9a-f]{6})','i'))[1];
  assert.ok(contrast(color('thumb'),color('track'))>=3,name);
 }
});

test('the postgame scoring disclosure exceeds 5.2:1 over even a white game frame',async()=>{
 const tokens=await readFile(new URL('../src/tokens.css',import.meta.url),'utf8');
 const css=await readFile(new URL('../src/postgame.css',import.meta.url),'utf8');
 assert.match(css,/\.postgame-footer\s*\{[^}]*background:\s*var\(--hud-header\)/);
 assert.match(css,/\.postgame-footer-hint\s*\{[^}]*color:\s*var\(--hud-muted\)[^}]*var\(--fs-meta\)/);
 const foreground=tokens.match(/--hud-muted:\s*(#[\da-f]{6})/i)[1];
 const background=tokens.match(/--hud-header:\s*rgb\((\d+) (\d+) (\d+) \/ (\d+)%\)/);
 const alpha=Number(background[4])/100;
 const brightest='#'+background.slice(1,4).map(channel=>Math.ceil(Number(channel)*alpha+255*(1-alpha)).toString(16).padStart(2,'0')).join('');
 assert.ok(contrast(foreground,brightest)>=5.2);
});

function themeFixture({empty=false}={}){
 const document={body:{tagName:'BODY'},activeElement:null};document.activeElement=document.body;
 const node=(tagName,dataset={})=>({tagName,dataset,isConnected:true,focus(){document.activeElement=this;}});
 let buttons=[],details=null,summary=null,content=null,html='';
 const root={contains:element=>!!element&&(buttons.includes(element)||element===summary),
  querySelector:selector=>selector===':focus'?root.contains(document.activeElement)?document.activeElement:null:selector==='.theme-other'?details:selector==='.theme-other > summary'?summary:selector==='.drawer-content'?content:null,
  querySelectorAll:selector=>selector==='button'?buttons:selector==='[data-value]'?buttons.filter(button=>button.dataset.value!==undefined):[],
  set innerHTML(value){
   if(root.contains(document.activeElement))document.activeElement=document.body;
   for(const button of buttons)button.isConnected=false;if(summary)summary.isConnected=false;html=value;
   buttons=[...value.matchAll(/<button\b[^>]*>/g)].map(([tag])=>node('BUTTON',Object.fromEntries([...tag.matchAll(/data-([a-z]+)="([^"]*)"/g)].map(([,key,value])=>[key,value]))));
   details={open:/<details class="theme-other" open>/.test(value)};summary=node('SUMMARY');content={scrollTop:0};
  },get innerHTML(){return html;}};
 if(!empty)root.innerHTML=themeDialog({theme:DEFAULT_THEME});
 return {document,root,get details(){return details;},get close(){return buttons.find(button=>button.dataset.action==='close');},get summary(){return summary;},external:node('INPUT'),option:id=>buttons.find(button=>button.dataset.value===id),
  update(value){const previous=globalThis.document;globalThis.document=document;try{updateThemeDialog(root,value);}finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}}};
}
for(const open of [false,true])for(const target of ['close','summary'])test(`theme refresh keeps ${open?'expanded':'collapsed'} other choices and ${target} focus`,()=>{
 const f=themeFixture();f.details.open=open;f[target].focus();const before=f[target];f.update({theme:DEFAULT_THEME,textScale:1.25});
 assert.equal(before.isConnected,false);assert.equal(f.details.open,open);assert.equal(f.document.activeElement,f[target]);
});
test('theme refresh preserves an outside focus target while keeping the disclosure choice',()=>{
 const f=themeFixture();f.details.open=true;f.external.focus();f.update({theme:DEFAULT_THEME,textScale:1.1});
 assert.equal(f.document.activeElement,f.external);assert.equal(f.details.open,true);
});
test('choosing a theme retains its option focus while a first opening still expands a selected other theme',()=>{
 const other=THEMES.find(theme=>theme.group==='other').id,f=themeFixture();f.details.open=true;f.option(other).focus();f.update({theme:other});
 assert.equal(f.document.activeElement,f.option(other));assert.equal(f.details.open,true);
 const first=themeFixture({empty:true});first.external.focus();first.update({theme:other});assert.equal(first.details.open,true);assert.equal(first.document.activeElement,first.external);
});

// A restricted Windows host can reject Electron before it creates a renderer.
// Run the identical DOM measurement in local Chromium only for that startup error.
async function chromiumContrast(profile){
 const script='const rows=await '+measurement()+'; document.body.textContent=JSON.stringify(rows);';
 const types={'.html':'text/html','.mjs':'text/javascript','.css':'text/css','.json':'application/json'};
 const server=createServer(async(req,res)=>{
  try{
   const name=new URL(req.url,'http://127.0.0.1').pathname.slice(1),type=types[path.extname(name)];
   if(!type||!/^src\/[\w./-]+$/.test(name)||name.includes('..'))throw Error();
   const body=name==='src/app.mjs'?script:await readFile(name);
   res.writeHead(200,{'Content-Type':type+'; charset=utf-8','Content-Security-Policy':"img-src 'self' data:"});
   res.end(body);
  }catch{res.writeHead(404);res.end();}
 });
 await new Promise((resolve,reject)=>server.on('error',reject).listen(0,'127.0.0.1',resolve));
 try{
  const chrome=path.join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe');
  const {stdout}=await promisify(execFile)(chrome,['--headless','--disable-gpu','--in-process-gpu','--no-default-browser-check',
   '--no-sandbox','--dump-dom','--virtual-time-budget=5000',
   '--no-first-run','--disable-sync','--disable-background-networking','--disable-component-update','--no-proxy-server',
   '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir='+path.join(profile,'chromium'),
   'http://127.0.0.1:'+server.address().port+'/src/index.html'],{windowsHide:true,timeout:30000});
  return JSON.parse(stdout.match(/<body[^>]*>(\[.*\])<\/body>/)?.[1]||'');
 }finally{server.close();server.closeAllConnections();}
}

test('RB-09 expanded duo economy text has sufficient contrast on its computed background',async t=>{
 const profile=await mkdtemp(path.join(tmpdir(),'rb-theme-'));
 t.after(()=>rm(profile,{recursive:true,force:true,maxRetries:4}));
 let rows;
 try{
  const {stdout}=await promisify(execFile)(electronExecutable(),[path.resolve('tests/fixtures/theme-contrast.cjs'),profile],{windowsHide:true,timeout:30000});
  rows=JSON.parse(stdout.trim());
 }catch(error){
  if(process.env.RIFT_BUDDY_ISOLATED_CHROMIUM!=='1'||process.platform!=='win32'||
     !error.stderr?.includes('install_dir_access.cc')||!error.stderr.includes('AppContainer'))throw error;
  t.diagnostic('Electron AppContainer startup blocked. Checking the same DOM and computed styles in local Chromium.');
  rows=await chromiumContrast(profile);
 }
 assert.deepEqual(rows.map(([id])=>id),THEMES.map(theme=>theme.id));
 const hex=rgb=>{
  assert.match(rgb,/^rgb\(\d+, \d+, \d+\)$/);
  return '#'+rgb.match(/\d+/g).map(n=>Number(n).toString(16).padStart(2,'0')).join('');
 };
 for(const [id,foreground,background] of rows){
  const ratio=contrast(hex(foreground),hex(background));
  assert.ok(ratio>=4.5,`${id} ${hex(foreground)} on ${hex(background)} = ${ratio.toFixed(2)}:1`);
 }
});

test('RB-09 component foregrounds stay readable on their actual palette surfaces',async()=>{
 const css=async file=>readFile(new URL('../src/'+file,import.meta.url),'utf8');
 const [draft,ref,preview,disclosure,tokens,themeCss]=await Promise.all(['draft.css','reference.css','presentation.css','ui-disclosure.css','tokens.css','themes.css'].map(css));
 const properties=(css,selector)=>[...css.matchAll(/([^{}]+)\{([^{}]+)\}/g)].filter(m=>m[1].trim().split(',').includes(selector)).map(m=>m[2]).join(';');
 for(const [sheet,selector,bg,fg] of [
  [draft,'.combo-row h3','raised','ink'],[draft,'.combo-source','panel','muted'],[draft,'.combo-count','panel','muted'],
  [preview,'.presentation-preview','raised','ink'],[preview,'.presentation-note','panel','muted'],
  [ref,'.ability-prose','bg','ink'],[ref,'.ability-metrics dt','bg','muted'],[ref,'.ability-metrics dd','bg','ink'],
  [ref,'.patch-change-table th','panel','muted'],[ref,'.patch-change-table td','panel','ink'],[ref,'.patch-change-table td:last-child','panel','ink'],
  [ref,'.patch-direction.buff','panel','success'],[ref,'.patch-direction.nerf','panel','danger'],[disclosure,'.ui-disclosure>summary:hover','panel','ink']
 ]){
  assert.ok(properties(sheet,selector).includes('color:var(--rb-'+fg+')'),selector);
  for(const theme of THEMES){
   const vars=themeVariables(theme.id),danger=(theme.scheme==='light'?themeCss:tokens).match(/--rb-danger:\s*(#[\da-f]{6})/i)[1];
   const ratio=contrast(fg==='danger'?danger:vars['--rb-'+fg],vars['--rb-'+bg]);
   assert.ok(ratio>=4.5,theme.id+' '+selector+' '+ratio);
  }
 }
 for(const [sheet,selector] of [[draft,'.combo-row'],[preview,'.presentation-preview']])assert.match(properties(sheet,selector),/background:var\(--rb-raised\)/);
 assert.match(properties(ref,'.patch-change-table'),/background:var\(--rb-panel\)/);
 assert.doesNotMatch(disclosure,/@media[^\n]*summary:hover/);
});
