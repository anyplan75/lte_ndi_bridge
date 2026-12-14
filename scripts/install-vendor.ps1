# Windows vendor 설치 (MediaMTX + ffmpeg). PowerShell에서 실행.
$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$Bin = Join-Path $Root 'vendor\win32\bin'
$Lib = Join-Path $Root 'vendor\win32\lib'
New-Item -ItemType Directory -Force -Path $Bin | Out-Null
New-Item -ItemType Directory -Force -Path $Lib | Out-Null

$Ver = 'v1.22.1'
$Url = "https://github.com/bluenviron/mediamtx/releases/download/$Ver/mediamtx_${Ver}_windows_amd64.zip"
$Tmp = Join-Path $env:TEMP "mediamtx-$Ver.zip"
$TmpDir = Join-Path $env:TEMP "mediamtx-$Ver"
Write-Host "== MediaMTX $Ver =="
Invoke-WebRequest -Uri $Url -OutFile $Tmp
if (Test-Path $TmpDir) { Remove-Item -Recurse -Force $TmpDir }
Expand-Archive -Path $Tmp -DestinationPath $TmpDir -Force
Copy-Item (Join-Path $TmpDir 'mediamtx.exe') (Join-Path $Bin 'mediamtx.exe') -Force
Remove-Item -Force $Tmp
Remove-Item -Recurse -Force $TmpDir

Write-Host "== ffmpeg (gyan essentials) =="
$FfZip = Join-Path $env:TEMP 'ffmpeg-essentials.zip'
$FfDir = Join-Path $env:TEMP 'ffmpeg-essentials'
Invoke-WebRequest -Uri 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' -OutFile $FfZip
if (Test-Path $FfDir) { Remove-Item -Recurse -Force $FfDir }
Expand-Archive -Path $FfZip -DestinationPath $FfDir -Force
$FfExe = Get-ChildItem -Path $FfDir -Recurse -Filter 'ffmpeg.exe' | Select-Object -First 1
if (-not $FfExe) { throw 'ffmpeg.exe 를 zip에서 찾지 못했습니다' }
Copy-Item $FfExe.FullName (Join-Path $Bin 'ffmpeg.exe') -Force
Remove-Item -Force $FfZip
Remove-Item -Recurse -Force $FfDir

# portable 앱이 LOCALAPPDATA 도 찾도록 복사
$UserVendor = Join-Path $env:LOCALAPPDATA 'LTE-NDI-Bridge\vendor\bin'
New-Item -ItemType Directory -Force -Path $UserVendor | Out-Null
Copy-Item (Join-Path $Bin 'mediamtx.exe') (Join-Path $UserVendor 'mediamtx.exe') -Force
Copy-Item (Join-Path $Bin 'ffmpeg.exe') (Join-Path $UserVendor 'ffmpeg.exe') -Force

Write-Host "완료: $Bin"
Write-Host "사용자 경로: $UserVendor"
Get-ChildItem $Bin
Get-ChildItem $Lib -ErrorAction SilentlyContinue
