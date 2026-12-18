#Requires -Version 5.1
# Optional Windows fallback for browsers without the single-file picker.
# Run from a normal PowerShell window using the reviewed source directory.
#   .\Setup-File-Helper.ps1
#   .\Setup-File-Helper.ps1 -Unregister
[CmdletBinding(DefaultParameterSetName='Install')]
param(
    [Parameter(ParameterSetName='Install')][string]$ExtensionId,
    [Parameter(Mandatory=$true, ParameterSetName='Remove')][switch]$Unregister
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw 'This optional helper requires Windows.' }

$hostName = 'com.positioncheck.file'
$registryPath = 'Software\Google\Chrome\NativeMessagingHosts\' + $hostName
$hive = [Microsoft.Win32.Registry]::CurrentUser
$root = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'PositionCheck\FileHelper'
$utf8 = [System.Text.UTF8Encoding]::new($false)

function Get-RegisteredHelper {
    $key = $hive.OpenSubKey($registryPath)
    if ($null -eq $key) { return }
    try {
        $value = $key.GetValue('', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if ($null -eq $value) { return }
        # Only recognize our own generation directories, never an arbitrary registration.
        $pattern = '^' + [regex]::Escape($root) + '\\[0-9a-f]{32}\\com\.positioncheck\.file\.json\z'
        if ($key.GetValueKind('') -ne 'String' -or $value -notmatch $pattern) {
            throw 'A different registration already uses this name. Nothing changed.'
        }
        return [string]$value
    } finally { $key.Dispose() }
}

$previous = Get-RegisteredHelper
if ($Unregister) {
    if (!$previous) { Write-Host 'No Position Check helper is registered for this user.'; return }
    $key = $hive.OpenSubKey($registryPath, $true)
    try {
        if (!$key -or $key.GetValue('') -ne $previous) { throw 'Registration changed. Try again.' }
        $key.DeleteValue('')
    } finally { if ($key) { $key.Dispose() } }
    Write-Host 'Registration removed. Previous helper files, snapshots and cloud copies remain.'
    return
}

function Assert-LocalPath([string]$Path, [switch]$AllowMissing) {
    if ($Path -notmatch '^[a-z]:\\' -or $Path.Substring(2) -match '[:*?"<>|/]|~[0-9]|[. ](\\|$)' -or
        [IO.Path]::GetFullPath($Path) -ne $Path) {
        throw 'Use an absolute local path with no network, short-name or relative components.'
    }
    $drive = [IO.DriveInfo]::new($Path.Substring(0,3))
    if ($drive.DriveType -ne 'Fixed' -or $drive.DriveFormat -ne 'NTFS') {
        throw 'Select a locally stored NTFS folder. Network drives and virtual drives are unsupported.'
    }
    $part = $drive.RootDirectory.FullName
    foreach ($segment in $Path.Substring(3).Split('\')) {
        $part = [IO.Path]::Combine($part,$segment)
        try { $attrs = [IO.File]::GetAttributes($part) }
        catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] {
            if ($AllowMissing) { return }
            throw
        }
        if ($attrs -band [IO.FileAttributes]::ReparsePoint) {
            throw 'Use a local folder without symlinks, junctions or cloud placeholders.'
        }
    }
}

function Select-SnapshotPath([string]$Kind,[string]$Existing) {
    if ($Existing) {
        Write-Host "Previous $Kind file: $Existing"
        $keep = (Read-Host 'Type KEEP to reuse this file, or press Enter to select a new folder').Trim()
        if ($keep -eq 'KEEP') {
            Assert-LocalPath $Existing -AllowMissing
            if ([IO.Path]::GetFileName($Existing) -cne 'Position-Check.json' -or
                ![IO.Directory]::Exists([IO.Path]::GetDirectoryName($Existing)) -or
                [IO.Directory]::Exists($Existing)) { throw 'Invalid previous destination.' }
            return $Existing
        }
        if ($keep) { throw 'Cancelled.' }
    }
    $dialog = [System.Windows.Forms.FolderBrowserDialog]::new()
    try {
        $dialog.Description = if ($Kind -eq 'local') {
            'Local only. Select an existing private folder outside any synced folders.'
        } else {
            'Cloud. Select an existing private, locally mirrored folder synced by your desktop drive app.'
        }
        $dialog.ShowNewFolderButton = $false
        if ($dialog.ShowDialog() -ne [System.Windows.Forms.DialogResult]::OK) { throw 'Cancelled.' }
        $folder = $dialog.SelectedPath
    } finally { $dialog.Dispose() }
    Assert-LocalPath $folder
    if ($folder.Length -le 3 -or ![IO.Directory]::Exists($folder)) { throw 'Choose an existing private subfolder.' }
    $file = [IO.Path]::Combine($folder,'Position-Check.json')
    Assert-LocalPath $file -AllowMissing
    if ([IO.File]::Exists($file) -or [IO.Directory]::Exists($file)) {
        throw 'Position-Check.json already exists. Use a new folder or KEEP the previous destination.'
    }
    return $file
}

if ([Threading.Thread]::CurrentThread.GetApartmentState() -ne 'STA') {
    throw 'Open a normal interactive Windows PowerShell window in STA mode and try again.'
}
Add-Type -AssemblyName System.Windows.Forms
$source = Join-Path $PSScriptRoot 'file-host.cjs'
Assert-LocalPath $source
Assert-LocalPath $root -AllowMissing
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
Assert-LocalPath $node
if ([Diagnostics.FileVersionInfo]::GetVersionInfo($node).FileMajorPart -lt 20) {
    throw 'Install Node.js 20 or newer first.'
}
if ($node -match '[^\x20-\x7e]|[%!&^]' -or $root -match '[%!&^]') {
    throw 'Use a standard Node.js installation and an application-data path without shell metacharacters.'
}
if (!$ExtensionId) { $ExtensionId = (Read-Host 'Paste the 32-letter ID of your installed Position Check extension').Trim() }
if ($ExtensionId -cnotmatch '^[a-p]{32}\z') { throw 'Expected 32 lowercase letters from a through p.' }

$old = @{local=$null;cloud=$null}
if ($previous) {
    $config = Join-Path ([IO.Path]::GetDirectoryName($previous)) 'host-config.json'
    Assert-LocalPath $config
    $old = [IO.File]::ReadAllText($config,$utf8) | ConvertFrom-Json
    if ($old.extensionId -cne $ExtensionId) {
        throw 'Another extension ID is registered. Unregister it explicitly before changing IDs.'
    }
}
Write-Host 'Use only private, existing folders. Local must be outside any cloud sync or backup folder.'
Write-Host 'Cloud requires an already configured desktop sync app with a locally mirrored NTFS folder.'
Write-Host 'This helper cannot verify folder sharing, synchronization or remote delivery.'
$mode = (Read-Host 'Choose allowed destinations: Local, Cloud or Both').Trim()
if ($mode -notin 'local','cloud','both') { throw 'Cancelled.' }
$dest = [ordered]@{extensionId=$ExtensionId;local=$null;cloud=$null}
if ($mode -ne 'cloud') { $dest.local = Select-SnapshotPath 'local' $old.local }
if ($mode -ne 'local') { $dest.cloud = Select-SnapshotPath 'cloud' $old.cloud }
if ($dest.local -and $dest.local -eq $dest.cloud) { throw 'Local and cloud must be different folders.' }

# Use a new directory each time. Registration changes only after every file is ready.
$install = Join-Path $root ([guid]::NewGuid().ToString('N'))
$manifest = Join-Path $install ($hostName + '.json')
$wrapper = Join-Path $install 'run.cmd'
$origin = 'chrome-extension://' + $ExtensionId + '/'
Write-Host "Allowed extension: $origin"
Write-Host "Runtime: $node"
Write-Host "Helper source: $source"
Write-Host "Per-user installation: $install"
Write-Host "Registry value: HKCU\$registryPath (default)"
foreach ($key in 'local','cloud') {
    if ($dest[$key]) { Write-Host "$key file: $($dest[$key])" }
}
Write-Host 'When requested by this extension the helper writes plain JSON including tickers, quantities,'
Write-Host 'CFD directions and observation time. A sync app may upload and retain copies automatically.'
Write-Host 'The installer does not create, delete or overwrite snapshots. Older helper copies remain on updates.'
if ((Read-Host 'Type INSTALL to register this helper for your Windows account') -cne 'INSTALL') {
    Write-Host 'Cancelled. No changes made.'
    return
}

$launcher = @'
@echo off
setlocal EnableExtensions DisableDelayedExpansion
set "NODE_OPTIONS="
set "NODE_PATH="
"{{NODE}}" "%~dp0file-host.cjs" "%~1"
exit /b %errorlevel%
'@
$hostDefinition = [ordered]@{
    name=$hostName
    description='Position Check single-file snapshot writer'
    path=$wrapper
    type='stdio'
    allowed_origins=@($origin)
}
Assert-LocalPath $install -AllowMissing
if ([IO.Directory]::Exists($install)) { throw 'Installation folder collision. Try again.' }
[void][IO.Directory]::CreateDirectory($install)
Assert-LocalPath $install
[IO.File]::Copy($source,(Join-Path $install 'file-host.cjs'),$false)
[IO.File]::WriteAllText((Join-Path $install 'host-config.json'),($dest | ConvertTo-Json),$utf8)
[IO.File]::WriteAllText($wrapper,($launcher.Replace('{{NODE}}',$node) -replace '\r?\n',([Environment]::NewLine)),[Text.Encoding]::ASCII)
[IO.File]::WriteAllText($manifest,($hostDefinition | ConvertTo-Json),$utf8)
if ((Get-RegisteredHelper) -ne $previous) { throw 'Registration changed during setup. Try again.' }
$registry = $hive.CreateSubKey($registryPath)
try { $registry.SetValue('',$manifest,[Microsoft.Win32.RegistryValueKind]::String) }
finally { $registry.Dispose() }
if ((Get-RegisteredHelper) -cne $manifest) { throw 'Registration could not be verified.' }
Write-Host 'Position Check helper registered. Open the extension to activate the desired destination.'
Write-Host 'To disconnect this helper later run .\Setup-File-Helper.ps1 -Unregister'
