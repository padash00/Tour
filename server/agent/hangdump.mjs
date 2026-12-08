// Снимок зависшего сервера перед перезапуском: без него не узнать, на чём встал cs2.exe.
// 05.12 и 08.12.2026 серверы замирали посреди игры, в журналах — ничего.
// Пишем память процесса (MiniDumpWriteDump из самой Windows) в f16\hangs и строку в журнал: тратил ли он процессор.
// Снимок остаётся на серверном ПК: в памяти сервера есть пароли. Не вышло или долго — перезапуск идёт дальше.
import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, statSync, unlinkSync } from "node:fs";
import path from "node:path";

export const KEEP_DUMPS = 3;
const TIMEOUT_MS = 40_000;

/** Какие старые снимки удалить, чтобы вместе с новым осталось keep */
export function staleDumps(files, keep = KEEP_DUMPS) {
  return [...files].sort((a, b) => b.at - a.at).slice(Math.max(0, keep - 1)).map((f) => f.name);
}

// 0x1A26: рабочая память, описатели, выгруженные модули, карта памяти, сведения о потоках
const SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace F16 -Name Dbg -MemberDefinition '[DllImport("dbghelp.dll", SetLastError=true)] public static extern bool MiniDumpWriteDump(IntPtr p, int id, Microsoft.Win32.SafeHandles.SafeFileHandle f, int t, IntPtr e, IntPtr u, IntPtr c); [DllImport("kernel32.dll")] public static extern bool QueryProcessCycleTime(IntPtr h, out ulong c);'
$w = Get-CimInstance Win32_Process -Filter "Name='cs2.exe'" | Where-Object { $_.CommandLine -match ('-port\\s+' + $env:F16_PORT + '(\\s|$)') } | Select-Object -First 1
if (-not $w) { throw 'process not found' }
$p = Get-Process -Id $w.ProcessId
# по тактам: обычный счётчик времени показывает у CS2 почти ноль даже под нагрузкой (замер 09.12.2026)
$a = [uint64]0; $b = [uint64]0
[void][F16.Dbg]::QueryProcessCycleTime($p.Handle, [ref]$a)
Start-Sleep -Milliseconds 1000
[void][F16.Dbg]::QueryProcessCycleTime($p.Handle, [ref]$b)
$cpu = [math]::Round(($b - $a) / ((Get-CimInstance Win32_Processor | Select-Object -First 1).MaxClockSpeed * 1e6) * 100)
$f = [IO.File]::Create($env:F16_DUMP)
try { $ok = [F16.Dbg]::MiniDumpWriteDump($p.Handle, $p.Id, $f.SafeFileHandle, 0x1A26, [IntPtr]::Zero, [IntPtr]::Zero, [IntPtr]::Zero); $err = [Runtime.InteropServices.Marshal]::GetLastWin32Error() } finally { $f.Close() }
if (-not $ok) { Remove-Item -LiteralPath $env:F16_DUMP; throw "MiniDumpWriteDump $err" }
[Console]::Out.Write((@{ cpu = $cpu; threads = $p.Threads.Count; mb = [int]((Get-Item -LiteralPath $env:F16_DUMP).Length / 1MB) } | ConvertTo-Json -Compress))
`;

const powershell = (env) =>
  new Promise((resolve, reject) => {
    const encoded = Buffer.from("$ProgressPreference='SilentlyContinue'\n" + SCRIPT, "utf16le").toString("base64");
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { env: { ...process.env, ...env }, timeout: TIMEOUT_MS, windowsHide: true }, (err, stdout, stderr) =>
      err ? reject(new Error(err.killed ? "не успел за 40 с" : (String(stderr).match(/process not found|MiniDumpWriteDump \d+/)?.[0] ?? "ошибка PowerShell"))) : resolve(stdout),
    );
  });

/** Никогда не бросает: снимок — не причина задерживать возврат игры */
export async function captureHang({ stateDir, inst, log, run = powershell, now = new Date() }) {
  try {
    const dir = path.join(stateDir, "hangs");
    mkdirSync(dir, { recursive: true });
    const old = readdirSync(dir).filter((n) => n.endsWith(".dmp")).map((name) => ({ name, at: statSync(path.join(dir, name)).mtimeMs }));
    for (const name of staleDumps(old)) unlinkSync(path.join(dir, name));
    const file = path.join(dir, `${inst.name}_${now.toISOString().slice(0, 19).replace(/[:T]/g, "-")}.dmp`);
    const r = JSON.parse(await run({ F16_PORT: String(inst.port), F16_DUMP: file }));
    log(`снимок зависшего ${inst.name}: ${file} (${r.mb} МБ), процессор ${r.cpu}% одного ядра, потоков ${r.threads}`);
    return file;
  } catch (e) {
    log(`снимок зависшего ${inst.name} не сделан: ${e?.message ?? e}`);
    return null;
  }
}
