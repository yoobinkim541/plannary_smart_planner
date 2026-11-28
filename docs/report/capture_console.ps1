# Runs one SQL file through the sqlite3 shell in a real console window and saves a screenshot of that window.
#   powershell -File docs/report/capture_console.ps1 -Sql docs\report\capture_q1.sql -Out docs\report\query1.png
param(
  [Parameter(Mandatory)] [string] $Sql,
  [Parameter(Mandatory)] [string] $Out,
  [int] $Cols = 96,
  [int] $Lines = 22,
  [string] $Sqlite = "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\Google.PlatformTools_Microsoft.Winget.Source_8wekyb3d8bbwe\platform-tools\sqlite3.exe"
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Win {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr h, int attr, out RECT r, int size);
}
'@
[Win]::SetProcessDPIAware() | Out-Null

$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$title = "sqlite3 - planary.db"
$cmd = "title $title & mode con: cols=$Cols lines=$Lines & chcp 65001 >nul & cls & " +
       "echo %CD%^> sqlite3 data\planary.db ^< $Sql & `"$Sqlite`" data\planary.db < $Sql"
$p = Start-Process conhost.exe -ArgumentList "cmd.exe /k $cmd" -WorkingDirectory $root -PassThru
$owner = $null
try {
  for ($i = 0; $i -lt 50 -and -not $owner; $i++) {
    Start-Sleep -Milliseconds 200
    $owner = Get-Process | Where-Object { $_.MainWindowTitle -like "$title*" } | Select-Object -First 1
  }
  if (-not $owner) { throw "console window not found" }
  $h = $owner.MainWindowHandle
  [Win]::SetForegroundWindow($h) | Out-Null
  Start-Sleep -Milliseconds 1500
  $r = New-Object Win+RECT
  [Win]::DwmGetWindowAttribute($h, 9, [ref]$r, 16) | Out-Null   # DWMWA_EXTENDED_FRAME_BOUNDS
  $w = $r.Right - $r.Left; $hh = $r.Bottom - $r.Top
  $bmp = New-Object System.Drawing.Bitmap $w, $hh
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.Left, $r.Top, 0, 0, $bmp.Size)
  $bmp.Save((Join-Path $root $Out), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Output "saved $Out ($w x $hh)"
} finally {
  if ($owner) { Stop-Process -Id $owner.Id -Force -ErrorAction SilentlyContinue }
  Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
}
