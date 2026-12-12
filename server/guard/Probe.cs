using System.Diagnostics;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32;

namespace F16Guard;

/// <summary>Что Guard видит на ПК: Steam, запущена ли CS2, адреса в локальной сети, отпечаток железа</summary>
internal static class Probe
{
    private const ulong SteamBase = 76561197960265728UL;

    /// <summary>SteamID64 аккаунта, под которым сейчас запущен Steam; null — Steam не запущен</summary>
    private static (long at, string? id) steamCache = (-10_000, null);

    /// <summary>Есть ли процесс с таким именем; объекты процессов освобождаем сразу (иначе копятся до сборщика)</summary>
    public static bool Running(string name)
    {
        var list = Process.GetProcessesByName(name);
        foreach (var p in list) p.Dispose();
        return list.Length > 0;
    }

    /// <summary>SteamID64 запущенного Steam — с кэшем на 2 секунды (окно спрашивает каждую секунду)</summary>
    public static string? SteamId()
    {
        if (Environment.TickCount64 - steamCache.at < 2000) return steamCache.id;
        string? id = SteamIdNow();
        steamCache = (Environment.TickCount64, id);
        return id;
    }

    /// <summary>
    /// Аккаунт Steam, запущенного на этом ПК. Steam, запущенный тем же пользователем Windows, что и Guard, — запись
    /// ActiveUser в реестре (она точная). Steam от другого пользователя Windows (оболочка компьютерного клуба) — запись
    /// в нашем реестре старая или её нет, тогда аккаунт, вошедший последним, из config\loginusers.vdf этого steam.exe.
    /// </summary>
    private static string? SteamIdNow()
    {
        var running = RunningSteam();
        if (running.Count == 0) { SteamHow = "нет steam.exe"; return null; }
        var how = new List<string>();
        // Steam нашего пользователя Windows — реестр точный: 0 значит «на экране входа» (но тогда ещё сверяем журнал входов)
        if (running.Any(r => r.mine))
        {
            try
            {
                using var key = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam\ActiveProcess");
                object? v = key?.GetValue("ActiveUser");
                if (v is int account && account != 0) { SteamHow = "реестр"; return (SteamBase + (uint)account).ToString(); }
                how.Add(v == null ? "реестр: нет" : "реестр: 0");
            }
            catch { how.Add("реестр: ошибка"); }
        }
        // журнал соединений самого Steam: «[Logged On, …] [U:1:N]» пишется при каждом входе, «Logged Off» — при выходе.
        // Надёжно и в клубных оболочках, и когда Steam сам перезапустился после обновления
        // бездисковый клуб: файлы Steam приходят с образа сервера с его старыми входами. Время запуска чужого steam.exe
        // бывает не узнать — тогда хотя бы «после включения этого ПК»: всё, что раньше, — записи сервера, не этого ПК
        long boot = DateTimeOffset.UtcNow.ToUnixTimeSeconds() - Environment.TickCount64 / 1000;
        foreach (var r in running)
        {
            try { if (LoggedOnSteamId(r.dir, r.started > 0 ? r.started : boot) is { } id) { SteamHow = "журнал Steam"; return id; } how.Add("журнал: нет входа"); }
            catch (Exception e) { how.Add("журнал: " + e.GetType().Name); }
        }
        // запасной путь — файл входов (вход после запуска этого steam.exe, иначе на экране входа отдали бы прошлого игрока)
        foreach (var r in running)
        {
            try { if (RecentSteamId(r.dir, r.started > 0 ? r.started : boot) is { } id) { SteamHow = "loginusers"; return id; } how.Add("loginusers: нет"); }
            catch (Exception e) { how.Add("loginusers: " + e.GetType().Name); }
        }
        SteamHow = $"steam.exe {running.Count} (свой {running.Count(r => r.mine)}): " + string.Join(", ", how.Distinct());
        return null;
    }

    /// <summary>Как Guard определил Steam (или почему не смог) — уходит на сайт для разбора «висит на проверке Steam»</summary>
    public static string SteamHow { get; private set; } = "";

