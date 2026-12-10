using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.Json;

namespace F16Guard;

internal sealed record Rules(string v, List<string> domains, List<string> files, List<string> hashes);

/// <summary>
/// Проверки вне игры, по спискам с сайта (пульт → «Что ищет Guard»). Без прав администратора и почти без нагрузки:
///  • сеть — раз в минуту кэш DNS Windows: заходил ли компьютер недавно на сайт продавца читов или загрузчика;
///    по такому сайту ещё смотрим, какая программа сейчас держит с ним соединение (адреса — из того же кэша, без запросов в сеть);
///  • папки — Загрузки, Рабочий стол, Документы, AppData: имена файлов и папок, SHA-256 .exe/.dll. Проход идёт в фоновом
///    режиме Windows (низкий приоритет процессора и диска), не чаще раза в час и при запуске игры; уже посчитанные
///    файлы (тот же размер и время) повторно не читаются. На сайт уходят только совпадения, не список файлов.
/// </summary>
internal static unsafe class Sweep
{
    private static readonly object gate = new();
    private static readonly Rules Empty = new("", [], [], []);
    private static Rules rules = Load();
    /// <summary>сайт → находка; держим до перезапуска Guard (кэш DNS живёт недолго)</summary>
    private static readonly Dictionary<string, string> siteFlags = new();
    private static List<string> fileFlags = new();
    private static readonly Dictionary<string, (long size, long time, string sum)> sums = new(StringComparer.OrdinalIgnoreCase);
    private static readonly AutoResetEvent wake = new(false);
    private static long scannedAt = -10_000_000;
    private static bool gameWas;
    private static string scannedRules = "";
    public static long LastScanMs { get; private set; }
    public static int LastScanFiles { get; private set; }
    /// <summary>по корням: сколько записей и миллисекунд — для замера на стенде</summary>
    public static List<string> LastScanDetail { get; private set; } = new();

    private static string RulesFile => Path.Combine(Program.Home, "rules.json");

    public static string? Version => rules.v.Length > 0 ? rules.v : null;

    private static Rules Load()
    {
        try { return JsonSerializer.Deserialize(File.ReadAllText(RulesFile), Json.Default.Rules) ?? Empty; } catch { return Empty; }
    }

    /// <summary>Сайт прислал новые списки</summary>
    public static void SetRules(Rules r)
    {
        lock (gate) rules = r with { domains = r.domains.Select(d => d.ToLowerInvariant()).ToList(), files = r.files.Select(f => f.ToLowerInvariant()).ToList(), hashes = r.hashes.Select(h => h.ToLowerInvariant()).ToList() };
        try { File.WriteAllText(RulesFile, JsonSerializer.Serialize(rules, Json.Default.Rules)); } catch { }
        wake.Set();
    }

    /// <summary>Находки для отметки</summary>
    public static List<string> Flags()
    {
        lock (gate) return siteFlags.Values.Concat(fileFlags).ToList();
    }

    public static void Start() => new Thread(Loop) { IsBackground = true, Priority = ThreadPriority.Lowest, Name = "sweep" }.Start();

    private static void Loop()
    {
        while (true)
        {
            // при запущенной игре чаще: файлы игры считаются сразу после её запуска
            wake.WaitOne(Checks.GamePid() != null ? 15_000 : 60_000);
            try { Tick(); } catch (Exception e) { Program.Log($"проверка папок: {e.GetType().Name}: {e.Message}"); }
        }
    }

    private static void Tick()
    {
        GameFiles.Tick();
        Rules r;
        lock (gate) r = rules;
        if (r.v.Length == 0) return;
        var net = ScanDns(r);
        lock (gate)
            foreach (var f in net)
            {
                // «site:домен» или «site:домен (программа)»: программу дописываем, но не стираем, когда соединение закрылось
                string d = f.Split(' ')[0];
                if (!siteFlags.TryGetValue(d, out var had) || (had == d && f != d)) siteFlags[d] = f;
            }
        // папки: новые списки, запуск игры (если с прошлого раза прошло 10 минут) или раз в час
        bool game = Checks.GamePid() != null;
        long since = Environment.TickCount64 - scannedAt;
        bool due = scannedRules != r.v || since > 3_600_000 || (game && !gameWas && since > 600_000);
        gameWas = game;
        if (!due) return;
        scannedRules = r.v;
        scannedAt = Environment.TickCount64;
        var found = ScanFiles(r);
        lock (gate) fileFlags = found;
        // проход оставляет тысячи временных объектов — отдаём память сразу, а не через 5 минут
        GC.Collect(GC.MaxGeneration, GCCollectionMode.Aggressive, true, true);
    }

    // ── сеть: кэш DNS ──

