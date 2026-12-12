# Выпуск новой версии F16 Guard: собрать exe (NativeAOT) и положить в public/guard вместе с version.txt.
# Версия — <Version> в server/guard/F16Guard.csproj: поднять её перед выпуском. После выкладки сайта Guard у игроков
# сам скачает новую версию (сверит SHA-256) и поставит поверх. Запуск: powershell -File scripts/guard-release.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$env:PATH = "C:\Program Files (x86)\Microsoft Visual Studio\Installer;" + $env:PATH  # vswhere для линковщика NativeAOT
$out = Join-Path $env:TEMP "f16guard-release"
dotnet publish (Join-Path $root "server\guard\F16Guard.csproj") -c Release -r win-x64 -o $out | Out-Host
if ($LASTEXITCODE -ne 0) { throw "build failed - release untouched" }
$version = ([xml](Get-Content (Join-Path $root "server\guard\F16Guard.csproj"))).Project.PropertyGroup.Version | Where-Object { $_ } | Select-Object -First 1
Copy-Item (Join-Path $out "F16Guard.exe") (Join-Path $root "public\guard\F16Guard.exe") -Force
Set-Content (Join-Path $root "public\guard\version.txt") $version -Encoding ascii -NoNewline
# подпись выпуска своим ключом (без неё Guard у игроков обновление не поставит)
node (Join-Path $root "scripts\guard-sign.mjs") | Out-Host
if ($LASTEXITCODE -ne 0) { throw "выпуск не подписан" }
"F16 Guard $version → public/guard"
