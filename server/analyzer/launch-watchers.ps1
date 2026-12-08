# Starts the demo watchers of F16 Arena if they are not running yet:
#   watch.mjs        - replay + per-player analysis of every club map (site: /analysis)
#   check-watch.mjs  - frame-by-frame player check (tab "Proverka" in Mix)
#   moments-upload.mjs - clutches, duels and forks of every analysed map (site: /moments)
# They only read finished .dem files. Low priority, cores 0-1 (the CS2 servers are pinned to other cores).
# Run by the scheduled task "F16 Analyzer" at logon; safe to run again by hand (no duplicates).
# ASCII only on purpose: Windows PowerShell 5.1 reads a file without BOM in the ANSI code page.
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
$cache = Join-Path $here 'cache'
if (-not (Test-Path $cache)) { New-Item -ItemType Directory -Path $cache | Out-Null }
$node = Get-CimInstance Win32_Process -Filter "Name='node.exe'"

function Start-Watcher([string]$script, [string]$pattern, [string]$log, [string[]]$otherLogs = @()) {
    if ($node | Where-Object { $_.CommandLine -match $pattern }) { "$script already running"; return }
    # a watcher started from an elevated shell hides its command line from us; it still keeps its log file open for writing
    foreach ($f in @($log) + $otherLogs) {
        $p = Join-Path $cache $f
        if (-not (Test-Path $p)) { continue }
        try { $h = [IO.File]::Open($p, 'Open', 'ReadWrite', 'None'); $h.Close() }
        catch { "$script already running (log $f is in use)"; return }
    }
    $line = 'start "" /belownormal /affinity 3 /b node ' + $script + ' >> "' + (Join-Path $cache $log) + '" 2>&1'
    Start-Process -FilePath cmd.exe -ArgumentList '/c', $line -WorkingDirectory $here -WindowStyle Hidden
    "$script started"
}

Start-Watcher 'watch.mjs' '(?<!check-)watch\.mjs' 'watch.log'
Start-Watcher 'check-watch.mjs' 'check-watch\.mjs' 'check-watch-auto.log' @('check-watch.log', 'check-watch2.log')
Start-Watcher 'moments-upload.mjs' 'moments-upload\.mjs' 'moments-upload.log'
