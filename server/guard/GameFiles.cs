using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.RegularExpressions;

namespace F16Guard;

/// <summary>
/// Сверка файлов игры: SHA-256 ключевых DLL CS2 и номер сборки игры из Steam (appmanifest_730.acf). Сайт сравнивает суммы
/// с теми, что у остальных игроков той же сборки: редкая сумма — подменённый файл игры (так ставят «внутренние» читы
/// без инжектора). Считается в фоне при запуске игры; файл, который не менялся (размер и время те же), не читается заново.
/// </summary>
internal static unsafe partial class GameFiles
{
    /// <summary>Файлы относительно папки игры (…\Counter-Strike Global Offensive)</summary>
    private static readonly string[] Files =
    [
        @"game\bin\win64\cs2.exe", @"game\bin\win64\engine2.dll", @"game\bin\win64\tier0.dll", @"game\bin\win64\inputsystem.dll",
        @"game\bin\win64\rendersystemdx11.dll", @"game\bin\win64\materialsystem2.dll", @"game\bin\win64\scenesystem.dll",
        @"game\bin\win64\schemasystem.dll", @"game\csgo\bin\win64\client.dll",
    ];

    private static readonly Dictionary<string, bool> signedCache = new(StringComparer.OrdinalIgnoreCase);
    private static readonly Dictionary<string, (long size, long time, string sum)> cache = new(StringComparer.OrdinalIgnoreCase);
    private static int lastGame;
    private static long gameSeenAt;
    private static volatile GameReport? pending;
    private static GameReport? last;

    /// <summary>Готовый отчёт для следующей отметки (один раз)</summary>
    public static GameReport? Take() => Interlocked.Exchange(ref pending, null);

    /// <summary>Сайт просит прислать отчёт ещё раз (не получил или сменилась сборка)</summary>
    public static void Resend()
    {
        if (last != null) pending = last;
    }

    /// <summary>Вызывается из фонового потока проверок: игра запустилась — посчитать</summary>
    public static void Tick()
    {
        int? pid = Checks.GamePid();
        if (pid == null) { gameSeenAt = 0; return; }
        if (pid == lastGame) return;
        // не мешаем загрузке игры: считаем через 2 минуты после запуска, в фоновом режиме Windows
        if (gameSeenAt == 0) gameSeenAt = Environment.TickCount64;
        if (Environment.TickCount64 - gameSeenAt < 120_000) return;
        lastGame = pid.Value;
        string? exe = ExePath(pid.Value);
        if (exe == null) return;
        Native.BackgroundThread(true);
        try
        {
            var r = Compute(exe);
            if (r != null) { last = r; pending = r; }
        }
        finally { Native.BackgroundThread(false); }
    }

    /// <summary>Отчёт по папке игры (по пути cs2.exe)</summary>
    public static GameReport? Compute(string exe)
    {
        // …\steamapps\common\Counter-Strike Global Offensive\game\bin\win64\cs2.exe
        var root = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(exe)!, "..", "..", ".."));
        string manifest = Path.GetFullPath(Path.Combine(root, "..", "..", "appmanifest_730.acf"));
        string build = "?";
        try
        {
            var m = BuildRe().Match(File.ReadAllText(manifest));
            if (m.Success) build = m.Groups[1].Value;
        }
        catch { }
        var sums = new Dictionary<string, string>();
        var unsigned = new List<string>();
        foreach (var rel in Files)
        {
            string path = Path.Combine(root, rel);
            try
            {
                var fi = new FileInfo(path);
                if (!fi.Exists) continue;
                long t = fi.LastWriteTimeUtc.Ticks;
                if (!cache.TryGetValue(path, out var c) || c.size != fi.Length || c.time != t)
                {
                    using var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16, FileOptions.SequentialScan);
                    c = (fi.Length, t, Convert.ToHexString(SHA256.HashData(f)).ToLowerInvariant());
                    cache[path] = c;
                }
                sums[Path.GetFileName(rel).ToLowerInvariant()] = c.sum;
                string sk = $"{path}|{c.sum}";
                if (!signedCache.TryGetValue(sk, out bool signed)) signedCache[sk] = signed = Authenticode.IsSigned(path);
                if (!signed) unsigned.Add(Path.GetFileName(rel).ToLowerInvariant());
            }
            catch { }
        }
        return sums.Count == 0 ? null : new GameReport(build, sums, unsigned.Count > 0 ? unsigned : null);
    }

    public static string? ExePath(int pid)
    {
        nint h = OpenProcess(0x1000, false, pid);
        if (h == 0) return null;
        try
        {
            char* buf = stackalloc char[1024];
            int len = 1024;
            return QueryFullProcessImageNameW(h, 0, buf, ref len) ? new string(buf, 0, len) : null;
        }
        finally { CloseHandle(h); }
    }

    [GeneratedRegex("\"buildid\"\\s+\"(\\d+)\"")]
    private static partial Regex BuildRe();

    [DllImport("kernel32.dll")] private static extern nint OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(nint h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool QueryFullProcessImageNameW(nint h, int flags, char* buf, ref int size);
}

/// <param name="u">файлы игры без действительной подписи Valve (все эти файлы Valve подписывает — изменённый файл её теряет)</param>
internal sealed record GameReport(string b, Dictionary<string, string> f, List<string>? u = null);
