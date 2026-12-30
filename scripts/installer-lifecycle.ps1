param([Parameter(Mandatory=$true)][string]$InstallDir,[string]$PreviousInstallDir='', [string]$StagedDir='', [string]$BaseManifest='', [string]$BlockPatch='', [switch]$StopOnly,[string]$RegistryId='RiftBuddy',[string]$ShortcutName='开黑搭子',[string]$FailureFile='',[string]$RestartFile='',[string]$ResultFile='',[string]$TransactionStateRoot='',[string]$UninstallGateFile='',[switch]$StandaloneUninstall,[switch]$ExplicitInstallDir,[ValidateSet('Full','Delta','Blocks')][string]$PackageMode)
$ErrorActionPreference='Stop'
# Use Windows PowerShell's own modules even when launched from pwsh/Node.
$env:PSModulePath=Join-Path $PSHOME 'Modules'
function FileSha([string]$File){$Stream=[IO.FileStream]::new($File,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read,262144);$Hash=[Security.Cryptography.SHA256]::Create();try{return [BitConverter]::ToString($Hash.ComputeHash($Stream)).Replace('-','').ToLowerInvariant()}finally{$Hash.Dispose();$Stream.Dispose()}}
function CheckedRoot([string]$Value,[switch]$AllowParent) {
 if(!$Value -or ![IO.Path]::IsPathRooted($Value) -or $Value -notmatch '^[A-Za-z]:\\' -or $Value.Substring(2) -match '[:*?"<>|\x00-\x1f]'){throw 'Unsafe installation directory'}
 $Resolved=[IO.Path]::GetFullPath($Value).TrimEnd('\')
 $Forbidden=@([IO.Path]::GetPathRoot($Resolved).TrimEnd('\'),$env:USERPROFILE,$env:WINDIR,$env:APPDATA,$env:LOCALAPPDATA,$env:ProgramFiles,${env:ProgramFiles(x86)},[Environment]::GetFolderPath('Desktop'))
 if(!$Resolved -or (!$AllowParent -and $Forbidden -contains $Resolved)){throw 'Unsafe installation directory'}
 $Path=if($Resolved -match '^[A-Za-z]:$'){$Resolved+'\'}else{$Resolved}
 while($Path){$Node=Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue;if($Node -and (!$Node.PSIsContainer -or ($Node.Attributes -band [IO.FileAttributes]::ReparsePoint))){throw 'Installation links are not supported'};$Parent=Split-Path -Parent $Path;if($Parent -eq $Path){break};$Path=$Parent}
 return $Resolved
}
function CheckPayloadPath([string]$Name){
 if(!$Name -or $Name.Length -gt 500 -or $Name -match '[\x00-\x1f\\:*?"<>|]' -or $Name.StartsWith('/') -or @($Name.Split('/')|Where-Object {$_ -in @('','.','..') -or $_ -match '[. ]$' -or $_ -match '^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\.|$)'}).Count){throw 'Invalid payload path'}
}
function ChildPath([string]$Root,[string]$Name){
 CheckPayloadPath $Name
 $Full=[IO.Path]::GetFullPath((Join-Path $Root $Name));if(!$Full.StartsWith($Root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Payload escaped installation directory'}
 $Parent=Split-Path -Parent $Full;while($Parent -and $Parent.StartsWith($Root,[StringComparison]::OrdinalIgnoreCase)){if(Test-Path -LiteralPath $Parent){if((Get-Item -LiteralPath $Parent).Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Payload links are not supported'}};if($Parent -eq $Root){break};$Parent=Split-Path -Parent $Parent}
 if((Test-Path -LiteralPath $Full) -and ((Get-Item -LiteralPath $Full).Attributes -band [IO.FileAttributes]::ReparsePoint)){throw 'Payload links are not supported'}
 return $Full
}
function ReadManifest([string]$File){
 $Info=Get-Item -LiteralPath $File -Force
 if($Info.PSIsContainer -or ($Info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $Info.Length -gt 16777216){throw 'Invalid installation manifest'}
 $Value=Get-Content -LiteralPath $File -Raw -Encoding UTF8|ConvertFrom-Json
 if($Value.schema -ne 1 -or $Value.appId -cne 'rift-buddy' -or $Value.version -notmatch '^\d+\.\d+\.\d+$' -or $Value.files -isnot [array] -or !$Value.files.Count -or $Value.files.Count -gt 20000){throw 'Invalid installation manifest'}
 $Seen=@{}
 foreach($Row in $Value.files){
  CheckPayloadPath $Row.name
  if($Row.name -isnot [string] -or $Row.name -in @($InstallManifest,$UninstallerName) -or $Seen.ContainsKey($Row.name) -or $Row.sha256 -cnotmatch '^[a-f0-9]{64}$' -or ($Row.bytes -isnot [int] -and $Row.bytes -isnot [long]) -or $Row.bytes -lt 0 -or $Row.bytes -gt 1073741824){throw 'Invalid installation file'}
  $Seen[$Row.name]=$true
 }
 return $Value
}
function VerifyFile([string]$File,$Row){
 if(!(Test-Path -LiteralPath $File -PathType Leaf) -or (Get-Item -LiteralPath $File).Length -ne $Row.bytes -or (FileSha $File) -ine $Row.sha256){throw 'Payload integrity check failed'}
}
function CopyExact([string]$From,[string]$To){$Parent=Split-Path -Parent $To;if(!(Test-Path -LiteralPath $Parent)){New-Item -ItemType Directory -Path $Parent -Force|Out-Null};Copy-Item -LiteralPath $From -Destination $To -Force}
function RestoreBlocks([string]$Descriptor,$Base,$Next,[string]$OriginalRoot,[string]$StageRoot){
 $Info=Get-Item -LiteralPath $Descriptor
 if($Info.PSIsContainer -or ($Info.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $Info.Length -gt 33554432){throw 'Invalid block patch descriptor'}
 $Patch=Get-Content -LiteralPath $Descriptor -Raw -Encoding UTF8|ConvertFrom-Json
 if($Patch.schema -ne 1 -or $Patch.files -isnot [array] -or $Patch.files.Count -lt 1 -or $Patch.files.Count -gt 200){throw 'Invalid block patch files'}
 $BaseFiles=@{};$NextFiles=@{};$Seen=@{}
 foreach($Row in $Base.files){$BaseFiles[$Row.name]=$Row};foreach($Row in $Next.files){$NextFiles[$Row.name]=$Row}
 foreach($Entry in $Patch.files){
  $Before=$BaseFiles[$Entry.name];$After=$NextFiles[$Entry.name]
  if(!$Before -or !$After -or $Seen.ContainsKey($Entry.name) -or $Entry.baseBytes -ne $Before.bytes -or $Entry.baseSha256 -cne $Before.sha256 -or $Entry.targetBytes -ne $After.bytes -or $Entry.targetSha256 -cne $After.sha256){throw 'Block patch identity differs from manifests'}
  $Seen[$Entry.name]=$true
  $Original=ChildPath $OriginalRoot $Entry.name;$Destination=ChildPath $StageRoot $Entry.name
  if(Test-Path -LiteralPath $Destination){throw 'Block patch conflicts with staged payload'}
  VerifyFile $Original $Before
  if($Entry.operations -isnot [array] -or $Entry.operations.Count -lt 1 -or $Entry.operations.Count -gt 100000){throw 'Invalid block patch operations'}
  $Parent=Split-Path -Parent $Destination;if(!(Test-Path -LiteralPath $Parent)){New-Item -ItemType Directory -Path $Parent -Force|Out-Null}
  $InputStream=[IO.FileStream]::new($Original,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::Read,262144);$OutputStream=$null
  try {
   $OutputStream=[IO.FileStream]::new($Destination,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None,262144)
   $Buffer=New-Object byte[] 262144;$Written=0L
   foreach($Operation in $Entry.operations){
    $Count=[long]$Operation.bytes
    if($Count -le 0 -or $Count -ne $Operation.bytes -or $Count -gt $After.bytes-$Written){throw 'Invalid block patch length'}
    $Copy=$Operation.PSObject.Properties.Name -contains 'copy';$Literal=$Operation.PSObject.Properties.Name -contains 'data'
    if($Copy -eq $Literal){throw 'Ambiguous block patch operation'}
    if($Copy){
     $Offset=[long]$Operation.copy
     if($Offset -lt 0 -or $Offset -ne $Operation.copy -or $Offset -gt $Before.bytes -or $Count -gt $Before.bytes-$Offset){throw 'Invalid block patch source range'}
     $null=$InputStream.Seek($Offset,[IO.SeekOrigin]::Begin);$Remaining=$Count
     while($Remaining -gt 0){$Read=$InputStream.Read($Buffer,0,[int][Math]::Min(262144,$Remaining));if($Read -le 0){throw 'Block patch source ended early'};$OutputStream.Write($Buffer,0,$Read);$Remaining-=$Read}
    }else{
     if($Operation.data -isnot [string] -or $Count -gt 65536 -or $Operation.data.Length -gt 87384){throw 'Invalid block patch literal'}
     $Bytes=[Convert]::FromBase64String($Operation.data);if($Bytes.Length -ne $Count){throw 'Block patch literal length differs'};$OutputStream.Write($Bytes,0,$Bytes.Length)
    }
    $Written+=$Count
   }
   if($Written -ne $After.bytes){throw 'Block patch output is incomplete'}
  }finally{if($OutputStream){$OutputStream.Dispose()};$InputStream.Dispose()}
  VerifyFile $Destination $After
 }
}
function StopInstalled([string]$Root,$OwnedFiles){
 $Allowed=@('开黑搭子.exe','resources/window-observer.exe','resources/hex-ocr-worker.exe','resources/connection/node.exe','resources/connection/connection-launcher.exe')|ForEach-Object {
  if(!$OwnedFiles){ChildPath $Root $_}
  else{try{$File=ChildPath $Root $_;if(MatchesFile $File $OwnedFiles[$_]){$File}}catch{}}
 }
 $Processes=@(Get-CimInstance Win32_Process|Where-Object {$_.ExecutablePath -and $Allowed -contains $_.ExecutablePath})
 foreach($Entry in $Processes){$Proc=Get-Process -Id $Entry.ProcessId -ErrorAction SilentlyContinue;if($Proc -and $Proc.MainWindowHandle -ne 0){$null=$Proc.CloseMainWindow();$null=$Proc.WaitForExit(2000)}}
 foreach($Entry in $Processes){$Current=Get-CimInstance Win32_Process -Filter ('ProcessId='+$Entry.ProcessId);if($Current -and $Current.ExecutablePath -eq $Entry.ExecutablePath){Stop-Process -Id $Entry.ProcessId -Force}}
}
function ReadRegistration([string]$Path,[string[]]$Touched){
 $Key=$RegistryRoot.OpenSubKey($Path)
 try {
  if($Key -and $Path -eq $UninstallKey -and $Key.SubKeyCount){throw 'Previous uninstall registration has nested entries; the old application has not been changed'}
  $Values=@();if($Key){foreach($Name in $Key.GetValueNames()){
   if($Path -eq $ProductKey -and $Name -ne 'InstallDir'){continue}
   $Values+=@{name=$Name;value=$Key.GetValue($Name,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames);kind=$Key.GetValueKind($Name)}
  }}
  return @{path=$Path;existed=($null -ne $Key);values=$Values;touched=$Touched}
 }finally{if($Key){$Key.Dispose()}}
}
function TypedRegistryValue($Value,$Kind){
 switch([Microsoft.Win32.RegistryValueKind]$Kind){
  Binary {return ,([byte[]]$Value)}
  MultiString {return ,([string[]]$Value)}
  DWord {return [int]$Value}
  QWord {return [long]$Value}
  String {return [string]$Value}
  ExpandString {return [string]$Value}
  default {return $Value}
 }
}
function CheckRegistryValue($Key,$Row){
 if($Key.GetValueNames() -notcontains $Row.name -or $Key.GetValueKind($Row.name) -ne $Row.kind){throw 'Installation registration type differs'}
 $Actual=TypedRegistryValue ($Key.GetValue($Row.name,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)) $Row.kind
 $Expected=TypedRegistryValue $Row.value $Row.kind
 if($Actual -is [Array] -or $Expected -is [Array]){
  if($Actual -isnot [Array] -or $Expected -isnot [Array] -or $Actual.Length -ne $Expected.Length){throw 'Installation registration value differs'}
  for($Index=0;$Index -lt $Actual.Length;$Index++){if(![object]::Equals($Actual[$Index],$Expected[$Index])){throw 'Installation registration value differs'}}
 }elseif(![object]::Equals($Actual,$Expected)){throw 'Installation registration value differs'}
}
function WriteRegistration([string]$Path,$Rows){
 $Key=$RegistryRoot.CreateSubKey($Path)
 try{
  foreach($Row in $Rows){
   $Key.SetValue($Row.name,$Row.value,$Row.kind);CheckRegistryValue $Key $Row
   if($Row.name -eq 'DisplayVersion'){$Key.Flush()}
  }
  $Key.Flush()
 }finally{$Key.Dispose()}
}
function RestoreRegistration($Snapshot){
 $Key=$RegistryRoot.OpenSubKey($Snapshot.path,$true)
 try {
  if(!$Key -and $Snapshot.existed){$Key=$RegistryRoot.CreateSubKey($Snapshot.path)}
  if($Key){
   foreach($Name in $Snapshot.touched){if(@($Snapshot.values|Where-Object {$_.name -eq $Name}).Count -eq 0){$Key.DeleteValue($Name,$false)}}
   foreach($Row in $Snapshot.values){$Key.SetValue($Row.name,(TypedRegistryValue $Row.value $Row.kind),$Row.kind);CheckRegistryValue $Key $Row}
   $Empty=$Key.ValueCount -eq 0 -and $Key.SubKeyCount -eq 0
  }else{$Empty=$true}
 }finally{if($Key){$Key.Flush();$Key.Dispose()}}
 if(!$Snapshot.existed -and $Empty){$RegistryRoot.DeleteSubKey($Snapshot.path,$false)}
}
function WriteShortcut([string]$File,[string]$Executable){
 $Shell=$null;$Shortcut=$null;$Readback=$null
 try {
  $Shell=New-Object -ComObject WScript.Shell
  $Shortcut=$Shell.CreateShortcut($File);$Shortcut.TargetPath=$Executable;$Shortcut.WorkingDirectory=$Target;$Shortcut.IconLocation=$Executable+',0';$Shortcut.Save()
  $Readback=$Shell.CreateShortcut($File)
  if(!(Test-Path -LiteralPath $File -PathType Leaf) -or $Readback.TargetPath -ine $Executable -or $Readback.WorkingDirectory -ine $Target){throw 'Installed shortcut verification failed'}
 }finally{foreach($Object in @($Readback,$Shortcut,$Shell)){if($Object -and [Runtime.InteropServices.Marshal]::IsComObject($Object)){$null=[Runtime.InteropServices.Marshal]::FinalReleaseComObject($Object)}}}
}
function VerifyShortcutTarget([string]$File,[string]$Executable,[switch]$Standalone){
 $Shell=$null;$Link=$null
 try{
  $Shell=New-Object -ComObject WScript.Shell
  $Link=$Shell.CreateShortcut($File)
  if($Link.TargetPath -ine $Executable -or ($Standalone -and ($Link.Arguments -or $Link.WorkingDirectory -ine (Split-Path -Parent $Executable)))){throw ('Unknown shortcut conflict: '+$File)}
 }finally{foreach($Object in @($Link,$Shell)){if($Object -and [Runtime.InteropServices.Marshal]::IsComObject($Object)){$null=[Runtime.InteropServices.Marshal]::FinalReleaseComObject($Object)}}}
}
function FileRow([string]$Root,[string]$Name){
 $File=ChildPath $Root $Name
 if(!(Test-Path -LiteralPath $File -PathType Leaf)){throw ('Expected regular file: '+$File)}
 return @{name=$Name;bytes=(Get-Item -LiteralPath $File -Force).Length;sha256=(FileSha $File)}
}
function MatchesFile([string]$File,$Row){
 return ($null -ne $Row -and (Test-Path -LiteralPath $File -PathType Leaf) -and (Get-Item -LiteralPath $File -Force).Length -eq $Row.bytes -and (FileSha $File) -ceq $Row.sha256)
}
function ExistingItems([string]$Root){
 if(!(Test-Path -LiteralPath $Root)){return}
 $null=CheckedRoot $Root
 foreach($Item in Get-ChildItem -LiteralPath $Root -Force){
  if($Item.Attributes -band [IO.FileAttributes]::ReparsePoint){throw ('Installation links are not supported: '+$Item.FullName)}
  $Item
  if($Item.PSIsContainer){ExistingItems $Item.FullName}
 }
}
function ChildDirectories([string]$Path){
 $Parent=Split-Path -Parent $Path
 $null=CheckedRoot $Parent -AllowParent
 if(!(Test-Path -LiteralPath $Parent)){[IO.Directory]::CreateDirectory($Parent)|Out-Null}
}
function CopyDurable([string]$From,[string]$Pending){
 ChildDirectories $Pending
 $Input=[IO.File]::OpenRead($From)
 try{
  $Output=[IO.FileStream]::new($Pending,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None,262144,[IO.FileOptions]::WriteThrough)
  try{$Input.CopyTo($Output,262144);$Output.Flush($true)}finally{$Output.Dispose()}
 }finally{$Input.Dispose()}
}
function PublishFile([string]$From,[string]$Destination,$Row){
 ChildDirectories $Destination
 # Both paths are on the target volume. Move cannot replace a file that appeared
 # after preflight. The destination therefore holds a complete file or is absent.
 [IO.File]::Move($From,$Destination)
 VerifyFile $Destination $Row
}
function InitializeFileIdentity(){
 if(!('RiftBuddyInstallerFile' -as [type])){
  $WorkingDirectory=[IO.Directory]::GetCurrentDirectory()
  [IO.Directory]::SetCurrentDirectory($PSHOME)
  try{Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using Microsoft.Win32.SafeHandles;
public static class RiftBuddyInstallerFile {
 [StructLayout(LayoutKind.Sequential)]
 struct FileId {
  public ulong Volume, Low, High;
 }
 [DllImport("kernel32.dll")]
 static extern bool GetFileInformationByHandleEx(SafeFileHandle handle, int kind, out FileId id, int size);
 [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
 static extern SafeFileHandle CreateFile(string file, uint access, uint share, IntPtr security,
  uint creation, uint flags, IntPtr template);
 [DllImport("kernel32.dll", SetLastError = true)]
 static extern bool SetFileInformationByHandle(SafeFileHandle handle, int kind, ref byte info, int size);
 public static string Identity(SafeFileHandle handle) {
  FileId id;
  if (!GetFileInformationByHandleEx(handle, 18, out id, 24) || (id.Low == 0 && id.High == 0)) return "";
  return id.Volume.ToString("x16") + id.High.ToString("x16") + id.Low.ToString("x16");
 }
 public static bool DeleteIfMatched(string file, string hash, long length, string identity) {
  const uint readAndDelete = 0x80010000, shareRead = 1, openExisting = 3, openReparsePoint = 0x00200000;
  using (SafeFileHandle handle = CreateFile(file, readAndDelete, shareRead, IntPtr.Zero,
   openExisting, openReparsePoint, IntPtr.Zero)) {
   if (handle.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
   if (!String.IsNullOrEmpty(identity) && Identity(handle) != identity) return false;
   using (FileStream stream = new FileStream(handle, FileAccess.Read, 262144)) {
    if (length >= 0 && stream.Length != length) return false;
    using (SHA256 sha = SHA256.Create()) {
     string actual = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
     if (actual != hash) return false;
    }
    // FileDispositionInfo. Keep the verified file open with no write/delete
    // sharing until Windows marks that same file for deletion.
    byte deleteFile = 1;
    if (!SetFileInformationByHandle(handle, 4, ref deleteFile, 1))
     throw new Win32Exception(Marshal.GetLastWin32Error());
    return true;
   }
  }
 }
}
'@
  }finally{[IO.Directory]::SetCurrentDirectory($WorkingDirectory)}
 }
}
function GetFileIdentity([string]$File){
 InitializeFileIdentity
 $Handle=[IO.File]::OpenRead($File)
 try{return [RiftBuddyInstallerFile]::Identity($Handle.SafeFileHandle)}finally{$Handle.Dispose()}
}
function DurableCopy([string]$From,[string]$Destination,[string]$Pending,$Row,[switch]$Replace){
 CopyDurable $From $Pending
 VerifyFile $Pending $Row
 ChildDirectories $Destination
 if($Replace){[IO.File]::Replace($Pending,$Destination,[NullString]::Value)}else{[IO.File]::Move($Pending,$Destination)}
}
function SaveTransaction($Record,[string]$Phase){
 $PreviousPhase=$Record.phase
 $Record.phase=$Phase
 try{$Bytes=[Text.Encoding]::UTF8.GetBytes(($Record|ConvertTo-Json -Depth 15 -Compress))}
 finally{$Record.phase=$PreviousPhase}
 ChildDirectories $Journal
 $Pending=ChildPath $StateRoot 'transaction.new'
 if(Test-Path -LiteralPath $Pending){[IO.File]::Delete($Pending)}
 $Stream=[IO.FileStream]::new($Pending,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None,65536,[IO.FileOptions]::WriteThrough)
 try{$Stream.Write($Bytes,0,$Bytes.Length);$Stream.Flush($true)}finally{$Stream.Dispose()}
 if(Test-Path -LiteralPath $Journal){[IO.File]::Replace($Pending,$Journal,[NullString]::Value)}else{[IO.File]::Move($Pending,$Journal)}
 $Record.phase=$Phase
}
function Overlaps([string]$A,[string]$B){return ($A -eq $B -or $A.StartsWith($B+'\',[StringComparison]::OrdinalIgnoreCase) -or $B.StartsWith($A+'\',[StringComparison]::OrdinalIgnoreCase))}
function FileRowsByName($Rows,[string]$Root){
 $Result=@{}
 if(@($Rows).Count -gt 20010){throw 'Too many transaction files'}
 foreach($Row in $Rows){
  $null=ChildPath $Root $Row.name
  if($Result.ContainsKey($Row.name) -or $Row.sha256 -cnotmatch '^[a-f0-9]{64}$' -or $Row.bytes -lt 0 -or $Row.bytes -gt 1073741824){throw 'Invalid transaction file'}
  $Result[$Row.name]=$Row
 }
 return $Result
}
function CheckTransaction($Record){
 if($Record.schema -ne 1 -or $Record.product -cne $RegistryId -or $Record.shortcut -cne $ShortcutName -or $Record.appId -cne 'rift-buddy' -or $Record.id -cnotmatch '^[a-f0-9]{32}$' -or $Record.phase -cnotmatch '^(Preparing|RemovingOld|Publishing|Integrating|Committed|RestoringOld|RolledBack)$' -or $Record.version -cnotmatch '^\d+\.\d+\.\d+$'){throw 'Unrecognized installation transaction'}
 $OldRoot=CheckedRoot $Record.old;$NewRoot=CheckedRoot $Record.target
 if($OldRoot -cne $Record.old -or $NewRoot -cne $Record.target -or ($OldRoot -ine $NewRoot -and (Overlaps $OldRoot $NewRoot)) -or (Overlaps $StateRoot $OldRoot) -or (Overlaps $StateRoot $NewRoot)){throw 'Invalid installation transaction directories'}
 if((CheckedRoot $Record.backup) -cne ($OldRoot+'.rollback-'+$Record.id) -or (CheckedRoot $Record.publishRoot) -cne ($NewRoot+'.staged-'+$Record.id)){throw 'Invalid installation transaction staging'}
 $Files=FileRowsByName $Record.newFiles $NewRoot
 $PreviousFiles=FileRowsByName $Record.oldFiles $OldRoot
 if(!$Files[$InstallManifest] -or $Files[$InstallManifest].sha256 -cne $Record.manifestSha256 -or !$Files[$UninstallerName]){throw 'Installation transaction manifest identity differs'}
 if(($Record.existing -and (!$PreviousFiles[$UninstallerName] -or !$PreviousFiles['resources/app.asar'])) -or (!$Record.existing -and $PreviousFiles.Count)){throw 'Previous application identity is incomplete'}
 if($Record.oldManifestSha256 -and ($Record.oldManifestSha256 -cne $PreviousFiles[$InstallManifest].sha256 -or $Record.oldVersion -cnotmatch '^\d+\.\d+\.\d+$')){throw 'Previous installation transaction manifest differs'}
 $null=FileRowsByName $Record.integrationFiles $Record.backup
 if($Record.integrationFiles.Count -gt 7 -or @($Record.integrationFiles|Where-Object {$_.name -cnotmatch '^(registration\.xml|(?:shortcuts|next-shortcuts)/[012]\.lnk)$'}).Count){throw 'Invalid integration backup file'}
 if($Record.PSObject.Properties['publishFiles']){
  $Seen=@{}
  foreach($Entry in $Record.publishFiles){
   if(!$Files[$Entry.name] -or $Seen[$Entry.name] -or $Entry.identity -cnotmatch '^(?:[a-f0-9]{48})?$'){throw 'Invalid file publication record'}
   $Seen[$Entry.name]=$true
  }
  if($Record.phase -ne 'Preparing' -and $Seen.Count -ne $Files.Count){throw 'Incomplete file publication record'}
 }
}
function DirectoryPlan([string]$Root,$Rows){
 $Files=FileRowsByName $Rows $Root
 $Directories=@{}
 foreach($Name in $Files.Keys){
  $Part=$Name.LastIndexOf('/')
  while($Part -ge 0){$Name=$Name.Substring(0,$Part);$Directories[$Name]=$true;$Part=$Name.LastIndexOf('/')}
 }
 return @{files=$Files;directories=$Directories}
}
function CheckDirectoryPlan([string]$Root,$Plan,[string[]]$Scratch){
 foreach($Item in ExistingItems $Root){
  $Name=$Item.FullName.Substring($Root.Length+1).Replace('\','/')
  if($Item.PSIsContainer){if(!$Plan.directories[$Name]){throw ('Unexpected transaction directory: '+$Item.FullName)}}
  elseif($Scratch -notcontains $Name){
   if(!$Plan.files[$Name] -or !(MatchesFile $Item.FullName $Plan.files[$Name])){throw ('Unknown or damaged transaction file: '+$Item.FullName)}
  }
 }
}
function ClearPlannedDirectory([string]$Root,$Plan,[string[]]$Scratch){
 CheckDirectoryPlan $Root $Plan $Scratch
 foreach($Name in @($Plan.files.Keys)+$Scratch){$Path=ChildPath $Root $Name;if(Test-Path -LiteralPath $Path -PathType Leaf){[IO.File]::Delete($Path)}}
 foreach($Name in ($Plan.directories.Keys|Sort-Object Length -Descending)){$Path=ChildPath $Root $Name;if(Test-Path -LiteralPath $Path -PathType Container){[IO.Directory]::Delete($Path)}}
 if(Test-Path -LiteralPath $Root){[IO.Directory]::Delete($Root)}
}
function ClearBackup([string]$Root){
 ClearPlannedDirectory $Root $BackupPlan $BackupScratch
}
function BackupPlan($Record){
 $Rows=@($Record.oldFiles|ForEach-Object {@{name=('files/'+$_.name);bytes=$_.bytes;sha256=$_.sha256}})+@($Record.integrationFiles)
 return (DirectoryPlan $Record.backup $Rows)
}
function ClearTransaction($Record,[switch]$Preparing){
 $BackupPlan=BackupPlan $Record
 $BackupScratch=@('working.tmp')
 if($Preparing){
  # Generated shortcut bytes are recorded only after WScript has returned. These
  # three reserved paths are exclusively inside this transaction's private root.
  $BackupPlan.directories['next-shortcuts']=$true
  $BackupScratch+=@('next-shortcuts/0.lnk','next-shortcuts/1.lnk','next-shortcuts/2.lnk')
 }
 $PublishPlan=DirectoryPlan $Record.publishRoot $Record.newFiles
 CheckDirectoryPlan $Record.backup $BackupPlan $BackupScratch
 CheckDirectoryPlan $Record.publishRoot $PublishPlan @('working.tmp')
 ClearPlannedDirectory $Record.publishRoot $PublishPlan @('working.tmp')
 ClearBackup $Record.backup
 foreach($Index in 0..2){
  $Temporary=ShortcutTemporary $Record.id $Index
  if(Test-Path -LiteralPath $Temporary -PathType Leaf){[IO.File]::Delete($Temporary)}
 }
 [IO.File]::Delete($Journal)
}
function ShortcutTemporary([string]$Id,[int]$Index){
 $Destination=$ShortcutFiles[$Index]
 return ChildPath (Split-Path -Parent $Destination) ((Split-Path -Leaf $Destination)+'.'+$Id+'.tmp')
}
function GetShortcutPath([int]$Index){
 if($Index -eq 0){return ChildPath (CheckedRoot ([Environment]::GetFolderPath('Desktop')) -AllowParent) ($ShortcutName+'.lnk')}
 $Name=if($Index -eq 1){'开黑搭子.lnk'}else{'卸载.lnk'}
 return ChildPath (CheckedRoot ([Environment]::GetFolderPath('StartMenu')) -AllowParent) ('Programs/'+$ShortcutName+'/'+$Name)
}
function RegistrationRows([string]$Version,[string]$Root){
 return @(
  @{name='DisplayName';value='开黑搭子';kind=[Microsoft.Win32.RegistryValueKind]::String},
  @{name='DisplayVersion';value=$Version;kind=[Microsoft.Win32.RegistryValueKind]::String},
  @{name='InstallLocation';value=$Root;kind=[Microsoft.Win32.RegistryValueKind]::String},
  @{name='DisplayIcon';value=(Join-Path $Root '开黑搭子.exe');kind=[Microsoft.Win32.RegistryValueKind]::String},
  @{name='UninstallString';value=('"'+(Join-Path $Root $UninstallerName)+'"');kind=[Microsoft.Win32.RegistryValueKind]::String},
  @{name='NoModify';value=1;kind=[Microsoft.Win32.RegistryValueKind]::DWord},
  @{name='NoRepair';value=1;kind=[Microsoft.Win32.RegistryValueKind]::DWord})
}
function ProductRows([string]$Root){return @(@{name='InstallDir';value=$Root;kind=[Microsoft.Win32.RegistryValueKind]::String})}
function InstallationRegistrationRows($Record){
 $Rows=RegistrationRows $Record.version $Record.target
 if($Record.PSObject.Properties['publishFiles']){
  $Uninstaller=$Record.newFiles|Where-Object {$_.name -eq $UninstallerName}
  $Rows+=@(
   @{name='InstallManifestSha256';value=$Record.manifestSha256;kind=[Microsoft.Win32.RegistryValueKind]::String},
   @{name='UninstallerSha256';value=$Uninstaller.sha256;kind=[Microsoft.Win32.RegistryValueKind]::String})
 }
 return $Rows
}
function CheckRegistration([string]$Path,$Rows){
 $Key=$RegistryRoot.OpenSubKey($Path)
 if(!$Key){throw 'Installation registration is missing'}
 try{foreach($Row in $Rows){CheckRegistryValue $Key $Row}}finally{$Key.Dispose()}
}
function CheckRegistryRecovery($Snapshots,$Record){
 if(@($Snapshots).Count -ne 2 -or $Snapshots[0].path -cne $ProductKey -or $Snapshots[1].path -cne $UninstallKey){throw 'Registration backup identity differs'}
 $Product=ProductRows $Record.target;$Uninstall=InstallationRegistrationRows $Record
 foreach($Index in 0..1){
  $Snapshot=$Snapshots[$Index]
  $Future=if($Index -eq 0){$Product}else{$Uninstall}
  $Names=@($Future|ForEach-Object {$_.name})
  if(@($Names|Where-Object {$Snapshot.touched -notcontains $_}).Count -or @($Snapshot.touched|Where-Object {$Names -notcontains $_}).Count){throw 'Invalid backup registration values'}
  $Key=$RegistryRoot.OpenSubKey($Snapshot.path)
  if(!$Key){continue}
  try{
   foreach($Name in @($Names)+@($Snapshot.values|ForEach-Object {$_.name})|Select-Object -Unique){
    if($Key.GetValueNames() -notcontains $Name){continue}
    $Matches=$false
    foreach($Row in @($Snapshot.values)+@($Future)|Where-Object {$_.name -eq $Name}){
     try{CheckRegistryValue $Key $Row;$Matches=$true;break}catch{}
    }
    if(!$Matches){throw ('Unknown registration conflict: '+$Name)}
   }
  }finally{$Key.Dispose()}
 }
}
function VerifyInstalled($Record){
 foreach($Row in $Record.newFiles){VerifyFile (ChildPath $Record.target $Row.name) $Row}
 $Integration=FileRowsByName $Record.integrationFiles $Record.backup
 foreach($Index in 0..2){VerifyFile $ShortcutFiles[$Index] $Integration["next-shortcuts/$Index.lnk"]}
 CheckRegistration $ProductKey (ProductRows $Record.target)
 CheckRegistration $UninstallKey (InstallationRegistrationRows $Record)
}
function CheckCommittedPayload($Record){
 foreach($Row in $Record.newFiles){VerifyFile (ChildPath $Record.target $Row.name) $Row}
 CheckRegistration $ProductKey (ProductRows $Record.target)
 CheckRegistration $UninstallKey (InstallationRegistrationRows $Record)
}
function ReadTransaction(){
 $Info=Get-Item -LiteralPath $Journal -Force
 if($Info.PSIsContainer -or $Info.Length -gt 16777216){throw 'Invalid installation transaction record'}
 $Record=Get-Content -LiteralPath $Journal -Raw -Encoding UTF8|ConvertFrom-Json
 CheckTransaction $Record
 return $Record
}
function ReadCurrentInstall(){
 $Key=$RegistryRoot.OpenSubKey($ProductKey)
 if(!$Key){return ''}
 try{return [string]$Key.GetValue('InstallDir','',[Microsoft.Win32.RegistryValueOptions]::None)}finally{$Key.Dispose()}
}
function RemoveOwnedRegistration([string]$Path,$Rows){
 $Key=$RegistryRoot.OpenSubKey($Path,$true)
 if(!$Key){return}
 try{
  foreach($Row in $Rows){
   try{CheckRegistryValue $Key $Row}catch{continue}
   $Key.DeleteValue($Row.name,$false)
  }
  $Empty=$Key.SubKeyCount -eq 0 -and $Key.ValueCount -eq 0
 }finally{$Key.Flush();$Key.Dispose()}
 if($Empty){$RegistryRoot.DeleteSubKey($Path,$false)}
}
function UninstallStandalone([string]$Root){
 if((ReadCurrentInstall) -ine $Root){throw 'Uninstall directory differs from registration'}
 $Registration=$RegistryRoot.OpenSubKey($UninstallKey)
 if(!$Registration){throw 'Installation registration is missing'}
 try{
  $ExpectedManifest=[string]$Registration.GetValue('InstallManifestSha256')
  $ExpectedUninstaller=[string]$Registration.GetValue('UninstallerSha256')
  if([string]$Registration.GetValue('InstallLocation') -ine $Root -or $ExpectedManifest -cnotmatch '^[a-f0-9]{64}$' -or $ExpectedUninstaller -cnotmatch '^[a-f0-9]{64}$'){throw 'Uninstall ownership record is missing or invalid'}
 }finally{$Registration.Dispose()}
 $ManifestFile=ChildPath $Root $InstallManifest
 $ManifestRow=FileRow $Root $InstallManifest
 if($ManifestRow.sha256 -cne $ExpectedManifest){throw 'Installed manifest differs from registration'}
 $Manifest=ReadManifest $ManifestFile
 VerifyFile $ManifestFile $ManifestRow
 $Files=@{}
 foreach($Row in $Manifest.files){$Files[$Row.name]=$Row}
 if(!$Files['开黑搭子.exe'] -or !$Files['resources/app.asar']){throw 'Invalid installation manifest'}
 $UninstallRows=InstallationRegistrationRows ([pscustomobject]@{version=$Manifest.version;target=$Root;manifestSha256=$ExpectedManifest;newFiles=@(@{name=$UninstallerName;sha256=$ExpectedUninstaller});publishFiles=@()})
 StopInstalled $Root $Files
 $Files[$InstallManifest]=$ManifestRow
 $Directories=@{}
 foreach($Name in @($Files.Keys)+@($UninstallerName)){
  try{
   $File=ChildPath $Root $Name
   if(!(Test-Path -LiteralPath $File -PathType Leaf)){continue}
   $Hash=$ExpectedUninstaller;$Length=-1L
   if($Name -ne $UninstallerName){$Hash=$Files[$Name].sha256;$Length=$Files[$Name].bytes}
   InitializeFileIdentity
   if(![RiftBuddyInstallerFile]::DeleteIfMatched($File,$Hash,$Length,'')){continue}
   $Directory=Split-Path -Parent $File
   while($Directory -ine $Root){$Directories[$Directory]=$true;$Directory=Split-Path -Parent $Directory}
  }catch{[Console]::WriteLine('保留无法验证或删除的文件：'+$Name)}
 }
 foreach($Directory in @($Directories.Keys|Sort-Object Length -Descending)+@($Root)){
  try{$null=CheckedRoot $Directory;[IO.Directory]::Delete($Directory)}catch{}
 }
 foreach($Index in 0..2){
  try{
   $Link=GetShortcutPath $Index
   if(!(Test-Path -LiteralPath $Link -PathType Leaf)){continue}
   $Executable=Join-Path $Root $(if($Index -eq 2){$UninstallerName}else{'开黑搭子.exe'})
   VerifyShortcutTarget $Link $Executable -Standalone
   [IO.File]::Delete($Link)
   if($Index -gt 0){try{[IO.Directory]::Delete((Split-Path -Parent $Link))}catch{}}
  }catch{[Console]::WriteLine('保留无法验证或删除的快捷方式')}
 }
 RemoveOwnedRegistration $ProductKey (ProductRows $Root)
 RemoveOwnedRegistration $UninstallKey $UninstallRows
}
function GetUninstallGate([string]$Root){
 if(!(Test-Path -LiteralPath $Journal)){return $MutexName}
 $Record=ReadTransaction
 if($Record.phase -eq 'Committed'){return $MutexName}
 if($Record.phase -eq 'RemovingOld' -and $Record.existing -and $Record.old -ieq $Root -and $Record.ownerPid -gt 0){
  $SavedUninstaller=ChildPath $Record.backup ('files/'+$UninstallerName)
  $ActualChild=Get-CimInstance Win32_Process -Filter ('ProcessId='+$PID)
  $Launcher=Get-CimInstance Win32_Process -Filter ('ProcessId='+$ActualChild.ParentProcessId)
  if($Launcher -and $Launcher.ParentProcessId -eq $Record.ownerPid -and $Launcher.ExecutablePath -ieq $SavedUninstaller){
   $Row=$Record.oldFiles|Where-Object {$_.name -eq $UninstallerName}
   VerifyFile $SavedUninstaller $Row
   return 'controlled'
  }
 }
 throw 'An interrupted installation must be recovered before uninstall'
}
function PublishShortcut($Record,[int]$Index,$Row,[string]$Source){
 $Temporary=ShortcutTemporary $Record.id $Index
 if(Test-Path -LiteralPath $Temporary -PathType Leaf){[IO.File]::Delete($Temporary)}
 $Destination=$ShortcutFiles[$Index]
 DurableCopy $Source $Destination $Temporary $Row -Replace:(Test-Path -LiteralPath $Destination -PathType Leaf)
 VerifyFile $Destination $Row
}
function MatchesPublishedFile($Record,$Row,[string]$File,[string]$Identity){
 if(!$Identity -or (Test-Path -LiteralPath (ChildPath $Record.publishRoot $Row.name))){return $false}
 # A same-volume move consumes the source and preserves its file identity.
 # A duplicate created outside the transaction can match the hash alone.
 return ((Test-Path -LiteralPath $File -PathType Leaf) -and (GetFileIdentity $File) -ceq $Identity -and (MatchesFile $File $Row))
}
function RestoreTransaction($Record){
 CheckTransaction $Record
 $BackupPlan=BackupPlan $Record
 CheckDirectoryPlan $Record.backup $BackupPlan @('working.tmp')
 CheckDirectoryPlan $Record.publishRoot (DirectoryPlan $Record.publishRoot $Record.newFiles) @('working.tmp')
 foreach($Row in $BackupPlan.files.Values){VerifyFile (ChildPath $Record.backup $Row.name) $Row}
 $Snapshots=Import-Clixml -LiteralPath (ChildPath $Record.backup 'registration.xml')
 CheckRegistryRecovery $Snapshots $Record
 $Integration=FileRowsByName $Record.integrationFiles $Record.backup
 $MayHavePublished=$Record.phase -in @('Publishing','Integrating')
 $PublishedIdentities=@{}
 foreach($Entry in $Record.publishFiles){$PublishedIdentities[$Entry.name]=$Entry.identity}
 # Check all conflicts before touching any owned path. Unrelated files elsewhere
 # in the chosen directories are left in place.
 foreach($Row in $Record.newFiles){
  if(!$MayHavePublished){break}
  $File=ChildPath $Record.target $Row.name
  if((Test-Path -LiteralPath $File) -and !(MatchesPublishedFile $Record $Row $File $PublishedIdentities[$Row.name])){throw ('Unknown target file conflict: '+$File)}
 }
 foreach($Row in $Record.oldFiles){
  $File=ChildPath $Record.old $Row.name
  if((Test-Path -LiteralPath $File) -and !(MatchesFile $File $Row) -and !($MayHavePublished -and $Record.target -ieq $Record.old -and $PublishedIdentities[$Row.name])){throw ('Unknown previous file conflict: '+$File)}
 }
 foreach($Index in 0..2){
  $Link=$ShortcutFiles[$Index]
  if((Test-Path -LiteralPath $Link) -and !(MatchesFile $Link $Integration["shortcuts/$Index.lnk"]) -and !(MatchesFile $Link $Integration["next-shortcuts/$Index.lnk"])){throw ('Unknown shortcut conflict: '+$Link)}
 }
 if($MayHavePublished){
  foreach($Row in $Record.newFiles){
   $File=ChildPath $Record.target $Row.name
   if(Test-Path -LiteralPath $File){
    $Identity=$PublishedIdentities[$Row.name]
    $Source=ChildPath $Record.publishRoot $Row.name
    if(!$Identity -or (Test-Path -LiteralPath $Source) -or ![RiftBuddyInstallerFile]::DeleteIfMatched($File,$Row.sha256,$Row.bytes,$Identity)){throw ('Unknown target file conflict: '+$File)}
   }
  }
 }
 # Record the point after new files are gone, before old files can reappear at
 # the same paths. A second interruption can then resume restoring old files.
 SaveTransaction $Record 'RestoringOld'
 $Pending=ChildPath $Record.backup 'working.tmp'
 if(Test-Path -LiteralPath $Pending -PathType Leaf){[IO.File]::Delete($Pending)}
 foreach($Row in $Record.oldFiles){
  $File=ChildPath $Record.old $Row.name
  if(!(MatchesFile $File $Row)){DurableCopy (ChildPath $Record.backup ('files/'+$Row.name)) $File $Pending $Row}
 }
 foreach($Index in 0..2){
  $Link=$ShortcutFiles[$Index];$Row=$Integration["shortcuts/$Index.lnk"]
  if($Row){if(!(MatchesFile $Link $Row)){PublishShortcut $Record $Index $Row (ChildPath $Record.backup $Row.name)}}
  elseif(Test-Path -LiteralPath $Link -PathType Leaf){[IO.File]::Delete($Link)}
 }
 # Preserve an earlier verification error for one registration without skipping
 # restoration of other values and files.
 foreach($Snapshot in $Snapshots){RestoreRegistration $Snapshot}
 SaveTransaction $Record 'RolledBack'
 ClearTransaction $Record
}
function InvokeOldUninstaller([string]$Executable,[string]$Root){
 # Assign the process to the kill-on-close job during CreateProcess. If this
 # lifecycle dies, Windows terminates the uninstaller and its StopOnly helper.
 $WorkingDirectory=[IO.Directory]::GetCurrentDirectory()
 [IO.Directory]::SetCurrentDirectory($PSHOME)
 try{Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
public static class RiftBuddyInstallerJob {
 [StructLayout(LayoutKind.Sequential)]
 struct BasicLimits {
  public long ProcessTime, JobTime;
  public uint Flags;
  public UIntPtr MinWorkingSet, MaxWorkingSet;
  public uint ProcessLimit;
  public UIntPtr Affinity;
  public uint Priority, Scheduling;
 }
 [StructLayout(LayoutKind.Sequential)]
 struct IoCounters { public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes; }
 [StructLayout(LayoutKind.Sequential)]
 struct Limits {
  public BasicLimits Basic;
  public IoCounters Io;
  public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
 }
 [StructLayout(LayoutKind.Sequential)]
 struct Startup {
  public uint Size;
  public IntPtr Reserved, Desktop, Title;
  public uint X, Y, Width, Height, XCount, YCount, Fill, Flags;
  public ushort Show, ReservedSize;
  public IntPtr ReservedData, Input, Output, Error;
 }
 [StructLayout(LayoutKind.Sequential)]
 struct StartupEx { public Startup Base; public IntPtr Attributes; }
 [StructLayout(LayoutKind.Sequential)]
 struct ProcessInfo { public IntPtr Process, Thread; public uint Id, ThreadId; }
 [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
 static extern IntPtr CreateJobObject(IntPtr security, string name);
 [DllImport("kernel32.dll", SetLastError=true)]
 static extern bool SetInformationJobObject(IntPtr job, int kind, ref Limits limits, int size);
 [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
 static extern bool CreateProcess(string file, StringBuilder command, IntPtr processSecurity,
  IntPtr threadSecurity, bool inheritHandles, uint flags, IntPtr environment, string directory,
  ref StartupEx startup, out ProcessInfo info);
 [DllImport("kernel32.dll", SetLastError=true)]
 static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
 [DllImport("kernel32.dll", SetLastError=true)]
 static extern bool UpdateProcThreadAttribute(IntPtr list, uint flags, IntPtr attribute,
  IntPtr value, IntPtr size, IntPtr previous, IntPtr returnSize);
 [DllImport("kernel32.dll")]
 static extern void DeleteProcThreadAttributeList(IntPtr list);
 [DllImport("kernel32.dll", SetLastError=true)]
 static extern uint WaitForSingleObject(IntPtr handle, uint time);
 [DllImport("kernel32.dll", SetLastError=true)]
 static extern bool GetExitCodeProcess(IntPtr process, out uint code);
 [DllImport("kernel32.dll")]
 static extern bool CloseHandle(IntPtr handle);
 static void Check(bool success) { if (!success) throw new Win32Exception(Marshal.GetLastWin32Error()); }
 public static uint Run(string file, string root) {
  IntPtr job = CreateJobObject(IntPtr.Zero, null);
  Check(job != IntPtr.Zero);
  ProcessInfo child = new ProcessInfo();
  IntPtr list = IntPtr.Zero;
  IntPtr jobList = IntPtr.Zero;
  bool initialized = false;
  try {
   Limits limits = new Limits();
   limits.Basic.Flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
   Check(SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(typeof(Limits))));
   IntPtr attributeSize = IntPtr.Zero;
   InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref attributeSize);
   list = Marshal.AllocHGlobal(attributeSize);
   initialized = InitializeProcThreadAttributeList(list, 1, 0, ref attributeSize);
   Check(initialized);
   jobList = Marshal.AllocHGlobal(IntPtr.Size);
   Marshal.WriteIntPtr(jobList, job);
   // PROC_THREAD_ATTRIBUTE_JOB_LIST is available on supported Windows 10/11.
   Check(UpdateProcThreadAttribute(list, 0, new IntPtr(0x0002000d), jobList,
    new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero));
   StartupEx startup = new StartupEx();
   startup.Base.Size = (uint)Marshal.SizeOf(typeof(StartupEx));
   startup.Base.Flags = 1; // STARTF_USESHOWWINDOW, SW_HIDE
   startup.Attributes = list;
   // CREATE_NO_WINDOW | EXTENDED_STARTUPINFO_PRESENT
   Check(CreateProcess(file, new StringBuilder("\"" + file + "\" /S _?=" + root),
    IntPtr.Zero, IntPtr.Zero, false, 0x08080000, IntPtr.Zero, root, ref startup, out child));
   Check(WaitForSingleObject(child.Process, uint.MaxValue) == 0);
   uint code;
   Check(GetExitCodeProcess(child.Process, out code));
   return code;
  } finally {
   CloseHandle(job);
   if (initialized) DeleteProcThreadAttributeList(list);
   if (list != IntPtr.Zero) Marshal.FreeHGlobal(list);
   if (jobList != IntPtr.Zero) Marshal.FreeHGlobal(jobList);
   if (child.Thread != IntPtr.Zero) CloseHandle(child.Thread);
   if (child.Process != IntPtr.Zero) CloseHandle(child.Process);
  }
 }
}
'@
 }finally{[IO.Directory]::SetCurrentDirectory($WorkingDirectory)}
 return [RiftBuddyInstallerJob]::Run($Executable,$Root)
}
function WaitForOldUninstaller($Record){
 if(!$Record.existing -or $Record.phase -ne 'RemovingOld'){return}
 $Executable=ChildPath $Record.backup ('files/'+$UninstallerName)
 # Wait for Windows to finish terminating the saved executable if the previous
 # PowerShell process was killed while its job was active.
 $Deadline=[DateTime]::UtcNow.AddSeconds(10)
 do{
  $Running=@(Get-CimInstance Win32_Process|Where-Object {$_.ExecutablePath -ieq $Executable})
  if(!$Running.Count){return}
  Start-Sleep -Milliseconds 100
 }while([DateTime]::UtcNow -lt $Deadline)
 throw 'Previous uninstaller has not stopped; installation recovery will wait for it'
}
function FailureReason([string]$Message){
 switch -Regex ($Message){
  'Incremental base changed' {return '增量补丁与本机版本不匹配，请下载完整安装包。'}
  'Payload integrity check failed|Block patch' {return '安装文件校验未通过，请重新下载安装包。'}
  'Unsafe installation directory|Installation links|Payload links|Target contains an existing file|Target file remains' {return '安装位置不适用，请选择独立的开黑搭子文件夹。'}
  'Previous uninstaller is missing|Previous application identity is incomplete|Modified previous file' {return '旧版程序不完整或文件已修改，请保留现有目录和文件，并选择新的独立安装位置或恢复旧版文件后重试。'}
  'Previous uninstallation failed|Previous application files are still present' {return '旧版卸载未完成，请关闭开黑搭子后重试。'}
  'registration has nested entries' {return '旧版安装信息异常，请保留现有程序并反馈此错误。'}
  'denied|拒绝访问|being used by another process|另一进程' {return '文件被占用或没有写入权限，请关闭开黑搭子后重试。'}
  default {return '请保留详细原因后重试，或使用完整安装包修复。'}
 }
}
$InstallManifest='rift-buddy-install.json'
$UninstallerName='卸载开黑搭子.exe'
$Mutex=$null
$OwnsMutex=$false
try {
 # Resolve packaged files next to the embedded script. Repeating the temp path
 # in nsExec can truncate the command before the block descriptor is supplied.
 if($PackageMode){
  $StagedDir=Join-Path $PSScriptRoot 'new'
  $FailureFile=Join-Path $PSScriptRoot 'failure.txt'
  $ResultFile=Join-Path $PSScriptRoot 'installed-dir.txt'
  if($PackageMode -ne 'Full'){
   $BaseManifest=Join-Path $PSScriptRoot 'base-install.json'
   $RestartFile=Join-Path $PSScriptRoot 'restart-old.txt'
  }
  if($PackageMode -eq 'Blocks'){$BlockPatch=Join-Path $PSScriptRoot 'block-patch.json'}
 }
 if($RegistryId -notmatch '^[A-Za-z0-9-]{1,80}$'){throw 'Invalid registry identity'}
 if(!$ShortcutName -or $ShortcutName -match '[\\/:*?"<>|\r\n$]'){throw 'Invalid shortcut identity'}
 $Target=CheckedRoot $InstallDir
 if($TransactionStateRoot -and $RegistryId -cnotmatch '^RiftBuddy-Fixture-[a-f0-9]{10}$'){throw 'Installation state override is restricted to isolated fixtures'}
 $PrivateState=if($TransactionStateRoot){$TransactionStateRoot}else{Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'RiftBuddy-Installer'}
 $StateRoot=CheckedRoot (Join-Path $PrivateState $RegistryId)
 if(Overlaps $StateRoot $Target){throw 'Installation overlaps transaction state'}
 $Journal=ChildPath $StateRoot 'transaction.json'
 $UserSid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 $MutexName='Global\RiftBuddy-install-'+$UserSid+'-'+$RegistryId.ToLowerInvariant()
 if($UninstallGateFile){[IO.File]::WriteAllText($UninstallGateFile,(GetUninstallGate $Target),[Text.Encoding]::Unicode);exit 0}
 if($StopOnly -and !$StandaloneUninstall){StopInstalled $Target;exit 0}
 $Mutex=[Threading.Mutex]::new($false,$MutexName)
 try{$OwnsMutex=$Mutex.WaitOne(0)}catch [Threading.AbandonedMutexException]{$OwnsMutex=$true}
 if(!$OwnsMutex){throw 'Another installation already owns this product transaction'}
 $RegistryRoot=[Microsoft.Win32.RegistryKey]::OpenBaseKey([Microsoft.Win32.RegistryHive]::CurrentUser,[Microsoft.Win32.RegistryView]::Registry32)
 $ProductKey='Software\'+$RegistryId
 $UninstallKey='Software\Microsoft\Windows\CurrentVersion\Uninstall\'+$RegistryId
 if($StandaloneUninstall){
  if((Test-Path -LiteralPath $Journal) -and (ReadTransaction).phase -ne 'Committed'){throw 'An interrupted installation must be recovered before uninstall'}
  UninstallStandalone $Target
  exit 0
 }
 $Stage=CheckedRoot $StagedDir
 if(Overlaps $Target $Stage){throw 'Staging overlaps installation'}
 if(Overlaps $StateRoot $Stage){throw 'Installation overlaps transaction state'}
 $ShortcutFiles=@(foreach($Index in 0..2){GetShortcutPath $Index})
 $Resume=$null
 if(Test-Path -LiteralPath $Journal){
  try{
   $Resume=ReadTransaction
   if($Resume.phase -eq 'Committed'){
    try{ClearTransaction $Resume}catch{[Console]::WriteLine('安装成功，临时备份尚未清理：'+$Resume.backup)}
   }elseif($Resume.phase -in @('Preparing','RolledBack')){
    ClearTransaction $Resume -Preparing:($Resume.phase -eq 'Preparing')
   }else{
    WaitForOldUninstaller $Resume
    RestoreTransaction $Resume
   }
  }catch{
   throw ('安装未完成，自动恢复尚未完成。请保留事务文件和备份。'+[Environment]::NewLine+'事务位置：'+$Journal+[Environment]::NewLine+'详细原因：'+$_.Exception.Message)
  }
 }
 $StageManifest=ChildPath $Stage $InstallManifest
 $Manifest=ReadManifest $StageManifest
 $ManifestRow=FileRow $Stage $InstallManifest
 if($Resume -and $Resume.manifestSha256 -ceq $ManifestRow.sha256 -and (!$ExplicitInstallDir -or $Target -ieq $Resume.target)){
  $Target=$Resume.target
  if($Resume.phase -eq 'Committed'){
   $AlreadyCommitted=$false
   try{CheckCommittedPayload $Resume;$AlreadyCommitted=$true}catch{}
   if($AlreadyCommitted){
    if($ResultFile){[IO.File]::WriteAllText($ResultFile,$Target,[Text.Encoding]::Unicode)}
    exit 0
   }
  }
 }
 if(Test-Path -LiteralPath $Journal){throw 'Installation backup cleanup is pending'}
 $RegisteredInstall=ReadCurrentInstall
 $Old=if($RegisteredInstall){CheckedRoot $RegisteredInstall}elseif($Resume -and $Resume.phase -ne 'Committed'){$Resume.old}elseif($PreviousInstallDir){CheckedRoot $PreviousInstallDir}else{$Target}
 if((Overlaps $Target $Stage) -or (Overlaps $Old $Stage) -or (Overlaps $StateRoot $Target) -or (Overlaps $StateRoot $Old) -or ($Target -ine $Old -and (Overlaps $Target $Old))){throw 'Staging overlaps installation'}
 if($BlockPatch -and !$BaseManifest){throw 'Block patch requires an incremental base'}
 if($BaseManifest){
  $Base=ReadManifest $BaseManifest
  $InstalledFile=ChildPath $Old $InstallManifest
  $Installed=ReadManifest $InstalledFile
  $InstalledHash=FileSha $InstalledFile
  if($Installed.version -eq $Manifest.version -and $InstalledHash -ceq $ManifestRow.sha256){
   foreach($Row in $Manifest.files){VerifyFile (ChildPath $Old $Row.name) $Row}
   if(!(Test-Path -LiteralPath (ChildPath $Old $UninstallerName) -PathType Leaf)){throw 'Previous uninstaller is missing; repair the existing installation first'}
   CheckRegistration $ProductKey (ProductRows $Old)
   CheckRegistration $UninstallKey (RegistrationRows $Manifest.version $Old)
   if(!$ExplicitInstallDir -or $Target -ieq $Old){
    if($ResultFile){[IO.File]::WriteAllText($ResultFile,$Old,[Text.Encoding]::Unicode)}
    exit 0
   }
  }else{
   if($Installed.version -ne $Base.version -or $InstalledHash -ne (FileSha $BaseManifest)){throw 'Incremental base changed; use full installer'}
   if($BlockPatch){RestoreBlocks $BlockPatch $Base $Manifest $Old $Stage}
  }
  foreach($Row in $Manifest.files){$Destination=ChildPath $Stage $Row.name;if(!(Test-Path -LiteralPath $Destination)){$Original=ChildPath $Old $Row.name;VerifyFile $Original $Row;CopyExact $Original $Destination}}
 }
 foreach($Row in $Manifest.files){VerifyFile (ChildPath $Stage $Row.name) $Row}
 $StagedUninstaller=ChildPath $Stage $UninstallerName
 if(!(Test-Path -LiteralPath $StagedUninstaller -PathType Leaf)){throw 'Staged uninstaller is missing'}
 $UninstallerRow=FileRow $Stage $UninstallerName
 if($UninstallerRow.bytes -lt 1024){throw 'Staged uninstaller is invalid'}
 $NewFiles=@($Manifest.files)+$ManifestRow+$UninstallerRow
 $Uninstaller=ChildPath $Old $UninstallerName
 $Existing=(Test-Path -LiteralPath $Uninstaller -PathType Leaf)
 $OldFiles=@()
 $OldVersion=''
 $OldManifestSha256=''
 if($Existing){
  if(!(Test-Path -LiteralPath (ChildPath $Old 'resources/app.asar') -PathType Leaf)){throw 'Previous application identity is incomplete'}
  $OldManifest=ChildPath $Old $InstallManifest
  if(Test-Path -LiteralPath $OldManifest -PathType Leaf){
   $OldData=ReadManifest $OldManifest
   $OldVersion=$OldData.version
   $OldManifestSha256=FileSha $OldManifest
   foreach($Row in $OldData.files){
    $Candidate=ChildPath $Old $Row.name
    if((Test-Path -LiteralPath $Candidate) -and !(MatchesFile $Candidate $Row)){throw ('Modified previous file: '+$Row.name)}
   }
   $OldNames=@($OldData.files|ForEach-Object {$_.name})+@($InstallManifest,$UninstallerName)
  }else{
   # Historical installers predate the manifest. Their own enumerated
   # uninstaller remains authoritative. Snapshot regular files for rollback.
   $OldNames=@(ExistingItems $Old|Where-Object {!$_.PSIsContainer}|ForEach-Object {$_.FullName.Substring($Old.Length+1).Replace('\','/')})
  }
  $OldFiles=@(foreach($Name in $OldNames){if(Test-Path -LiteralPath (ChildPath $Old $Name) -PathType Leaf){FileRow $Old $Name}})
 }elseif(Test-Path -LiteralPath (ChildPath $Old '开黑搭子.exe')){
  throw 'Previous uninstaller is missing; repair the existing installation first'
 }
 $PreviousFiles=FileRowsByName $OldFiles $Old
 foreach($Row in $NewFiles){
  $File=ChildPath $Target $Row.name
  if((Test-Path -LiteralPath $File) -and ($Target -ine $Old -or !$PreviousFiles[$Row.name])){throw ('Target contains an existing file: '+$Row.name)}
 }
 $Id=[Guid]::NewGuid().ToString('N')
 $Backup=CheckedRoot ($Old+'.rollback-'+$Id)
 $PublishRoot=CheckedRoot ($Target+'.staged-'+$Id)
 if((Test-Path -LiteralPath $Backup) -or (Test-Path -LiteralPath $PublishRoot)){throw 'Transaction staging paths already exist'}
 $RegistrationRows=InstallationRegistrationRows ([pscustomobject]@{version=$Manifest.version;target=$Target;manifestSha256=$ManifestRow.sha256;newFiles=$NewFiles;publishFiles=@()})
 $RegistrationBackups=@((ReadRegistration $ProductKey @('InstallDir')),(ReadRegistration $UninstallKey @($RegistrationRows|ForEach-Object {$_.name})))
 if(!$OldVersion -and $Existing){$OldVersion=($RegistrationBackups[1].values|Where-Object {$_.name -eq 'DisplayVersion'}|Select-Object -First 1).value}
 $RegistrationBytes=[Text.Encoding]::UTF8.GetBytes([Management.Automation.PSSerializer]::Serialize($RegistrationBackups,20))
 $SHA=[Security.Cryptography.SHA256]::Create()
 try{$RegistrationHash=[BitConverter]::ToString($SHA.ComputeHash($RegistrationBytes)).Replace('-','').ToLowerInvariant()}finally{$SHA.Dispose()}
 $IntegrationFiles=@(@{name='registration.xml';bytes=$RegistrationBytes.Length;sha256=$RegistrationHash})
 foreach($Index in 0..2){
  $File=$ShortcutFiles[$Index]
  if(Test-Path -LiteralPath $File){
   VerifyShortcutTarget $File (Join-Path $Old $(if($Index -eq 2){$UninstallerName}else{'开黑搭子.exe'}))
   $Row=FileRow (Split-Path -Parent $File) (Split-Path -Leaf $File)
   $Row.name="shortcuts/$Index.lnk"
   $IntegrationFiles+=$Row
  }
 }
 $Transaction=[pscustomobject]@{
  schema=1;product=$RegistryId;shortcut=$ShortcutName;appId='rift-buddy';id=$Id;phase='Preparing';
  old=$Old;target=$Target;backup=$Backup;publishRoot=$PublishRoot;existing=$Existing;
  oldVersion=$OldVersion;oldManifestSha256=$OldManifestSha256;version=$Manifest.version;manifestSha256=$ManifestRow.sha256;ownerPid=$PID;
  oldFiles=$OldFiles;newFiles=$NewFiles;integrationFiles=$IntegrationFiles;publishFiles=@()
 }
 CheckTransaction $Transaction
 SaveTransaction $Transaction 'Preparing'
 try {
  $null=New-Item -ItemType Directory -Path $Backup
  $null=New-Item -ItemType Directory -Path $PublishRoot
  $Pending=ChildPath $Backup 'working.tmp'
  $RegistrationFile=ChildPath $Backup 'registration.xml'
  $Stream=[IO.FileStream]::new($Pending,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None,65536,[IO.FileOptions]::WriteThrough)
  try{$Stream.Write($RegistrationBytes,0,$RegistrationBytes.Length);$Stream.Flush($true)}finally{$Stream.Dispose()}
  PublishFile $Pending $RegistrationFile $IntegrationFiles[0]
  foreach($Index in 0..2){
   $Row=$IntegrationFiles|Where-Object {$_.name -eq "shortcuts/$Index.lnk"}
   if($Row){DurableCopy $ShortcutFiles[$Index] (ChildPath $Backup $Row.name) $Pending $Row}
   $Next=ChildPath $Backup "next-shortcuts/$Index.lnk"
   ChildDirectories $Next
   WriteShortcut $Next (Join-Path $Target $(if($Index -eq 2){$UninstallerName}else{'开黑搭子.exe'}))
   $Handle=[IO.File]::Open($Next,[IO.FileMode]::Open,[IO.FileAccess]::Write,[IO.FileShare]::None)
   try{$Handle.Flush($true)}finally{$Handle.Dispose()}
   $Transaction.integrationFiles+=FileRow $Backup "next-shortcuts/$Index.lnk"
  }
  foreach($Row in $OldFiles){DurableCopy (ChildPath $Old $Row.name) (ChildPath $Backup ('files/'+$Row.name)) $Pending $Row}
  $Transaction.publishFiles=@(foreach($Row in $NewFiles){
   $StagedFile=ChildPath $PublishRoot $Row.name
   DurableCopy (ChildPath $Stage $Row.name) $StagedFile (ChildPath $PublishRoot 'working.tmp') $Row
   @{name=$Row.name;identity=(GetFileIdentity $StagedFile)}
  })
  if($Existing){StopInstalled $Old}
  SaveTransaction $Transaction 'RemovingOld'
  if($Existing){
   $Executable=ChildPath $Backup ('files/'+$UninstallerName)
   VerifyFile $Executable $PreviousFiles[$UninstallerName]
   if((InvokeOldUninstaller $Executable $Old) -ne 0){throw 'Previous uninstallation failed'}
   if(Test-Path -LiteralPath $Uninstaller){
    VerifyFile $Uninstaller $PreviousFiles[$UninstallerName]
    [IO.File]::Delete($Uninstaller)
   }
   if(Test-Path -LiteralPath (ChildPath $Old 'resources/app.asar')){throw 'Previous application files are still present'}
  }
  foreach($Row in $NewFiles){if(Test-Path -LiteralPath (ChildPath $Target $Row.name)){throw ('Target file remains after uninstall: '+$Row.name)}}
  SaveTransaction $Transaction 'Publishing'
  $Published=0
  foreach($Row in $NewFiles){
   if($Row.name -eq '卸载开黑搭子.exe'){
    # The uninstall entry points become visible after all application files.
    if($Published -ne $NewFiles.Count-1){throw 'Unexpected uninstaller file order'}
   }
   $From=ChildPath $PublishRoot $Row.name
   $Destination=ChildPath $Target $Row.name
   PublishFile $From $Destination $Row
   $Published++
  }
  SaveTransaction $Transaction 'Integrating'
  foreach($Index in 0..2){
   $Before=$IntegrationFiles|Where-Object {$_.name -eq "shortcuts/$Index.lnk"}
   if((Test-Path -LiteralPath $ShortcutFiles[$Index]) -and !(MatchesFile $ShortcutFiles[$Index] $Before)){throw ('Unknown shortcut conflict: '+$ShortcutFiles[$Index])}
   $Row=$Transaction.integrationFiles|Where-Object {$_.name -eq "next-shortcuts/$Index.lnk"}
   PublishShortcut $Transaction $Index $Row (ChildPath $Backup $Row.name)
  }
  WriteRegistration $ProductKey (ProductRows $Target)
  WriteRegistration $UninstallKey $RegistrationRows
  VerifyInstalled $Transaction
  SaveTransaction $Transaction 'Committed'
 }catch{
  $Failure=$_.Exception.Message
  $Phase=$Transaction.phase
  try{
   if($Phase -eq 'Preparing'){ClearTransaction $Transaction -Preparing}else{WaitForOldUninstaller $Transaction;RestoreTransaction $Transaction}
  }catch{
   throw ('安装未完成，自动恢复尚未完成。请保留备份并反馈此错误。'+[Environment]::NewLine+'备份位置：'+$Backup+[Environment]::NewLine+'详细原因：'+$Failure+'；'+$_.Exception.Message)
  }
  $RecoveryMessage=if($Existing -and $Phase -ne 'Preparing'){'已恢复旧版程序、快捷方式和安装信息。'}elseif($Phase -eq 'Integrating'){'已撤回本次新增的程序、快捷方式和安装信息。'}else{'原有程序未改动，本次写入已撤回。'}
  if($Existing -and $RestartFile -and $BaseManifest -and $Phase -ne 'Preparing'){
   try {
    $InstalledManifest=ChildPath $Old $InstallManifest
    if((FileSha $InstalledManifest) -cne (FileSha $BaseManifest) -or $Base.files.name -notcontains '开黑搭子.exe'){throw 'Previous application identity is incomplete'}
    foreach($Row in $Base.files){VerifyFile (ChildPath $Old $Row.name) $Row}
    [IO.File]::WriteAllText($RestartFile,$Old,[Text.Encoding]::Unicode)
    $RecoveryMessage+=' 确认后将重新启动旧版。'
   }catch{}
  }
  throw ('安装未完成。'+$RecoveryMessage+[Environment]::NewLine+(FailureReason $Failure)+[Environment]::NewLine+'详细原因：'+$Failure)
 }
 try{ClearTransaction $Transaction}catch{[Console]::WriteLine('安装成功，临时备份尚未清理：'+$Backup)}
 if($ResultFile){[IO.File]::WriteAllText($ResultFile,$Target,[Text.Encoding]::Unicode)}
 exit 0
} catch {
 $Failure=$_.Exception.Message
 if(!$Failure.StartsWith('安装未完成')){$Failure='安装未完成，原有程序未改动。'+[Environment]::NewLine+(FailureReason $Failure)+[Environment]::NewLine+'详细原因：'+$Failure}
 if($FailureFile){try{[IO.File]::WriteAllText($FailureFile,$Failure,[Text.Encoding]::Unicode)}catch{}}
 [Console]::Error.WriteLine($Failure)
 exit 1
}finally{
 if($RegistryRoot){$RegistryRoot.Dispose()}
 if($OwnsMutex){$Mutex.ReleaseMutex()}
 if($Mutex){$Mutex.Dispose()}
}
