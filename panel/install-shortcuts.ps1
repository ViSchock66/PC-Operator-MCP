param(
  [switch]$AutoStart,
  [switch]$RemoveAutoStart
)

$ErrorActionPreference = "Stop"

$panelDir = $PSScriptRoot
$rootDir = Split-Path -Parent $panelDir
$vbsPath = Join-Path $panelDir "launch-panel-hidden.vbs"
$iconPath = Join-Path $panelDir "assets\pc-operator.ico"

if (-not (Test-Path $vbsPath)) { throw "Falta $vbsPath" }
if (-not (Test-Path $iconPath)) {
  $gen = Join-Path $panelDir "assets\generate-icons.ps1"
  if (Test-Path $gen) { & $gen }
}

$wsh = New-Object -ComObject WScript.Shell
$wscriptExe = Join-Path $env:WINDIR "System32\wscript.exe"

function New-AppShortcut {
  param(
    [string]$LinkPath,
    [string]$Arguments,
    [string]$Description
  )
  $dir = Split-Path -Parent $LinkPath
  if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
  $sc = $wsh.CreateShortcut($LinkPath)
  $sc.TargetPath = $wscriptExe
  $sc.Arguments = $Arguments
  $sc.WorkingDirectory = $rootDir
  $sc.IconLocation = "$iconPath,0"
  $sc.Description = $Description
  $sc.Save()
  Write-Output "Acceso directo creado: $LinkPath"
}

$desktopLink = Join-Path ([Environment]::GetFolderPath("Desktop")) "PC Operator MCP.lnk"
$startMenuLink = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\PC Operator MCP.lnk"
$startupLink = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\Startup\PC Operator MCP.lnk"

New-AppShortcut -LinkPath $desktopLink -Arguments "`"$vbsPath`"" -Description "PC Operator MCP - Panel de Control"
New-AppShortcut -LinkPath $startMenuLink -Arguments "`"$vbsPath`"" -Description "PC Operator MCP - Panel de Control"

if ($AutoStart) {
  New-AppShortcut -LinkPath $startupLink -Arguments "`"$vbsPath`" -NoBrowser" -Description "PC Operator MCP - Inicio silencioso en bandeja"
} elseif ($RemoveAutoStart -and (Test-Path $startupLink)) {
  Remove-Item $startupLink -Force
  Write-Output "Autoarranque eliminado: $startupLink"
}