    /// <summary>Совпадения из кэша DNS: «site:домен» и «site:домен (программа)», если она сейчас с ним соединена</summary>
    public static List<string> ScanDns(Rules r)
    {
        var outp = new List<string>();
        if (r.domains.Count == 0) return outp;
        var cache = DnsCache();
        var hit = new HashSet<string>();
        var byIp = new Dictionary<uint, string>();
        foreach (var (name, ips) in cache)
        {
            string? d = r.domains.FirstOrDefault(x => name == x || name.EndsWith("." + x, StringComparison.Ordinal));
            if (d == null) continue;
            hit.Add(d);
            foreach (var ip in ips) byIp[ip] = d;
        }
        if (hit.Count == 0) return outp;
        // какие программы сейчас соединены с этими сайтами (адреса — из того же кэша, в сеть не ходим)
        var progs = new Dictionary<string, string>();
        if (byIp.Count > 0)
            foreach (var (remote, pid) in TcpConnections())
                if (pid > 4 && byIp.TryGetValue(remote, out var d) && !progs.ContainsKey(d) && ProcessName(pid) is { } name) progs[d] = name;
        foreach (var d in hit) outp.Add(progs.TryGetValue(d, out var p) ? $"site:{d} ({p})" : $"site:{d}");
        return outp;
    }

    private static readonly System.Text.RegularExpressions.Regex HostRe = new(@"(?<![\w.-])([a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.[a-z][a-z0-9-]*)(?![\w-])", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    private static readonly System.Text.RegularExpressions.Regex Ip4Re = new(@"(?<![\d.])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![\d.])");

    /// <summary>
    /// Кэш DNS Windows: имя → адреса IPv4. Читаем вывод «ipconfig /displaydns» (DnsGetCacheDataTable на новых сборках
    /// Windows 11 без прав администратора не отвечает). Вывод на языке системы, поэтому берём из строк только имена и
    /// адреса: адрес относится к последнему имени перед ним (строка «Имя записи» / «Record Name» идёт перед адресом).
    /// </summary>
    public static Dictionary<string, List<uint>> DnsCache()
    {
        var map = new Dictionary<string, List<uint>>();
        string text;
        try
        {
            var psi = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "ipconfig.exe"), "/displaydns") { RedirectStandardOutput = true, UseShellExecute = false, CreateNoWindow = true };
            using var p = Process.Start(psi)!;
            text = p.StandardOutput.ReadToEnd();
            p.WaitForExit(5000);
        }
        catch { return map; }
        string? current = null;
        foreach (var raw in text.Split('\n'))
        {
            string line = raw.Trim();
            var ip = Ip4Re.Match(line);
            if (ip.Success && current != null)
            {
                uint a = 0;
                for (int i = 4; i >= 1; i--) a = (a << 8) | (uint)(byte.TryParse(ip.Groups[i].Value, out var x) ? x : 0);
                map[current].Add(a); // как в MIB_TCPROW: первый октет — младший байт
                continue;
            }
            var h = HostRe.Match(line);
            if (h.Success)
            {
                current = h.Groups[1].Value.TrimEnd('.').ToLowerInvariant();
                if (!map.ContainsKey(current)) map[current] = new List<uint>();
            }
        }
        return map;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MIB_TCPROW_OWNER_PID { public uint state, localAddr, localPort, remoteAddr, remotePort, owningPid; }

    /// <summary>Соединения TCP (IPv4) с номером процесса — GetExtendedTcpTable, прав администратора не нужно</summary>
    private static List<(uint remote, int pid)> TcpConnections()
    {
        var outp = new List<(uint, int)>();
        int size = 0;
        GetExtendedTcpTable(null, ref size, false, 2, 4, 0); // AF_INET, TCP_TABLE_OWNER_PID_CONNECTIONS
        if (size <= 0) return outp;
        var buf = new byte[size + 4096];
        size = buf.Length;
        fixed (byte* b = buf)
        {
            if (GetExtendedTcpTable(b, ref size, false, 2, 4, 0) != 0) return outp;
            uint n = *(uint*)b;
            var rows = (MIB_TCPROW_OWNER_PID*)(b + 4);
            for (int i = 0; i < n; i++) outp.Add((rows[i].remoteAddr, (int)rows[i].owningPid));
        }
        return outp;
    }

    private static string? ProcessName(int pid)
    {
        try { using var p = Process.GetProcessById(pid); return p.ProcessName + ".exe"; } catch { return null; }
    }

    // ── папки ──

    private static readonly string[] Exts = [".exe", ".dll", ".sys", ".zip", ".rar", ".7z", ".lua"];

    /// <summary>Папки, внутри которых чужих загрузчиков не бывает, а файлов — сотни тысяч</summary>
    private static readonly HashSet<string> SkipDirs = new(StringComparer.OrdinalIgnoreCase)
    {
        "node_modules", ".git", "Microsoft", "Packages", "Google", "Mozilla", "NVIDIA", "NVIDIA Corporation", "AMD", "Intel",
        "Steam", "steamapps", "Adobe", "JetBrains", "Code", "npm-cache", "pip", "Programs", "Temp", "cache", "Cache", "F16Guard",
        "F16Guard-lab", "Discord", "discord", "Spotify", "Telegram Desktop", "Yandex", "Opera Software", "BraveSoftware", "obs-studio",
        "WhatsApp", "zoom", "CrashDumps", "D3DSCache", "Comms", "ConnectedDevicesPlatform", "Docker", "Python", ".nuget", ".vscode",
    };

