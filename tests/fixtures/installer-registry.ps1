# Persistent HKCU test double for runners that deny registry writes. The NSIS
# and PowerShell processes share a fresh fixture file in the test directory.
class FixtureRegistryKey {
 [string]$File
 [string]$Path
 [int]$SubKeyCount
 [int]$ValueCount
 [hashtable]$Values
 FixtureRegistryKey([string]$File,[string]$Path,[hashtable]$Values){
  $this.File=$File;$this.Path=$Path;$this.Values=$Values;$this.ValueCount=$Values.Count;$this.SubKeyCount=$this.GetSubKeyNames().Count
 }
 [void] Save(){
  $Registry=ReadFixtureRegistry $this.File
  $Registry[$this.Path]=$this.Values
  WriteFixtureRegistry $this.File $Registry
  $this.ValueCount=$this.Values.Count
 }
 [string[]] GetValueNames(){return @($this.Values.Keys)}
 [object] GetValue([string]$Name,[object]$Default,[object]$Options){
  if(!$this.Values.ContainsKey($Name)){return $Default}
  return $this.Values[$Name].value
 }
 [Microsoft.Win32.RegistryValueKind] GetValueKind([string]$Name){return $this.Values[$Name].kind}
 [void] SetValue([string]$Name,[object]$Value,[Microsoft.Win32.RegistryValueKind]$Kind){
  $this.Values[$Name]=@{value=$Value;kind=$Kind}
  $this.Save()
 }
 [void] DeleteValue([string]$Name,[bool]$Throw){$this.Values.Remove($Name);$this.Save()}
 [string[]] GetSubKeyNames(){
  $All=ReadFixtureRegistry $this.File
  $Prefix=$this.Path+'\'
  return @($All.Keys|Where-Object {$_.StartsWith($Prefix)}|ForEach-Object {$_.Substring($Prefix.Length)})
 }
 [object] OpenSubKey([string]$Name){
  $All=ReadFixtureRegistry $this.File
  $SubPath=$this.Path+'\'+$Name
  return [FixtureRegistryKey]::new($this.File,$SubPath,$All[$SubPath])
 }
 [object] GetValue([string]$Name){return $this.GetValue($Name,$null,$null)}
 [void] Flush(){}
 [void] Dispose(){}
}
class FixtureRegistry {
 [string]$File
 FixtureRegistry([string]$File){$this.File=$File}
 [object] OpenSubKey([string]$Path){return $this.OpenSubKey($Path,$false)}
 [object] OpenSubKey([string]$Path,[bool]$Writable){
  $Registry=ReadFixtureRegistry $this.File
  if(!$Registry.ContainsKey($Path)){return $null}
  return [FixtureRegistryKey]::new($this.File,$Path,$Registry[$Path])
 }
 [object] CreateSubKey([string]$Path){
  $Key=$this.OpenSubKey($Path,$true)
  if(!$Key){$Key=[FixtureRegistryKey]::new($this.File,$Path,@{});$Key.Save()}
  return $Key
 }
 [void] DeleteSubKey([string]$Path,[bool]$Throw){
  $Registry=ReadFixtureRegistry $this.File
  $Registry.Remove($Path)
  WriteFixtureRegistry $this.File $Registry
 }
 [void] DeleteSubKeyTree([string]$Path,[bool]$Throw){$this.DeleteSubKey($Path,$Throw)}
 [void] Dispose(){}
}
function ReadFixtureRegistry([string]$File){
 if(![IO.File]::Exists($File)){return @{}}
 return [Management.Automation.PSSerializer]::Deserialize([IO.File]::ReadAllText($File))
}
function WriteFixtureRegistry([string]$File,[hashtable]$Registry){
 $Temporary=$File+'.tmp'
 [IO.File]::WriteAllText($Temporary,[Management.Automation.PSSerializer]::Serialize($Registry,20))
 if([IO.File]::Exists($File)){[IO.File]::Replace($Temporary,$File,[NullString]::Value)}else{[IO.File]::Move($Temporary,$File)}
}
