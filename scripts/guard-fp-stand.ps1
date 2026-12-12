# Стенд F16 Guard: ложные срабатывания. Собирает Guard для стенда (-p:Lab=1) и прогоняет проверку «неподписанная DLL в
# игре» по папкам честных программ этого ПК: Steam, Discord, NVIDIA, AMD, Logitech, OBS, драйверы Windows. Падает, если
# появилась находка не из списка известных (Steam\bin\mss32.dll / mss64.dll — звук Steam, в CS2 не загружается).
# Новые программы (RTSS, Overwolf, Medal, оболочки клубов SENET/Langame) — добавить их папки в $dirs на ПК, где они есть.
# Запуск: powershell -ExecutionPolicy Bypass -File scripts/guard-fp-stand.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$env:PATH = "C:\Program Files (x86)\Microsoft Visual Studio\Installer;" + $env:PATH
$out = Join-Path $env:TEMP "f16guard-lab"
dotnet publish (Join-Path $root "server\guard\F16Guard.csproj") -c Release -r win-x64 -p:Lab=1 -o $out | Out-Null
if ($LASTEXITCODE -ne 0) { throw "lab build failed" }
$home2 = Join-Path $env:TEMP "f16lab-fp"
$env:F16GUARD_HOME = $home2
$steam = "C:\Program Files (x86)\Steam"
$dirs = @("$steam\bin", "$steam\steamapps\common\OBS Studio", "$env:LOCALAPPDATA\Discord", "C:\Program Files\NVIDIA Corporation",
  "C:\Program Files\AMD", "C:\Program Files\Logitech", "C:\Program Files\Overwolf", "C:\Program Files (x86)\Overwolf",
  "C:\Program Files (x86)\RivaTuner Statistics Server", "C:\Program Files (x86)\MSI Afterburner", "$env:LOCALAPPDATA\Medal",
  "C:\Windows\System32\DriverStore\FileRepository") | Where-Object { Test-Path $_ }
Start-Process -Wait -FilePath (Join-Path $out "F16Guard.exe") -ArgumentList (@("--lab-fp") + ($dirs | ForEach-Object { "`"$_`"" }))
$report = Get-Content (Join-Path $home2 "lab-fp.txt") -Encoding UTF8
$report | Select-Object -First 20 | Out-Host
$known = @("\steam\bin\mss32.dll", "\steam\bin\mss64.dll")
$new = $report | Where-Object { $_ -like "  ЛОЖНОЕ? *" } | Where-Object { $p = $_.ToLowerInvariant(); -not ($known | Where-Object { $p.EndsWith($_) }) }
if ($new) { $new | Out-Host; throw "new false positives: $($new.Count)" }
"OK: ложных срабатываний вне известного списка нет (папок: $($dirs.Count))"