    private const int MaxEntries = 150_000;
    private const long MaxHashBytes = 50L << 20;

    public static List<string> ScanFiles(Rules r)
    {
        var sw = Stopwatch.StartNew();
        var outp = new List<string>();
        int seen = 0;
        string profile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var roots = new List<(string path, string label, int depth)>
        {
            (Path.Combine(profile, "Downloads"), "Загрузки", 4),
            (Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Рабочий стол", 4),
            (Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments), "Документы", 4),
            (Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "AppData", 3),
            (Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AppData", 3),
            (Path.GetTempPath(), "Temp", 1),
        };
        var hashes = r.hashes.ToHashSet();
        var opts = new EnumerationOptions { IgnoreInaccessible = true, AttributesToSkip = FileAttributes.ReparsePoint | FileAttributes.System | FileAttributes.Offline, RecurseSubdirectories = false };
        BackgroundMode(true);
        try
        {
            var detail = new List<string>();
            foreach (var (root, label, depth) in roots)
            {
                if (!Directory.Exists(root)) continue;
                int before = seen;
                long t0 = sw.ElapsedMilliseconds;
                var big = new Dictionary<string, int>();
                var stack = new Stack<(string dir, int level)>();
                stack.Push((root, 0));
                while (stack.Count > 0 && seen < MaxEntries && outp.Count < 10)
                {
                    var (dir, level) = stack.Pop();
                    IEnumerable<FileSystemInfo> entries;
                    try { entries = new DirectoryInfo(dir).EnumerateFileSystemInfos("*", opts); } catch { continue; }
                    foreach (var info in entries)
                    {
                        if (++seen > MaxEntries) break;
                        string top = level == 0 ? info.Name : dir.Substring(root.Length).TrimStart('\\').Split('\\')[0];
                        big[top] = big.GetValueOrDefault(top) + 1;
                        string name = info.Name, path = info.FullName;
                        bool isDir = info is DirectoryInfo;
                        string low = name.ToLowerInvariant().Replace(" ", "");
                        string ext = isDir ? "" : Path.GetExtension(low);
                        if ((isDir || Exts.Contains(ext)) && r.files.Any(low.Contains))
                        {
                            outp.Add($"file:{Short(label, root, path)}");
                            continue;
                        }
                        if (isDir)
                        {
                            if (level + 1 < depth && !SkipDirs.Contains(name) && !name.StartsWith('.')) stack.Push((path, level + 1));
                            continue;
                        }
                        if (hashes.Count > 0 && (ext == ".exe" || ext == ".dll") && Sum((FileInfo)info) is { } s && hashes.Contains(s)) outp.Add($"hash:{Short(label, root, path)}");
                    }
                }
                detail.Add($"{root}: {seen - before} записей, {sw.ElapsedMilliseconds - t0} мс; больше всего: {string.Join(", ", big.OrderByDescending(kv => kv.Value).Take(5).Select(kv => $"{kv.Key} {kv.Value}"))}");
            }
            LastScanDetail = detail;
        }
        finally { BackgroundMode(false); }
        LastScanMs = sw.ElapsedMilliseconds;
        LastScanFiles = seen;
        return outp.Distinct().Take(10).ToList();
    }

    private static string Short(string label, string root, string path)
    {
        string rel = Path.GetRelativePath(root, path);
        string s = $"{label}\\{rel}";
        return s.Length > 120 ? "…" + s[^119..] : s;
    }

    private static string? Sum(FileInfo fi)
    {
        try
        {
            if (fi.Length == 0 || fi.Length > MaxHashBytes) return null;
            long t = fi.LastWriteTimeUtc.Ticks;
            if (sums.TryGetValue(fi.FullName, out var c) && c.size == fi.Length && c.time == t) return c.sum;
            using var f = new FileStream(fi.FullName, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete, 1 << 16, FileOptions.SequentialScan);
            string sum = Convert.ToHexString(SHA256.HashData(f)).ToLowerInvariant();
            sums[fi.FullName] = (fi.Length, t, sum);
            return sum;
        }
        catch { return null; }
    }

    /// <summary>Фоновый режим Windows для потока: низкий приоритет и процессора, и диска (THREAD_MODE_BACKGROUND_*)</summary>
    private static void BackgroundMode(bool on) => SetThreadPriority(GetCurrentThread(), on ? 0x00010000 : 0x00020000);

    [DllImport("iphlpapi.dll")] private static extern uint GetExtendedTcpTable(byte* table, ref int size, bool order, int af, int cls, uint reserved);
    [DllImport("kernel32.dll")] private static extern bool SetThreadPriority(nint thread, int priority);
    [DllImport("kernel32.dll")] private static extern nint GetCurrentThread();
}