    /// <summary>
    /// Аккаунт из logs\connection_log.txt запущенного Steam: последняя строка о входе/выходе. Вход — если после запуска
    /// steam.exe (с запасом 2 минуты) или время запуска неизвестно. Читаем только хвост файла, не мешая Steam писать
    /// </summary>
    private static string? LoggedOnSteamId(string dir, long started)
    {
        string f = Path.Combine(dir, "logs", "connection_log.txt");
        if (!File.Exists(f)) return null;
        string text;
        using (var fs = new FileStream(f, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            long len = fs.Length, from = Math.Max(0, len - 256 * 1024);
            fs.Seek(from, SeekOrigin.Begin);
            var buf = new byte[len - from];
            int n = 0, k;
            while (n < buf.Length && (k = fs.Read(buf, n, buf.Length - n)) > 0) n += k;
            text = Encoding.UTF8.GetString(buf, 0, n);
        }
        var ms = System.Text.RegularExpressions.Regex.Matches(text, @"^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\] \[(Logged On|Logged Off|Logging Off)[^\]]*\] \[U:1:(\d+)\]", System.Text.RegularExpressions.RegexOptions.Multiline);
        if (ms.Count == 0) return null;
        var last = ms[ms.Count - 1];
        if (last.Groups[2].Value != "Logged On") return null;
        if (started > 0 && DateTime.TryParseExact(last.Groups[1].Value, "yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.AssumeLocal, out var at)
            && new DateTimeOffset(at).ToUnixTimeSeconds() < started - 120) return null;
        return uint.TryParse(last.Groups[3].Value, out var acc) && acc != 0 ? (SteamBase + acc).ToString() : null;
    }

    /// <summary>Запущенные steam.exe: папка и запущен ли он тем же пользователем Windows, что и Guard</summary>
    private static List<(string dir, bool mine, long started)> RunningSteam()
    {
        var outp = new List<(string, bool, long)>();
        foreach (var p in System.Diagnostics.Process.GetProcessesByName("steam"))
        {
            try
            {
                long started = 0;
                try { started = new DateTimeOffset(p.StartTime.ToUniversalTime()).ToUnixTimeSeconds(); } catch { }
                // путь чужого процесса может не открыться — тогда папка Steam из общей части реестра
                string? exe = GameFiles.ExePath(p.Id) ?? MachineSteamExe();
                // F16GUARD_TESTCLUB — только проверка на этом ПК: считать Steam запущенным другим пользователем (как в клубе)
                if (exe != null) outp.Add((Path.GetDirectoryName(exe)!, SameUser(p.Id) && LabMode.Env("F16GUARD_TESTCLUB") != "1", started));
            }
            catch { }
            finally { p.Dispose(); }
        }
        return outp;
    }

    /// <summary>Процесс запущен тем же пользователем Windows (сверка SID из маркера доступа; чужой — маркер не открыть)</summary>
    private static unsafe bool SameUser(int pid)
    {
        static string? Sid(nint proc)
        {
            if (!OpenProcessToken(proc, 0x0008, out nint tok)) return null; // TOKEN_QUERY
            try
            {
                byte* buf = stackalloc byte[256];
                if (!GetTokenInformation(tok, 1, buf, 256, out _)) return null; // TokenUser
                nint sid = *(nint*)buf;
                if (!ConvertSidToStringSidW(sid, out nint str)) return null;
                try { return System.Runtime.InteropServices.Marshal.PtrToStringUni(str); } finally { LocalFree(str); }
            }
            finally { CloseHandle(tok); }
        }
        nint h = OpenProcess(0x1000, false, pid);
        if (h == 0) return false;
        try
        {
            ownSid ??= Sid(GetCurrentProcess());
            string? other = Sid(h), mine = ownSid;
            return other != null && other == mine;
        }
        finally { CloseHandle(h); }
    }

    private static string? ownSid;
    [System.Runtime.InteropServices.DllImport("kernel32.dll")] private static extern nint LocalFree(nint mem);
    [System.Runtime.InteropServices.DllImport("kernel32.dll")] private static extern nint OpenProcess(uint access, bool inherit, int pid);
    [System.Runtime.InteropServices.DllImport("kernel32.dll")] private static extern bool CloseHandle(nint h);
    [System.Runtime.InteropServices.DllImport("kernel32.dll")] private static extern nint GetCurrentProcess();
    [System.Runtime.InteropServices.DllImport("advapi32.dll")] private static extern bool OpenProcessToken(nint proc, uint access, out nint token);
    [System.Runtime.InteropServices.DllImport("advapi32.dll")] private static extern unsafe bool GetTokenInformation(nint token, int cls, void* info, int len, out int ret);
    [System.Runtime.InteropServices.DllImport("advapi32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] private static extern bool ConvertSidToStringSidW(nint sid, out nint str);

    private static string? MachineSteamExe()
    {
        try
        {
            using var k = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\WOW6432Node\Valve\Steam") ?? Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Valve\Steam");
            return k?.GetValue("InstallPath") is string p ? Path.Combine(p, "steam.exe") : null;
        }
        catch { return null; }
    }

    private static string? RecentSteamId(string dir, long notBefore = 0)
    {
        string f = Path.Combine(dir, "config", "loginusers.vdf");
        if (!File.Exists(f)) return null;
        string text = File.ReadAllText(f);
        // «MostRecent 1» есть в старых версиях Steam; в новых — время последнего входа (timestamp): берём самый свежий
        string? best = null;
        long bestAt = -1;
        foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(text, @"""(7656\d{13})""\s*\{([^}]*)\}"))
        {
            string body = m.Groups[2].Value;
            var ts = System.Text.RegularExpressions.Regex.Match(body, @"""timestamp""\s+""(\d+)""", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            long at = ts.Success && long.TryParse(ts.Groups[1].Value, out var v) ? v : 0;
            bool recent = System.Text.RegularExpressions.Regex.IsMatch(body, @"""MostRecent""\s+""1""", System.Text.RegularExpressions.RegexOptions.IgnoreCase);
            if (recent && (notBefore == 0 || at == 0 || at >= notBefore - 120)) return m.Groups[1].Value;
            if (at > bestAt) { bestAt = at; best = m.Groups[1].Value; }
        }
        // вход должен быть после запуска этого steam.exe (с запасом 2 минуты на часы)
        return best != null && (notBefore == 0 || bestAt >= notBefore - 120) ? best : null;
    }

    /// <summary>Папка Steam (там кэш аватаров и список аккаунтов)</summary>
    public static string? SteamDir()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam");
            if (key?.GetValue("SteamPath") is string p && Directory.Exists(p)) return p.Replace('/', '\\');
        }
        catch { }
        return null;
    }

    private static (string id, string? name)? nameCache;

    /// <summary>Ник аккаунта Steam из config\loginusers.vdf — для окна Guard</summary>
    public static string? SteamName(string steamId)
    {
        if (nameCache is { } c && c.id == steamId) return c.name;
        string? name = null;
        try
        {
            string? dir = SteamDir();
            string f = dir == null ? "" : Path.Combine(dir, "config", "loginusers.vdf");
            if (File.Exists(f))
            {
                string text = File.ReadAllText(f);
                int at = text.IndexOf($"\"{steamId}\"", StringComparison.Ordinal);
                if (at >= 0)
                {
                    int end = text.IndexOf('}', at);
                    var m = System.Text.RegularExpressions.Regex.Match(text[at..(end > at ? end : text.Length)], @"""PersonaName""\s+""([^""]*)""");
                    if (m.Success) name = m.Groups[1].Value;
                }
            }
        }
        catch { }
        nameCache = (steamId, name);
        return name;
    }

    /// <param name="key">sb, tpm, hvci</param><param name="required">сайт требует это для игры с античитом</param>
    public sealed record Feature(string key, string name, bool ok, bool required = false);
    /// <summary>что сайт требует включить (из ответа на отметку): sb, tpm, hvci</summary>
    public static volatile string[] Required = [];
    private static (long at, List<Feature> list)? security;

    /// <summary>
    /// Рекомендуемая защита Windows, как в клиенте FACEIT: Secure Boot, TPM 2.0, «Целостность памяти» (HVCI).
    /// Читается без прав администратора; раз в 10 минут.
    /// </summary>
    public static List<Feature> Security()
    {
        var req = Required;
        if (security is { } c && Environment.TickCount64 - c.at < 120_000) return c.list.Select(f => f with { required = req.Contains(f.key) }).ToList();
        var list = new List<Feature>
        {
            new("sb", "Secure Boot", RegDword(@"SYSTEM\CurrentControlSet\Control\SecureBoot\State", "UEFISecureBootEnabled") == 1),
            new("tpm", "TPM 2.0", Tpm2()),
            new("hvci", "Целостность памяти", HvciRunning()),
            new("dma", "Защита памяти от DMA", KernelDmaProtection()),
        };
        security = (Environment.TickCount64, list);
        return list.Select(f => f with { required = req.Contains(f.key) }).ToList();
    }

    /// <summary>
    /// «Защита ядра от DMA» (Kernel DMA Protection, IOMMU): устройства PCIe не читают память напрямую — так работают
    /// платы DMA-читов. NtQuerySystemInformation(SystemDmaGuardPolicyInformation), без прав администратора, как в msinfo32
    /// </summary>
    private static unsafe bool KernelDmaProtection()
    {
        try
        {
            byte on = 0;
            return NtQuerySystemInformation(202, &on, 1, out _) == 0 && on != 0;
        }
        catch { return false; }
    }

    /// <summary>
    /// Состояние проверки подписи Windows (NtQuerySystemInformation 103, без прав администратора): включена ли
    /// «Целостность памяти» на самом деле (а не только в настройке), режим тестовой подписи и отладки ядра —
    /// в них Windows загружает неподписанные драйверы, так ставят читы уровня ядра.
    /// </summary>
    public static (bool hvci, bool testSign, bool debug) CodeIntegrity()
    {
        try
        {
            var ci = new CI_INFO { Length = 8 };
            if (NtQuerySystemInformation(103, ref ci, 8, out _) != 0) return (false, false, false);
            return ((ci.Options & 0x400) != 0, (ci.Options & 0x2) != 0, (ci.Options & 0x80) != 0);
        }
        catch { return (false, false, false); }
    }

    private static bool HvciRunning() => CodeIntegrity().hvci || RegDword(@"SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity", "Running") == 1;

    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    private struct CI_INFO { public uint Length, Options; }
    [System.Runtime.InteropServices.DllImport("ntdll.dll")]
    private static extern int NtQuerySystemInformation(int cls, ref CI_INFO info, int len, out int ret);
    [System.Runtime.InteropServices.DllImport("ntdll.dll")]
    private static extern unsafe int NtQuerySystemInformation(int cls, byte* info, int len, out int ret);

    private static int? RegDword(string path, string name)
    {
        try
        {
            using var k = Registry.LocalMachine.OpenSubKey(path);
            return k?.GetValue(name) is int v ? v : null;
        }
        catch { return null; }
    }

    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    private struct TpmDeviceInfo { public uint structVersion, tpmVersion, tpmInterfaceType, tpmImpRevision; }

    [System.Runtime.InteropServices.DllImport("tbs.dll")]
    private static extern uint Tbsi_GetDeviceInfo(uint size, out TpmDeviceInfo info);

    private static bool Tpm2()
    {
        try { return Tbsi_GetDeviceInfo(16, out var i) == 0 && i.tpmVersion == 2; }
        catch { return false; }
    }

    /// <summary>Запущена ли игра CS2 — выделенные серверы с тем же именем (-dedicated) не считаем</summary>
    public static bool Cs2Running() => Checks.GamePid() != null;

    /// <summary>
    /// UDP-порты, на которых работает CS2 этого ПК (по ним игра ходит на сервер). В зале по локальной сети сервер видит
    /// тот же порт — сайт сверяет: игра идёт именно с ПК, где запущен этот Guard
    /// </summary>
    public static unsafe List<int>? Cs2Ports()
    {
        if (Checks.GamePid() is not int pid) return null;
        try
        {
            int size = 0;
            GetExtendedUdpTable(0, ref size, false, 2, 1, 0); // AF_INET, UDP_TABLE_OWNER_PID
            if (size <= 0 || size > 4 << 20) return null;
            byte* buf = (byte*)System.Runtime.InteropServices.NativeMemory.Alloc((nuint)size);
            try
            {
                if (GetExtendedUdpTable((nint)buf, ref size, false, 2, 1, 0) != 0) return null;
                uint n = *(uint*)buf;
                var outp = new List<int>();
                for (uint i = 0; i < n && outp.Count < 8; i++)
                {
                    uint* row = (uint*)(buf + 4 + i * 12); // dwLocalAddr, dwLocalPort, dwOwningPid
                    if (row[2] != (uint)pid) continue;
                    int port = (int)(((row[1] & 0xFF) << 8) | ((row[1] >> 8) & 0xFF));
                    if (port > 0 && !outp.Contains(port)) outp.Add(port);
                }
                return outp.Count > 0 ? outp : null;
            }
            finally { System.Runtime.InteropServices.NativeMemory.Free(buf); }
        }
        catch { return null; }
    }

    [System.Runtime.InteropServices.DllImport("iphlpapi.dll")]
    private static extern uint GetExtendedUdpTable(nint table, ref int size, bool order, int af, int cls, uint reserved);

    /// <summary>IPv4 этого ПК в локальных сетях: игрок в зале заходит на сервер по такому адресу</summary>
    public static List<string> LanAddresses()
    {
        var outp = new List<string>();
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up || ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                foreach (var a in ni.GetIPProperties().UnicastAddresses)
                    if (a.Address.AddressFamily == AddressFamily.InterNetwork) outp.Add(a.Address.ToString());
            }
        }
        catch { }
        return outp.Distinct().Take(8).ToList();
    }

    /// <summary>
    /// Отпечаток железа для банов: хэш от идентификатора установки Windows, серийника системного диска и процессора.
    /// Сами значения с ПК не уходят — только хэш.
    /// </summary>
    public static string Fingerprint()
    {
        var parts = new StringBuilder();
        try
        {
            using var crypto = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
            parts.Append(crypto?.GetValue("MachineGuid")).Append('|');
        }
        catch { }
        try
        {
            using var cpu = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0");
            parts.Append(cpu?.GetValue("ProcessorNameString")).Append('|');
        }
        catch { }
        parts.Append(VolumeSerial(Path.GetPathRoot(Environment.SystemDirectory) ?? @"C:\"));
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(parts.ToString()))).ToLowerInvariant();
    }

    [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
    private static extern bool GetVolumeInformationW(string root, nint name, int nameSize, out uint serial, out uint maxLen, out uint flags, nint fs, int fsSize);

    private static string VolumeSerial(string root) => GetVolumeInformationW(root, 0, 0, out var serial, out _, out _, 0, 0) ? serial.ToString("x8") : "";
}
