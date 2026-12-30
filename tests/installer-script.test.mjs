import test from 'node:test';
import assert from 'node:assert/strict';
import {installerScript,checksumRecord} from '../scripts/installer-script.mjs';

test('upgrading retires only language packs enumerated in the previous uninstall payload',()=>{
 const options={version:'0.47.0',directory:'D:\\bundle',output:'D:\\setup.exe',icon:'D:\\icon.ico',files:['resources/app.asar','locales/zh-CN.pak','locales/en-US.pak']};
 const script=installerScript({...options,obsoleteLocales:['ar.pak','es-419.pak']});
 const install=script.slice(script.indexOf('Section "开黑搭子"'),script.indexOf('Section "Uninstall"'));
 assert.doesNotMatch(install,/Delete "\$INSTDIR\\locales\\/,'The new package cannot establish ownership of extra locales in the chosen directory');
 const previous=installerScript({...options,files:[...options.files,'locales/ar.pak']});
 const previousUninstall=previous.slice(previous.indexOf('Section "Uninstall"'));
 assert.ok(previousUninstall.includes('Delete "$INSTDIR\\locales\\ar.pak"'));
 assert.ok(!previousUninstall.includes('Delete "$INSTDIR\\locales\\es-419.pak"'));
 assert.ok(!install.includes('RMDir /r'));
 for(const name of ['../personal.txt','zh-CN.pak','en-US.pak','zh-TW.pak','ar.pak"\nDelete *'])assert.throws(()=>installerScript({...options,obsoleteLocales:[name]}),/语言资源/);
 assert.throws(()=>installerScript({...options,files:[...options.files,'locales/ar.pak'],obsoleteLocales:['ar.pak']}),/语言资源/);
});
const args={version:'0.12.0',directory:'C:\\bundle',output:'C:\\output\\setup.exe',icon:'C:\\icon.ico',files:['开黑搭子.exe','resources/app.asar','resources/connection/node.exe']};
test('interactive finish page offers launching the installed app',()=>{
 const script=installerScript(args);
 assert.ok(script.includes('!define MUI_FINISHPAGE_RUN "$INSTDIR\\开黑搭子.exe"'));
 assert.match(script,/MUI_FINISHPAGE_RUN_TEXT "启动开黑搭子"/);
 assert.ok(script.indexOf('!define MUI_FINISHPAGE_RUN ')<script.indexOf('!insertmacro MUI_PAGE_FINISH'));
});
test('installer explains replacement scope and reports a missing failure reason without claiming recovery',()=>{
 const script=installerScript(args);
 assert.match(script,/MUI_WELCOMEPAGE_TEXT.*先备份旧程序.*收藏与配置保留/);
 assert.match(script,/\$1 == ""/);assert.match(script,/安装程序未返回详细原因/);
 assert.match(script,/MessageBox MB_OK\|MB_ICONSTOP "\$1"/);
 assert.match(script,/FileOpen \$2 "\$PLUGINSDIR\\failure\.txt" r/);
 assert.match(script,/FileReadUTF16LE \$2 \$3/);
});
test('only transaction-controlled uninstall uses the previous enumerated payload',()=>{
 const script=installerScript(args),uninstall=script.slice(script.indexOf('Section "Uninstall"'));
 const unInit=script.slice(script.indexOf('Function un.onInit'),script.indexOf('Section "开黑搭子"'));
 assert.match(unInit,/-UninstallGateFile/);
 assert.doesNotMatch(unInit,/-StopOnly|Delete /,'Initializing the uninstaller must not remove files before confirmation');
 assert.match(uninstall,/-StopOnly \$StandaloneUninstall.*\n  Pop \$0\n  Pop \$1\n  StrCmp \$0 0 un_cleanup\n  SetErrorLevel 1\n  Abort/);
 assert.match(uninstall,/StrCmp \$StandaloneUninstall "" 0 un_done[\s\S]*Delete "\$INSTDIR\\resources\\app\.asar"[\s\S]*un_done:/);
 assert.match(uninstall,/Delete "\$INSTDIR\\resources\\app\.asar"/);assert.match(uninstall,/RMDir "\$INSTDIR\\resources\\connection"/);
 assert.doesNotMatch(uninstall,/RMDir \/r|Delete .*\*|\$APPDATA|Roaming|settings\.json/);assert.match(script,/RequestExecutionLevel user/);assert.doesNotMatch(script,/ExecShell|SetAutoClose true/);
 const install=script.slice(script.indexOf('Section "开黑搭子"'),script.indexOf('Section "Uninstall"'));
 assert.doesNotMatch(install,/WriteReg(?:Str|DWORD)|CreateShortcut/,'Integration must stay inside the lifecycle rollback boundary');
 assert.match(script,/SetRegView 32/);
});
test('installer manifest rejects path traversal, absolute targets and malformed versions',()=>{
 for(const file of ['../personal.txt','C:\\Users\\personal.txt','resources/../../x','resources\nDelete *'])assert.throws(()=>installerScript({...args,files:[file]}),/不合法/);
 assert.throws(()=>installerScript({...args,version:'0.12.0\n'}),/版本/);
});
test('checksum record reproduces the published SHA256SUMS line',()=>{
 const sha='1a8d7850acbf75135a50af746c0b70930589ca5987f16ab5348904f289e5fec8';
 assert.equal(checksumRecord({version:'0.42.0',sha256:sha}),`${sha}  RiftBuddy-0.42.0-Setup.exe\n`);
 assert.throws(()=>checksumRecord({version:'0.42',sha256:sha}),/版本/);
 assert.throws(()=>checksumRecord({version:'0.42.0',sha256:'xyz'}),/校验/);
});

test('full and delta installers use the same guarded lifecycle and consume its verified target',()=>{
 for(const baseManifest of ['',String.raw`C:\fixture\base-install.json`]){
  const script=installerScript({...args,baseManifest});
  assert.match(script,/-UninstallGateFile/);
  assert.match(script,/StrCmp \$1 "controlled" 0 \+2/);
  assert.match(script,/-StopOnly \$StandaloneUninstall/);
  assert.match(script,/-StandaloneUninstall/);
  assert.match(script,/FileOpen \$2 "\$PLUGINSDIR\\installed-dir\.txt" r/);
  assert.match(script,/FileReadUTF16LE \$2 \$INSTDIR/);
  assert.doesNotMatch(script,/-TransactionStateRoot/);
  assert.ok(script.includes('-PackageMode '+(baseManifest?'Delta':'Full')));
  assert.equal(script.includes('File /oname=base-install.json'),Boolean(baseManifest));
 }
});
test('installer marks an explicit command-line or changed interactive installation directory',()=>{
 const script=installerScript(args);
 assert.match(script,/GetCommandLineW.*[\s\S]*GetOptions\} \$4 "\/D="/);
 assert.match(script,/StrCpy \$InitialInstallDir \$INSTDIR/);
 assert.match(script,/StrCmp \$INSTDIR \$InitialInstallDir \+2\n    StrCpy \$ExplicitInstallDir "-ExplicitInstallDir"/);
 assert.match(script,/-PreviousInstallDir "\$PreviousInstallDir" \$ExplicitInstallDir -PackageMode Full/);
});
test('long Windows paths keep the complete install command within the NSIS string limit',()=>{
 const registryId='RiftBuddy-Fixture-abcdef1234';
 for(const mode of ['Full','Delta','Blocks']){
  const script=installerScript({...args,registryId,shortcutName:registryId,baseManifest:mode!=='Full'?'base.json':'',blockPatch:mode==='Blocks'?'patch.json':''});
  const command=script.split('\n').find(line=>line.includes('nsExec::ExecToStack')&&line.includes('-PreviousInstallDir')).split("'")[1];
  const install='D:\\'+('install dir\\'.repeat(14))+'RiftBuddy';
  const expanded=command.replaceAll('$PLUGINSDIR','D:\\'+'long temp\\'.repeat(14)+'nsA123.tmp')
   .replaceAll('$SYSDIR','C:\\Windows\\System32').replaceAll('$INSTDIR',install)
   .replaceAll('$PreviousInstallDir',install).replaceAll('$ExplicitInstallDir','-ExplicitInstallDir');
  assert.ok(expanded.length<1024,mode+' command truncated at '+expanded.length+' characters');
  assert.ok(expanded.endsWith('-PackageMode '+mode));
 }
});
test('an installer cannot redirect the real product journal to a test directory',()=>{
 const transactionStateRoot=String.raw`C:\isolated\transactions`;
 assert.throws(()=>installerScript({...args,transactionStateRoot}),/测试目录/);
 assert.throws(()=>installerScript({...args,transactionStateRoot:'relative',registryId:'RiftBuddy-Fixture-abcd123456'}),/测试目录/);
 const fixture=installerScript({...args,transactionStateRoot,registryId:'RiftBuddy-Fixture-abcd123456'});
 assert.ok(fixture.includes('-TransactionStateRoot "'+transactionStateRoot+'"'));
});
