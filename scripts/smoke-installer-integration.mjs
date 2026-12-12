import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawn,execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {once} from 'node:events';
import assert from 'node:assert/strict';
import {installerScript} from './installer-script.mjs';
import {payloadManifest,installManifestText,INSTALL_MANIFEST,deltaPayload} from './installer-payload.mjs';
const baseline=process.argv.includes('--baseline'),preflightOnly=process.argv.includes('--preflight-only'),hardInterrupt=process.argv.includes('--hard-interrupt'),sandboxFixture=process.argv.includes('--sandbox-fixture'),root=await fs.mkdtemp(path.resolve('.local/installer-integration-')),cases=[];
const selectedCase=process.argv.find(arg=>arg.startsWith('--case='))?.slice('--case='.length);
if(sandboxFixture&&baseline)throw Error('Isolated registry fixtures require the current lifecycle');
const compiler=process.env.RIFT_BUDDY_MAKENSIS||path.resolve('.local/tooling/nsis-3.12/makensis.exe');
const run=async(file,args,options={})=>{const child=spawn(file,args,{windowsHide:true,stdio:['ignore','pipe','pipe'],...options});let output='';child.stdout?.on('data',chunk=>output+=chunk);child.stderr?.on('data',chunk=>output+=chunk);const [code]=await once(child,'exit');if(code!==0)throw Error(file+' failed ('+code+')\n'+output);return output;};
let generate=installerScript,source=await fs.readFile('scripts/installer-lifecycle.ps1','utf8');
if(baseline){
 const ref='a3c7c2a577236db536380f1c3bbf568f8a9fe678',file=path.join(root,'baseline-generator.mjs');
 await fs.writeFile(file,execFileSync('git',['show',ref+':scripts/installer-script.mjs']));generate=(await import(pathToFileURL(file).href)).installerScript;
 source=execFileSync('git',['show',ref+':scripts/installer-lifecycle.ps1'],{encoding:'utf8'});
}
// Resolve test-only injection anchors on both Git LF and Windows CRLF checkouts.
const sourceSha256=crypto.createHash('sha256').update(source).digest('hex');
source=source.replaceAll('\r\n','\n');
const helper=path.join(root,'fixture.ps1');
const helperSource=String.raw`
param([string]$Mode,[string]$Id,[string]$Hint)
$ErrorActionPreference='Stop'
$env:PSModulePath=Join-Path $PSHOME 'Modules'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding $false
if($Id -cnotmatch '^RiftBuddy-Fixture-[a-f0-9]{10}$'){throw 'Not an isolated fixture identity'}
$Registry=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser,[Microsoft.Win32.RegistryView]::Registry32)
$Paths=@(('Software\'+$Id),('Software\Microsoft\Windows\CurrentVersion\Uninstall\'+$Id))
$Links=@((Join-Path ([Environment]::GetFolderPath('Desktop')) ($Id+'.lnk')),(Join-Path ([Environment]::GetFolderPath('StartMenu')) ('Programs\'+$Id+'\开黑搭子.lnk')),(Join-Path ([Environment]::GetFolderPath('StartMenu')) ('Programs\'+$Id+'\卸载.lnk')))
$Shell=New-Object -ComObject WScript.Shell
try {
 if($Mode -eq 'Seed'){
  $Key=$Registry.CreateSubKey($Paths[0]);try{$Key.SetValue('InstallDir',$Hint,[Microsoft.Win32.RegistryValueKind]::ExpandString);$Key.SetValue('FixtureNote','keep player preferences',[Microsoft.Win32.RegistryValueKind]::String)}finally{$Key.Dispose()}
  $Key=$Registry.OpenSubKey($Paths[1],$true);if($Key){try{$Key.DeleteValue('NoRepair',$false);$Key.SetValue('DisplayIcon','%USERPROFILE%\fixture.ico',[Microsoft.Win32.RegistryValueKind]::ExpandString);$Key.SetValue('CustomBinary',[byte[]]@(1,2,3),[Microsoft.Win32.RegistryValueKind]::Binary);$Key.SetValue('CustomNames',[string[]]@('raw','%APPDATA%'),[Microsoft.Win32.RegistryValueKind]::MultiString);$Key.SetValue('PSPlayerNote','keep raw value',[Microsoft.Win32.RegistryValueKind]::String)}finally{$Key.Dispose()}}
  $Link=$Shell.CreateShortcut($Links[0]);try{$Link.TargetPath=Join-Path $Hint '开黑搭子.exe';$Link.Arguments='--fixture-old';$Link.WorkingDirectory=$Hint;$Link.Save()}finally{$null=[Runtime.InteropServices.Marshal]::FinalReleaseComObject($Link)}
 }elseif($Mode -eq 'ForeignLink'){
  $Link=$Shell.CreateShortcut($Links[0]);try{$Link.TargetPath=$Hint;$Link.Save()}finally{$null=[Runtime.InteropServices.Marshal]::FinalReleaseComObject($Link)}
 }elseif($Mode -eq 'SeedNested'){
  $Key=$Registry.CreateSubKey($Paths[1]+'\FixtureRecovery');try{$Key.SetValue('Keep','nested player fixture',[Microsoft.Win32.RegistryValueKind]::String)}finally{$Key.Dispose()}
 }elseif($Mode -eq 'Clear'){
  foreach($KeyPath in $Paths){$Registry.DeleteSubKeyTree($KeyPath,$false)}
  foreach($File in $Links){if(Test-Path -LiteralPath $File -PathType Leaf){Remove-Item -LiteralPath $File -Force}}
  $Folder=Split-Path -Parent $Links[1];if((Test-Path -LiteralPath $Folder) -and !(Get-ChildItem -LiteralPath $Folder -Force)){Remove-Item -LiteralPath $Folder}
 }elseif($Mode -eq 'Snapshot'){
  $Keys=@();foreach($KeyPath in $Paths){$Key=$Registry.OpenSubKey($KeyPath);try{$Values=@();$Children=@();if($Key){foreach($Name in $Key.GetValueNames()|Sort-Object){$Values+=@{name=$Name;kind=$Key.GetValueKind($Name).ToString();value=$Key.GetValue($Name,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)}};foreach($Name in $Key.GetSubKeyNames()|Sort-Object){$Child=$Key.OpenSubKey($Name);try{$Children+=@{name=$Name;keep=$Child.GetValue('Keep')}}finally{$Child.Dispose()}}};$Keys+=@{path=$KeyPath;exists=($null -ne $Key);values=$Values;children=$Children}}finally{if($Key){$Key.Dispose()}}}
  $Files=@();foreach($File in $Links){$Exists=Test-Path -LiteralPath $File -PathType Leaf;$Info=@{path=$File;exists=$Exists};if($Exists){$Link=$Shell.CreateShortcut($File);try{$Info.hash=(Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash;$Info.target=$Link.TargetPath;$Info.directory=$Link.WorkingDirectory}finally{$null=[Runtime.InteropServices.Marshal]::FinalReleaseComObject($Link)}};$Files+=$Info}
  @{keys=$Keys;links=$Files}|ConvertTo-Json -Depth 20 -Compress
 }else{throw 'Unknown fixture action'}
}finally{$Registry.Dispose();$null=[Runtime.InteropServices.Marshal]::FinalReleaseComObject($Shell)}
`;
const bom=Buffer.from([0xef,0xbb,0xbf]),fixtureRegistry=sandboxFixture?await fs.readFile('tests/fixtures/installer-registry.ps1','utf8'):'';
const writePowerShell=(file,script)=>fs.writeFile(file,Buffer.concat([bom,Buffer.from(script)]));
await writePowerShell(helper,helperSource);
const inspect=async(c,mode='Snapshot',hint='')=>{const output=await run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',c.helper||helper,'-Mode',mode,'-Id',c.id,'-Hint',hint]);return mode==='Snapshot'?JSON.parse(output):null;};
const psLiteral=value=>"'"+value.replaceAll("'","''")+"'";
const stopInstalled='function StopInstalled([string]$Root,$OwnedFiles){';
const controlledStop='if($StopOnly -and !$StandaloneUninstall){';
function isolateIntegration(text,c){
 const registry='[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser,[Microsoft.Win32.RegistryView]::Registry32)';
 const marker="$ErrorActionPreference='Stop'";
 assert.ok(text.includes(registry)&&text.includes(marker));
 return text.replace(marker,marker+'\n'+fixtureRegistry)
  .replace(registry,'[FixtureRegistry]::new('+psLiteral(c.registry)+')')
  .replaceAll("[Environment]::GetFolderPath('Desktop')",psLiteral(c.desktop))
  .replaceAll("[Environment]::GetFolderPath('StartMenu')",psLiteral(c.startMenu));
}
function isolateLifecycle(text,c){
 assert.ok(text.includes(stopInstalled)&&text.includes(controlledStop+'StopInstalled $Target;exit 0}'));
 const uninstallCleanup=String.raw`
  $FixtureRegistry=[FixtureRegistry]::new(REGISTRY)
  $FixtureRegistry.DeleteSubKey('Software\Microsoft\Windows\CurrentVersion\Uninstall\'+$RegistryId,$false)
  $FixtureKey=$FixtureRegistry.OpenSubKey('Software\'+$RegistryId,$true)
  if($FixtureKey){$FixtureKey.DeleteValue('InstallDir',$false);if(!$FixtureKey.ValueCount){$FixtureRegistry.DeleteSubKey('Software\'+$RegistryId,$false)}}
  foreach($FixtureLink in @('LINK0','LINK1','LINK2')){[IO.File]::Delete($FixtureLink)}
 `.replace('REGISTRY',psLiteral(c.registry)).replace("'LINK0'",psLiteral(path.join(c.desktop,c.id+'.lnk'))).replace("'LINK1'",psLiteral(path.join(c.startMenu,'Programs',c.id,'开黑搭子.lnk'))).replace("'LINK2'",psLiteral(path.join(c.startMenu,'Programs',c.id,'卸载.lnk')));
 return isolateIntegration(text,c).replace(stopInstalled,stopInstalled+'\n return')
  .replace(controlledStop+'StopInstalled $Target;exit 0}',controlledStop+uninstallCleanup+'\n exit 0}')
  .replace("  $ActualChild=Get-CimInstance Win32_Process -Filter ('ProcessId='+$PID)\n  $Launcher=Get-CimInstance Win32_Process -Filter ('ProcessId='+$ActualChild.ParentProcessId)","  $Launcher=@{ParentProcessId=$env:RIFT_BUDDY_FIXTURE_JOB_OWNER;ExecutablePath=$SavedUninstaller}")
  .replace('return [RiftBuddyInstallerJob]::Run($Executable,$Root)','$env:RIFT_BUDDY_FIXTURE_JOB_OWNER=$PID;return [RiftBuddyInstallerJob]::Run($Executable,$Root)')
  .replace('Get-CimInstance Win32_Process|Where-Object {$_.ExecutablePath -ieq $Executable}','Get-Process|Where-Object {$_.Path -ieq $Executable}');
}
const exists=file=>fs.stat(file).then(()=>true,()=>false),hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
async function bundle(version){const directory=path.join(root,version);await fs.mkdir(path.join(directory,'resources'),{recursive:true});await fs.writeFile(path.join(directory,'开黑搭子.exe'),Buffer.alloc(2048,version.endsWith('0')?65:66));await fs.writeFile(path.join(directory,'resources/app.asar'),version);await fs.writeFile(path.join(directory,version.endsWith('0')?'retired.txt':'added.txt'),version);const manifest=await payloadManifest(directory,version);await fs.writeFile(path.join(directory,INSTALL_MANIFEST),installManifestText(manifest));return {directory,manifest};}
const old=await bundle('98.1.0'),next=await bundle('98.1.1');
function faultSource(kind,c){
 if(!kind||baseline||kind==='nested')return source;
 if(kind.startsWith('kill-')){
  const signal=path.join(c.root,'paused.json');
  const pause="[IO.File]::WriteAllText("+psLiteral(signal)+",($PID.ToString()));Start-Sleep -Seconds 120";
  if(kind==='kill-during-staging'){
   const anchor='try{$Input.CopyTo($Output,262144);$Output.Flush($true)}';
   assert.ok(source.includes(anchor));
   return source.replace(anchor,"try{if($Pending -like '*.staged-*\\working.tmp'){$Output.WriteByte([byte]$Input.ReadByte());$Output.Flush($true);"+pause+"};$Input.CopyTo($Output,262144);$Output.Flush($true)}");
  }
  if(kind==='kill-during-old-uninstaller'){
   const anchor='return [RiftBuddyInstallerJob]::Run($Executable,$Root)';
   assert.ok(source.includes(anchor));
   return source.replace(anchor,"[IO.File]::WriteAllText("+psLiteral(signal)+",($PID.ToString()));"+anchor);
  }
  if(kind==='kill-old-child'){
   const anchor=controlledStop;
   assert.ok(source.includes(anchor));
   const marker=psLiteral(path.join(c.root,'uninstall-child.json'));
   // Only the first StopOnly pauses. After recovery this old uninstaller can
   // run again normally, including cleanup in the fixture's finalizer.
   const insertion='if(![IO.File]::Exists('+marker+')){[IO.File]::WriteAllText('+marker+',($PID.ToString()));Start-Sleep -Seconds 120}';
   c.pauseOldUninstaller=insertion;
   return sandboxFixture?source:source.replace(anchor,anchor+insertion);
  }
  if(kind==='kill-on-identical-conflict'){
   const anchor='   PublishFile $From $Destination $Row';
   assert.ok(source.includes(anchor));
   return source.replace(anchor,
    "if($Row.name -eq 'resources/app.asar'){ChildDirectories $Destination;[IO.File]::Copy($From,$Destination)}\n"+
    'try{PublishFile $From $Destination $Row}catch{'+pause+';throw}');
  }
  const anchors={
   'kill-after-uninstall':"  SaveTransaction $Transaction 'Publishing'",
   'kill-during-copy':'   PublishFile $From $Destination $Row',
   'kill-before-uninstaller':"  if($Row.name -eq '卸载开黑搭子.exe'){",
   'kill-registration':"   if($Row.name -eq 'DisplayVersion'){",
   'kill-after-commit':"  SaveTransaction $Transaction 'Committed'"
  };
  const anchor=anchors[kind];
  assert.ok(anchor&&source.includes(anchor),kind+' must inject an actual interruption point');
  if(kind==='kill-after-commit'||kind==='kill-before-uninstaller'||kind==='kill-registration')return source.replace(anchor,anchor+(kind==='kill-registration'?pause+';':'\n  '+pause));
  return source.replace(anchor,(kind==='kill-during-copy'?' if($Published -eq 1){'+pause+'}':' '+pause)+'\n'+anchor);
 }
 if(kind==='backup-existing'){const anchor="$Backup=CheckedRoot ($Old+'.rollback-'+$Id)";assert.ok(source.includes(anchor));return source.replace(anchor,"$Backup=CheckedRoot "+psLiteral(path.join(c.root,'existing-backup')));}
 if(kind.startsWith('backup-')){
  const anchor='function DurableCopy([string]$From,[string]$Destination,[string]$Pending,$Row,[switch]$Replace){',folder=kind==='backup-files'?'files':'shortcuts';
  assert.ok(source.includes(anchor));
  return source.replace(anchor,anchor+"\n if($Destination -like '*.rollback-*\\"+folder+"\\*'){throw 'Synthetic backup failure'}");
 }
 if(kind==='shortcut'){
  const anchor=' VerifyFile $Destination $Row\n}\nfunction MatchesPublishedFile(';
  assert.ok(source.includes(anchor));
  return source.replace(anchor," VerifyFile $Destination $Row\n if($Row.name.StartsWith('next-shortcuts/')){throw 'Synthetic shortcut failure'}\n}\nfunction MatchesPublishedFile(");
 }
 const start=source.indexOf('function WriteRegistration('),end=source.indexOf('\nfunction RestoreRegistration(',start);assert.ok(start>0&&end>start);
 const anchor='$Key.SetValue($Row.name,$Row.value,$Row.kind);CheckRegistryValue $Key $Row',part=source.slice(start,end);assert.ok(part.includes(anchor));
 let result=source.slice(0,start)+part.replace(anchor,"$Key.SetValue($Row.name,$Row.value,$Row.kind);if($Row.name -eq 'DisplayVersion'){throw 'Synthetic registration failure'};CheckRegistryValue $Key $Row")+source.slice(end);
 if(kind==='recovery')result=result.replace('function RestoreRegistration($Snapshot){',"function RestoreRegistration($Snapshot){\n if($Snapshot.path -eq $UninstallKey){throw 'Synthetic registration recovery failure'}");
 return result;
}
async function compile(c,bundle,kind='',base=null){
 const name=path.join(c.root,(bundle===old?'old':'next')+(kind?'-'+kind:'')),lifecycle=name+'.ps1',output=name+'.exe';let text=faultSource(kind,c);
 if(kind==='nested'||kind.startsWith('backup-')){assert.ok(text.includes(stopInstalled));text=text.replace(stopInstalled,stopInstalled+"\n [IO.File]::WriteAllText('"+path.join(c.root,'stop-called.txt').replaceAll("'","''")+"','STOP')");}
 if(sandboxFixture){
  text=isolateLifecycle(text,c);
  assert.ok(text.includes('RIFT_BUDDY_FIXTURE_JOB_OWNER=$PID')&&text.includes('ParentProcessId=$env:RIFT_BUDDY_FIXTURE_JOB_OWNER'),'the isolated process lookup must replace both command sites');
  assert.ok(text.includes('$FixtureRegistry.DeleteSubKey('),'missing isolated uninstall integration');
  if(kind==='kill-old-child')text=text.replace(controlledStop,controlledStop+c.pauseOldUninstaller);
 }
 await writePowerShell(lifecycle,text);
 let script=generate({version:bundle.manifest.version,directory:bundle.directory,output,icon:path.resolve('assets/icon.ico'),files:bundle.manifest.files.map(f=>f.name).concat(INSTALL_MANIFEST),lifecycle,registryId:c.id,shortcutName:c.id,transactionStateRoot:c.stateRoot,diagnosticFile:name+'.log',...(base?{baseManifest:path.join(base.directory,INSTALL_MANIFEST),payloadFiles:deltaPayload(base.manifest,bundle.manifest).changed.map(f=>f.name).concat(INSTALL_MANIFEST)}:{})});
 if(baseline&&kind){assert.ok(script.includes('  IfErrors 0 +5'));script=script.replace('  IfErrors 0 +5','  SetErrors\n  IfErrors 0 +5');}
 if(sandboxFixture){
  const readReg='  ReadRegStr $PreviousInstallDir HKCU "Software\\'+c.id+'" "InstallDir"';
  assert.ok(script.includes(readReg));
  const escape=value=>value.replaceAll('$','$$');
  script=script.replace(readReg,'  IfFileExists "'+escape(path.join(c.a,'resources','app.asar'))+'" 0 +2\n  StrCpy $PreviousInstallDir "'+escape(c.a)+'"')
   .replace(/^InstallDir .*$/m,'InstallDir "'+escape(c.a)+'"')
   .replace(/^InstallDirRegKey .*\n/m,'')
   // The PowerShell double handles controlled cleanup, including the
   // integration state that would otherwise be changed by NSIS.
   .replace(/^  (?:DeleteReg\w+|Delete "\$(?:DESKTOP|SMPROGRAMS)\\|RMDir "\$SMPROGRAMS\\).*\n/gm,'');
 }
 await fs.writeFile(name+'.nsi',script);await run(compiler,['/NOCONFIG','/INPUTCHARSET','UTF8',name+'.nsi']);return {output,log:name+'.log'};
}
const install=async(pkg,target)=>run(pkg.output,['/S','/NOFAILUREUI','/D='+target],{windowsVerbatimArguments:true});
async function copiedUninstaller(c,target){
 const file=path.join(c.root,'standalone-uninstaller.exe');
 await fs.copyFile(path.join(target,'卸载开黑搭子.exe'),file);
 return installDir=>run(file,['/S','_?='+installDir],{windowsVerbatimArguments:true});
}
async function createCase(name){
 const folder=path.join(root,name);await fs.mkdir(folder);
 const c={name,root:folder,stateRoot:path.join(folder,'installer-state'),id:'RiftBuddy-Fixture-'+crypto.randomBytes(5).toString('hex'),a:path.join(folder,'old app'),b:path.join(folder,'new app')};
 if(sandboxFixture){
  Object.assign(c,{registry:path.join(folder,'registry.xml'),desktop:path.join(folder,'Desktop'),startMenu:path.join(folder,'StartMenu'),helper:path.join(folder,'fixture.ps1')});
  await fs.mkdir(c.desktop);await fs.mkdir(c.startMenu);
  await writePowerShell(c.helper,isolateIntegration(helperSource,c));
 }
 cases.push(c);return c;
}
async function checkPayload(target,bundle){for(const row of bundle.manifest.files)assert.equal(hash(await fs.readFile(path.join(target,row.name))),row.sha256);}
async function noNewPayload(target){for(const name of [...next.manifest.files.map(row=>row.name),INSTALL_MANIFEST,'卸载开黑搭子.exe'])assert.equal(await exists(path.join(target,name)),false,'Failed installation retained '+name);}
async function waitForFile(file,finished=()=>false){
 for(let n=0;n<1500;n++){
  if(finished())return;
  const value=await fs.readFile(file,'utf8').catch(error=>{if(error.code!=='ENOENT')throw error;});
  if(value)return value;
  await new Promise(resolve=>setTimeout(resolve,100));
 }
 throw Error('No hard-interruption checkpoint at '+file);
}
async function hardCase(name,phase,{delta=false,migrate=false,interference='',concurrent=false,chooseNewDir=false}={}){
 if(selectedCase&&name!==selectedCase)return;
 const c=await createCase(name),target=migrate?c.b:c.a;
 const childInterruption=phase==='kill-during-old-uninstaller';
 await install(await compile(c,old,childInterruption?'kill-old-child':''),c.a);
 await inspect(c,'Seed',c.a);
 const before=await inspect(c),note=path.join(c.a,'unrelated.txt'),prefs=path.join(c.root,'user-settings.json');
 await fs.writeFile(note,'keep unrelated install file');
 await fs.writeFile(prefs,'{"favorites":["Ashe"]}');
 const paused=await compile(c,next,phase,delta?old:null),retry=await compile(c,next,'',delta?old:null);
 let finished=false;
 const alreadyRunning=install(paused,target).then(()=>false,()=>true).finally(()=>{finished=true;});
 const signal=path.join(c.root,'paused.json');
 const pid=Number(await Promise.race([waitForFile(signal,()=>finished),alreadyRunning.then(async()=>{
  throw Error('Installation exited before '+phase+' in '+c.root+' '+await fs.readFile(paused.log,'utf16le').catch(()=>''));
 })]));
 assert.ok(Number.isSafeInteger(pid)&&pid>0&&pid!==process.pid);
 const oldChildPid=childInterruption?Number(await waitForFile(path.join(c.root,'uninstall-child.json'))):0;
 if(childInterruption)await assert.rejects(run(path.join(c.a,'卸载开黑搭子.exe'),['/S','_?='+c.a],{windowsVerbatimArguments:true}));
 if(concurrent){
  await assert.rejects(install(retry,target));
  assert.match(await fs.readFile(retry.log,'utf16le'),/another installation already owns/i);
 }
 // Node maps SIGKILL to TerminateProcess on Windows. The lifecycle catch/finally
 // blocks cannot execute. The NSIS parent reports the terminated child's status.
 process.kill(pid,'SIGKILL');
 assert.equal(await alreadyRunning,true);
 if(childInterruption){
  assert.ok(Number.isSafeInteger(oldChildPid)&&oldChildPid>0&&oldChildPid!==pid&&oldChildPid!==process.pid);
  assert.throws(()=>process.kill(oldChildPid,0),{code:'ESRCH'},'The job must terminate the old uninstaller helper');
 }
 const journal=path.join(c.stateRoot,c.id,'transaction.json');
 const interrupted=JSON.parse(await fs.readFile(journal,'utf8'));
 assert.equal(interrupted.target,target);
 assert.equal(interrupted.old,c.a);
 if(phase==='kill-after-commit'){
  assert.equal(interrupted.phase,'Committed');
  await checkPayload(target,next);
 }else{
  assert.notEqual(interrupted.phase,'Committed');
  if(phase==='kill-after-uninstall')assert.equal(await exists(path.join(c.a,'resources/app.asar')),false);
  if(phase==='kill-before-uninstaller'){
   await checkPayload(target,next);
   assert.equal(await fs.readFile(path.join(target,INSTALL_MANIFEST),'utf8'),installManifestText(next.manifest));
   assert.equal(await exists(path.join(target,'卸载开黑搭子.exe')),false);
  }
  if(phase==='kill-registration'){
   const partial=await inspect(c);
   assert.equal(partial.keys[1].values.find(row=>row.name==='DisplayVersion').value,next.manifest.version);
   assert.equal(partial.keys[1].values.some(row=>row.name==='UninstallString'),false);
  }
  if(phase==='kill-during-staging'){
   assert.equal(interrupted.phase,'Preparing');
   assert.equal((await fs.stat(path.join(interrupted.publishRoot,'working.tmp'))).size,1);
   await checkPayload(c.a,old);
  }
 }
 if(interference){
  const changed=interference==='backup'?path.join(interrupted.backup,'files','resources/app.asar'):path.join(target,'resources/app.asar');
  const staged=path.join(interrupted.publishRoot,'resources/app.asar');
  const identical=interference.startsWith('identical');
  const detached=path.join(c.root,'detached-app.asar');
  if(interference==='identical-replaced'){
   assert.equal(await exists(staged),false);
   await fs.rename(changed,detached);
   await fs.copyFile(detached,changed);
   assert.notEqual((await fs.stat(detached,{bigint:true})).ino,(await fs.stat(changed,{bigint:true})).ino);
  }
  if(interference==='identical'){
   assert.equal(await fs.readFile(staged,'utf8'),next.manifest.version);
  }
  if(identical){
   assert.equal(await fs.readFile(changed,'utf8'),next.manifest.version);
   assert.match(interrupted.publishFiles.find(row=>row.name==='resources/app.asar').identity,/^[a-f0-9]{48}$/);
  }else{
   await fs.mkdir(path.dirname(changed),{recursive:true});await fs.writeFile(changed,'unowned damage');
  }
  await assert.rejects(install(retry,target));
  assert.equal(await fs.readFile(changed,'utf8'),identical?next.manifest.version:'unowned damage');
  assert.equal(await exists(journal),true);
  assert.equal(await exists(interrupted.backup),true);
  if(identical){
   const preserved=interference==='identical'?staged:detached;
   assert.equal(await fs.readFile(preserved,'utf8'),next.manifest.version);
   assert.equal(await fs.readFile(path.join(target,'added.txt'),'utf8'),next.manifest.version);
   assert.match(await fs.readFile(retry.log,'utf16le'),/Unknown target file conflict/);
  }
 }else{
  // A deliberately invalid fresh payload forces normal preflight to reject after
  // recovery. This exposes the restored old integration before retrying a valid package.
  if(phase==='kill-registration'||phase==='kill-after-uninstall'){
   const broken=path.join(c.root,'invalid stage');await fs.mkdir(broken);
   await assert.rejects(run('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',paused.output.replace(/\.exe$/,'.ps1'),'-InstallDir',target,'-StagedDir',broken,'-RegistryId',c.id,'-ShortcutName',c.id,'-TransactionStateRoot',c.stateRoot]));
   await checkPayload(c.a,old);
   assert.deepEqual(await inspect(c),before);
  }
  const selected=chooseNewDir?c.a:target;
  if(migrate&&phase==='kill-before-uninstaller'&&!chooseNewDir)await run(retry.output,['/S','/NOFAILUREUI'],{windowsVerbatimArguments:true});
  else await install(retry,selected);
  await checkPayload(selected,next);
  if(chooseNewDir)await noNewPayload(target);
  assert.equal(await exists(journal),false);
  assert.equal(await exists(interrupted.backup),false);
  const after=await inspect(c);
  assert.equal(after.keys[0].values.find(v=>v.name==='InstallDir').value,selected);
  assert.equal(after.keys[1].values.find(v=>v.name==='DisplayVersion').value,next.manifest.version);
  for(const [index,link] of after.links.entries())assert.equal(link.target,path.join(selected,index===2?'卸载开黑搭子.exe':'开黑搭子.exe'));
 }
 assert.equal(await fs.readFile(note,'utf8'),'keep unrelated install file');
 assert.equal(await fs.readFile(prefs,'utf8'),'{"favorites":["Ashe"]}');
 c.passed=true;
 console.log(JSON.stringify({case:name,passed:true,terminatedLifecyclePid:pid,delta,migrate,concurrent,interference}));
}
try {
 if(hardInterrupt){
  await hardCase('after-uninstall','kill-after-uninstall');
  await hardCase('incremental-copy','kill-during-copy',{delta:true});
  await hardCase('partial-staging-file','kill-during-staging');
  await hardCase('active-old-uninstaller','kill-during-old-uninstaller');
  await hardCase('before-uninstaller-custom-dir','kill-before-uninstaller',{delta:true,migrate:true});
  await hardCase('retry-explicit-directory','kill-before-uninstaller',{delta:true,migrate:true,chooseNewDir:true});
  await hardCase('during-registration','kill-registration');
  await hardCase('after-commit','kill-after-commit',{delta:true});
  await hardCase('damaged-backup','kill-after-uninstall',{interference:'backup'});
  await hardCase('unknown-target','kill-during-copy',{interference:'target'});
  await hardCase('identical-unowned-target','kill-on-identical-conflict',{interference:'identical'});
  await hardCase('identical-replaced-target','kill-before-uninstaller',{interference:'identical-replaced'});
  await hardCase('concurrent-installers','kill-after-uninstall',{concurrent:true});
  assert.ok(cases.length,'Unknown installer interruption case');
 }
 // Test ownership on real files and a real shortcut before attempting an
 // upgrade from a historical installation without a manifest.
 if(!hardInterrupt&&!baseline&&!preflightOnly&&(!selectedCase||selectedCase==='ownership')){
  const c=await createCase('ownership'),retired=path.join(c.a,'retired.txt');
  const previous=await compile(c,old),upgrade=await compile(c,next);
  await install(previous,c.a);
  const content=await fs.readFile(retired),unknown='player-created replacement';
  await fs.writeFile(retired,unknown);
  await assert.rejects(install(upgrade,c.a));
  assert.match(await fs.readFile(upgrade.log,'utf16le'),/Modified previous file/);
  assert.equal(await fs.readFile(retired,'utf8'),unknown);
  await fs.writeFile(retired,content);
  await inspect(c,'ForeignLink',process.execPath);
  const foreign=await inspect(c);
  await assert.rejects(install(upgrade,c.a));
  assert.match(await fs.readFile(upgrade.log,'utf16le'),/Unknown shortcut conflict/);
  assert.deepEqual(await inspect(c),foreign);
  await checkPayload(c.a,old);
  await inspect(c,'Seed',c.a);
  const legacy=path.join(c.a,INSTALL_MANIFEST),note=path.join(c.a,'private-note.txt');
  await fs.rename(legacy,path.join(c.root,'legacy-manifest.json'));
  await fs.writeFile(note,unknown);
  await install(upgrade,c.a);
  await checkPayload(c.a,next);
  assert.equal(await fs.readFile(note,'utf8'),unknown);
  assert.equal(await exists(retired),false);
  c.passed=true;console.log(JSON.stringify({case:c.name,passed:true,id:c.id}));
 }
 if(!hardInterrupt&&!baseline&&!preflightOnly&&(!selectedCase||selectedCase==='standalone-uninstall')){
  const c=await createCase('standalone-uninstall'),pkg=await compile(c,old);
  await install(pkg,c.a);
  const uninstall=await copiedUninstaller(c,c.a);
  const manifestFile=path.join(c.a,INSTALL_MANIFEST),manifestText=await fs.readFile(manifestFile,'utf8');
  const retired=path.join(c.a,'retired.txt'),userFile=path.join(c.a,'personal.txt');
  const userBytes='player-created replacement';
  await fs.writeFile(userFile,userBytes);
  const tamperedManifest=JSON.parse(manifestText);
  tamperedManifest.files.push({name:'personal.txt',bytes:Buffer.byteLength(userBytes),sha256:hash(userBytes)});
  await fs.writeFile(manifestFile,JSON.stringify(tamperedManifest));
  const before=await inspect(c);
  await assert.rejects(uninstall(c.a));
  await checkPayload(c.a,old);
  assert.deepEqual(await inspect(c),before);
  assert.equal(await fs.readFile(userFile,'utf8'),userBytes);
  await fs.writeFile(manifestFile,manifestText);
  await assert.rejects(uninstall(c.root),'The uninstall destination must match the registered root');
  await fs.writeFile(retired,userBytes);
  await inspect(c,'ForeignLink',process.execPath);
  const redirected=(await inspect(c)).links[0];
  const outside=path.join(c.root,'outside-target'),resources=path.join(c.a,'resources');
  await fs.rename(resources,outside);
  await fs.symlink(outside,resources,'junction');
  await uninstall(c.a);
  for(const name of ['开黑搭子.exe','卸载开黑搭子.exe',INSTALL_MANIFEST])assert.equal(await exists(path.join(c.a,name)),false);
  assert.equal(await fs.readFile(retired,'utf8'),userBytes);
  assert.equal(await fs.readFile(userFile,'utf8'),userBytes);
  assert.ok((await fs.lstat(resources)).isSymbolicLink());
  assert.equal(await fs.readFile(path.join(outside,'app.asar'),'utf8'),old.manifest.version);
  const after=await inspect(c);
  assert.deepEqual(after.links[0],redirected);
  assert.ok(after.links.slice(1).every(link=>!link.exists));
  assert.ok(after.keys.every(key=>!key.exists));
  c.passed=true;console.log(JSON.stringify({case:c.name,passed:true,id:c.id}));
 }
 const preflightNames=['backup-files','backup-shortcuts','backup-existing'],names=hardInterrupt?[]:baseline?['upgrade-registry']:preflightOnly?preflightNames:['upgrade-shortcut','upgrade-registry','migration-registry','first-shortcut','first-registry','first-empty-registry','recovery','migration-success','nested-registration',...preflightNames];
 for(const name of names){
  if(selectedCase&&name!==selectedCase)continue;
  const c=await createCase(name),fresh=name.startsWith('first-');
  if(!fresh){await install(await compile(c,old),c.a);await inspect(c,'Seed',c.a);}else if(name==='first-registry'){await inspect(c,'Seed',path.join(c.root,'saved install hint'));}
  if(name==='nested-registration')await inspect(c,'SeedNested');
  const unowned=path.join(c.root,'existing-backup');if(name==='backup-existing'){await fs.mkdir(unowned);await fs.writeFile(path.join(unowned,'player-note.txt'),'not this invocation');}
  const target=name.startsWith('migration')?c.b:c.a;await fs.mkdir(target,{recursive:true});const player=path.join(target,'player-file.txt'),preferences=path.join(c.root,'preferences.json');await fs.writeFile(player,'player-owned fixture');await fs.writeFile(preferences,'{"favorites":["Ashe"]}');
  const before=await inspect(c),kind=name==='migration-success'?'':name==='nested-registration'?'nested':name.startsWith('backup-')?name:name.includes('shortcut')?'shortcut':name==='recovery'?'recovery':'registry',pkg=await compile(c,next,kind,name==='upgrade-registry'?old:null);
  if(!kind){
   await install(pkg,target);await checkPayload(target,next);const after=await inspect(c);
   assert.equal(after.keys[0].values.find(v=>v.name==='InstallDir').value,target);assert.equal(after.keys[1].values.find(v=>v.name==='DisplayVersion').value,'98.1.1');assert.equal(after.keys[1].values.find(v=>v.name==='UninstallString').value,'"'+path.join(target,'卸载开黑搭子.exe')+'"');
   for(const [i,link] of after.links.entries()){assert.equal(link.target,path.join(target,i===2?'卸载开黑搭子.exe':'开黑搭子.exe'));assert.equal(link.directory,target);}
   for(const row of old.manifest.files)assert.equal(await exists(path.join(c.a,row.name)),false);
  }else{
   await assert.rejects(install(pkg,target));
   const log=await fs.readFile(pkg.log,baseline?'utf8':'utf16le');
   if(!baseline)assert.match(log,kind==='nested'?/registration has nested entries/:kind==='backup-existing'?/^1[\r\n]/:/Synthetic (shortcut|registration|backup) failure/);
   if(kind==='nested'||kind.startsWith('backup-'))assert.equal(await exists(path.join(c.root,'stop-called.txt')),false,'Preflight rejection must precede stopping the old app');
   if(kind==='backup-existing')assert.equal(await fs.readFile(path.join(unowned,'player-note.txt'),'utf8'),'not this invocation');
   if(kind==='backup-files'||kind==='backup-shortcuts')assert.match(log,/原有程序未改动/);
   if(!baseline&&kind==='nested')assert.match(log,/旧版安装信息异常/);
   if(!baseline&&kind!=='recovery'&&!kind.startsWith('backup-')&&kind!=='nested')assert.match(log,fresh?/已撤回本次新增/:/已恢复旧版程序/);
   if(baseline){await fs.writeFile(path.join(root,'baseline-observed.json'),JSON.stringify({baseline,expectedVersion:old.manifest.version,observedVersion:await fs.readFile(path.join(target,'resources/app.asar'),'utf8'),backupDirectories:(await fs.readdir(c.root)).filter(n=>n.includes('.rollback-'))},null,2));}
   if(!fresh)await checkPayload(c.a,old);else await noNewPayload(target);
   if(target!==c.a)await noNewPayload(target);
   if(kind==='recovery'){
    assert.match(log,/自动恢复尚未完成/);assert.match(log,/备份位置：/);const backups=(await fs.readdir(c.root)).filter(n=>n.startsWith('old app.rollback-'));assert.equal(backups.length,1);const backup=path.join(c.root,backups[0]);assert.ok(await exists(path.join(backup,'registration.xml')));for(const row of old.manifest.files)assert.equal(hash(await fs.readFile(path.join(backup,'files',row.name))),row.sha256);
    const after=await inspect(c);assert.deepEqual(after.links,before.links);assert.deepEqual(after.keys[0],before.keys[0]);
   }else{assert.deepEqual(await inspect(c),before);assert.equal((await fs.readdir(c.root)).some(n=>n.includes('.rollback-')),false);}
  }
  assert.equal(await fs.readFile(player,'utf8'),'player-owned fixture');assert.equal(await fs.readFile(preferences,'utf8'),'{"favorites":["Ashe"]}');c.passed=true;console.log(JSON.stringify({case:name,passed:true,id:c.id}));
 }
 assert.ok(cases.length,'Unknown installer smoke case');
 const proof={passed:true,baseline,preflightOnly,hardInterrupt,sandboxFixture,root,sourceSha256,cases:cases.map(c=>({name:c.name,passed:c.passed,id:c.id})),realProductInstalled:false,clientWrites:0};await fs.writeFile(path.join(root,'report.json'),JSON.stringify(proof,null,2));await fs.writeFile(hardInterrupt?'.local/latest-installer-hard-interrupt-smoke.json':'.local/latest-installer-integration-smoke.json',JSON.stringify({root},null,2));console.log(JSON.stringify(proof));
}finally{
 for(const c of cases){if(!await exists(path.join(c.stateRoot,c.id,'transaction.json'))){for(const folder of [c.a,c.b]){const uninstaller=path.join(folder,'卸载开黑搭子.exe');if(await exists(uninstaller)){const uninstall=await copiedUninstaller(c,folder);await uninstall(folder);}}}await inspect(c,'Clear');}
}
