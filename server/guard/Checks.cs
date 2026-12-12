using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

namespace F16Guard;

/// <summary>
/// Проверки ПК, пока запущена CS2 (игра, не выделенный сервер). Без драйвера и без прав администратора, с малой
/// нагрузкой: модули игры — раз в 30 секунд, окна — раз в 10, подпись неизвестной DLL проверяется один раз.
/// Находка — флаг в отметке («dll:имя», «overlay:процесс», «hidden:процесс», «tool:имя»). Флаги — повод для
/// администратора посмотреть, Guard за них сам не кикает: у честного игрока бывают необычные программы.
/// </summary>
internal static unsafe class Checks
{
    private static readonly object gate = new();
    private static List<string> flags = new();
    private static long modulesAt, windowsAt, handlesAt, driversAt, execAt;
    private static List<string> moduleFlags = new(), windowFlags = new(), handleFlags = new(), driverFlags = new(), execFlags = new();
    private static readonly Dictionary<string, bool> signedCache = new(StringComparer.OrdinalIgnoreCase);

    /// <summary>Проверка на стенде: проверки сразу, без расписания</summary>
    public static List<string> ScanNow()
    {
        lock (gate) { modulesAt = windowsAt = handlesAt = driversAt = 0; }
        return Flags();
    }

    /// <summary>Текущие находки — для отметки. Сами проверки идут по своему расписанию</summary>
    /// <summary>
    /// Находки для отметки — готовые, без ожидания: сами проверки идут в своём потоке в фоновом режиме Windows
    /// (Start), чтобы поиск по таблице описателей на слабом ПК не задерживал отметки.
    /// </summary>
    public static List<string> Flags()
    {
        if (!started) return Scan();
        return snapshot; // без блокировки: идущая проверка не держит отметку
    }

    private static volatile bool started;
    private static volatile List<string> snapshot = new();

    public static void Start()
    {
        started = true;
        new Thread(() =>
        {
            Native.BackgroundThread(true);
            while (true)
            {
                try { Scan(); } catch (Exception e) { Program.Log($"проверки: {e.GetType().Name}"); }
                Thread.Sleep(5000);
            }
        }) { IsBackground = true, Priority = ThreadPriority.BelowNormal, Name = "checks" }.Start();
    }

    private static List<string> Scan()
    {
        lock (gate)
        {
            int? game = GamePid();
            if (game == null)
            {
                moduleFlags.Clear();
                windowFlags.Clear();
                handleFlags.Clear();
                driverFlags.Clear();
                execFlags.Clear();
                flags = new();
                snapshot = flags;
                return flags;
            }
            long now = Environment.TickCount64;
            if (now - modulesAt > 30_000) { modulesAt = now; moduleFlags = ScanModules(game.Value); }
            if (now - windowsAt > 10_000) { windowsAt = now; windowFlags = ScanWindows(game.Value); }
            if (now - handlesAt > 120_000) { handlesAt = now; handleFlags = ScanHandles(game.Value); }
            if (now - driversAt > 60_000) { driversAt = now; driverFlags = ScanDrivers(); }
            if (now - execAt > 60_000) { execAt = now; execFlags = ScanExec(game.Value); }
            var vm = VirtualMachine() is { } v ? new List<string> { v } : new List<string>();
            flags = vm.Concat(driverFlags).Concat(handleFlags).Concat(execFlags).Concat(moduleFlags).Concat(windowFlags).Distinct().Take(20).ToList();
            snapshot = flags;
            return flags;
        }
    }

    // ── игра: cs2.exe без -dedicated (на ПК могут быть и выделенные серверы с тем же именем) ──

    private static (long at, int? pid) gameCache = (-10_000, null);

    /// <summary>Номер процесса игры — с кэшем на 2 секунды</summary>
    public static int? GamePid()
    {
        if (Environment.TickCount64 - gameCache.at < 2000) return gameCache.pid;
        int? pid = GamePidNow();
        gameCache = (Environment.TickCount64, pid);
        return pid;
    }

    private static int? GamePidNow()
    {
        // только для проверки на этом ПК: процесс с этим номером считается игрой
        if (int.TryParse(LabMode.Env("F16GUARD_TESTGAME"), out int test)) return test;
        var list = Process.GetProcessesByName("cs2");
        int? found = null;
        foreach (var p in list)
        {
            if (found == null)
            {
                string? cmd = CommandLine(p.Id);
                // именно отдельный параметр -dedicated (а не «+echo -dedicated» в параметрах запуска игры)
                if (cmd == null || !cmd.Split(' ', StringSplitOptions.RemoveEmptyEntries).Any(a => a.Trim('"').Equals("-dedicated", StringComparison.OrdinalIgnoreCase))) found = p.Id;
            }
            p.Dispose();
        }
        return found;
    }

    /// <summary>Командная строка чужого процесса своего пользователя (ProcessCommandLineInformation, Windows 8.1+)</summary>
    public static string? CommandLine(int pid)
    {
        nint h = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
        if (h == 0) return null;
        try
        {
            var buf = new byte[8192];
            fixed (byte* b = buf)
            {
                if (NtQueryInformationProcess(h, 60, b, buf.Length, out int len) != 0) return null;
                var us = (UNICODE_STRING*)b;
                return new string((char*)us->Buffer, 0, us->Length / 2);
            }
        }
        finally { CloseHandle(h); }
    }

    // ── модули внутри игры ──

    private static readonly string[] TrustedDirs = BuildTrustedDirs();

    private static string[] BuildTrustedDirs()
    {
        // только Windows: папку Steam пользователь пишет сам — её DLL проверяются подписью (IsTrustedModule)
        var list = new List<string> { Environment.GetFolderPath(Environment.SpecialFolder.Windows) };
        return list.Select(d => d.TrimEnd('\\') + "\\").ToArray();
    }

    /// <summary>Известные программы, которые законно встраиваются в игры (оверлеи, запись, видеодрайверы)</summary>
    private static readonly string[] KnownVendors =
    [
        "nvidia", "amd", "ati technologies", "intel", "discord", "obs-studio", "obs ", "rivatuner", "rtss", "msi afterburner",
        "overwolf", "medal", "steelseries", "razer", "logitech", "nahimic", "sonic studio", "wallpaper engine", "geforce",
    ];

    private static List<string> ScanModules(int pid)
    {
        var outp = new List<string>();
        nint snap = CreateToolhelp32Snapshot(0x8 | 0x10, (uint)pid); // TH32CS_SNAPMODULE | SNAPMODULE32
        if (snap == -1) return outp;
        try
        {
            var me = new MODULEENTRY32W { dwSize = (uint)sizeof(MODULEENTRY32W) };
            for (bool ok = Module32FirstW(snap, ref me); ok; ok = Module32NextW(snap, ref me))
            {
                string path = new string(me.szExePath);
                if (IsTrustedModule(path)) continue;
                if (!SignedOnce(path)) { outp.Add($"dll:{Path.GetFileName(path)}"); Artifacts.Note(path, "dll"); }
            }
        }
        finally { CloseHandle(snap); }
        return outp;
    }

    /// <summary>DLL, которые подкладывают в папку игры вместо системных (прокси): в папке игры их быть не должно</summary>
    private static readonly string[] ProxyNames = ["dxgi.dll", "d3d11.dll", "d3d9.dll", "version.dll", "winmm.dll", "dinput8.dll", "winhttp.dll", "xinput1_3.dll", "opengl32.dll"];

    /// <summary>Места внутри Windows, куда может писать обычный пользователь: доверия по папке не получают</summary>
    private static readonly string[] WritableInWindows =
    [
        @"\windows\temp\", @"\windows\tasks\", @"\windows\tracing\", @"\windows\debug\", @"\windows\registration\crmlog\",
        @"\system32\tasks\", @"\syswow64\tasks\", @"\system32\spool\drivers\color\", @"\system32\microsoft\crypto\rsa\machinekeys\",
        @"\syswow64\com\dmp\", @"\system32\com\dmp\", @"\system32\fxstmp\", @"\syswow64\fxstmp\", @"\windows\servicing\packages\",
    ];

    /// <summary>
    /// DLL, которую не нужно проверять на подпись. Доверяем только местам, куда обычный пользователь писать не может:
    /// Windows (кроме записываемых папок) и Program Files у известных производителей. Папка Steam, AppData и ProgramData
    /// пишутся без прав администратора — оттуда DLL проверяется подписью (Steam, Discord, NVIDIA свои DLL подписывают).
    /// Папка игры — файлы игры (их сверяет GameFiles), но не прокси-DLL
    /// </summary>
    public static bool IsTrustedModule(string path)
    {
        if (string.IsNullOrEmpty(path)) return true;
        string low = path.ToLowerInvariant();
        // сама игра (в любой библиотеке Steam) — кроме прокси-DLL. Проверяем раньше папки Steam: игра лежит внутри неё
        if (low.Contains(@"\steamapps\common\counter-strike global offensive\")) return !ProxyNames.Contains(Path.GetFileName(low));
        foreach (var w in WritableInWindows) if (low.Contains(w)) return false;
        foreach (var d in TrustedDirs) if (path.StartsWith(d, StringComparison.OrdinalIgnoreCase)) return true;
        // производитель — только папкой сразу под Program Files (туда без администратора не положить)
        var m = System.Text.RegularExpressions.Regex.Match(low, @"^[a-z]:\\(program files[^\\]*)\\([^\\]+)\\");
        if (m.Success) foreach (var v in KnownVendors) if (m.Groups[2].Value.Contains(v.Trim())) return true;
        return false;
    }

    private static readonly Dictionary<int, bool> allowedPid = new();
    private static bool AllowedSigned(int pid)
    {
        if (allowedPid.TryGetValue(pid, out bool v)) return v;
        string? exe = GameFiles.ExePath(pid);
        v = exe == null || exe.StartsWith(Environment.GetFolderPath(Environment.SpecialFolder.Windows), StringComparison.OrdinalIgnoreCase) || SignedOnce(exe);
        if (allowedPid.Count > 500) allowedPid.Clear();
        allowedPid[pid] = v;
        return v;
    }

    /// <summary>
    /// Игра запущена от администратора (или другим пользователем), а Guard — нет: Windows не даёт заглянуть в неё
    /// (модули) и не отдаёт ввод мыши. Сайту — «не вижу», чтобы это не превращалось в ложные находки.
    /// </summary>
    public static bool GameBlind(int pid)
    {
        if (blindCache.pid == pid && Environment.TickCount64 - blindCache.at < 60_000) return blindCache.blind;
        nint snap = CreateToolhelp32Snapshot(0x8 | 0x10, (uint)pid);
        bool blind = snap == -1;
        if (!blind) CloseHandle(snap);
        blindCache = (pid, Environment.TickCount64, blind);
        return blind;
    }
    private static (int pid, long at, bool blind) blindCache;

    private static bool SignedOnce(string path)
    {
        if (signedCache.TryGetValue(path, out bool v)) return v;
        v = Authenticode.IsSigned(path);
        signedCache[path] = v;
        return v;
    }

    // ── кто открыл память игры ──

    /// <summary>
    /// Программы, у которых открыт доступ к памяти игры (чтение или запись) — так работают внешние читы. Без драйвера
    /// Windows не говорит, к какому процессу открыт доступ, поэтому: берём из таблицы описателей всё, что выдано на процесс
    /// с правом чтения/записи памяти, копируем описатель к себе и спрашиваем, чей он. Это выходит у программ, запущенных
    /// без прав администратора (их и большинство «бесплатных» читов); подписанные программы (Steam, Discord, видеодрайвер) — не находка.
    /// </summary>
    public static List<string> ScanHandles(int gamePid)
    {
        var outp = new List<string>();
        int self = Environment.ProcessId;
        nint mine = OpenProcess(0x1000, false, gamePid);
        if (mine == 0) return outp;
        int len = 8 << 20;
        nint buf = Marshal.AllocHGlobal(len);
        try
        {
            int st;
            while ((st = NtQuerySystemInformation(64, (void*)buf, len, out int need)) == unchecked((int)0xC0000004))
            {
                Marshal.FreeHGlobal(buf);
                len = need + (1 << 20);
                buf = Marshal.AllocHGlobal(len);
            }
            if (st != 0) return outp;
            long n = *(long*)buf;
            var e = (HANDLE_ENTRY*)(buf + 16);
            // тип «процесс» — по своему же описателю на игру
            ushort procType = 0;
            for (long i = 0; i < n; i++)
                if ((int)e[i].Pid == self && e[i].Handle == mine) { procType = e[i].Type; break; }
            if (procType == 0) return outp;
            var seen = new HashSet<int>();
            var elevated = new HashSet<int>();
            var names = new Dictionary<int, string?>();
            for (long i = 0; i < n; i++)
            {
                ref var x = ref e[i];
                int pid = (int)x.Pid;
                if (x.Type != procType || pid == self || pid == gamePid || pid <= 4 || (x.Access & 0x38) == 0 || seen.Contains(pid)) continue; // VM_OPERATION|VM_READ|VM_WRITE
                nint owner = OpenProcess(0x40 | 0x1000, false, pid); // PROCESS_DUP_HANDLE
                // запущена от администратора: чей описатель — без драйвера не узнать (Windows 11 прячет адреса объектов
                // от обычных программ). Запоминаем, если это право чтения памяти — разберём после цикла
                if (owner == 0) { if ((x.Access & 0x10) != 0) elevated.Add(pid); continue; }
                try
                {
                    if (!DuplicateHandle(owner, x.Handle, GetCurrentProcess(), out nint dup, 0x1000, false, 0)) continue;
                    int target = GetProcessId(dup);
                    CloseHandle(dup);
                    if (target != gamePid) continue;
                    seen.Add(pid);
                    string? path = GameFiles.ExePath(pid);
                    if (path == null || IsTrustedModule(path) || SignedOnce(path)) continue;
                    outp.Add($"mem:{Path.GetFileName(path)}");
                    Artifacts.Note(path, "mem");
                }
                finally { CloseHandle(owner); }
            }
            // программы от администратора в сеансе игрока (службы Windows — в другом сеансе) с правом чтения памяти
            // какого-то процесса, неподписанные и не из Windows/Program Files. Почти все внешние читы просят «запустить
            // от имени администратора» — так они прятались от проверки выше. Слабая находка: на разбор, не в Telegram
            ProcessIdToSessionId(gamePid, out uint gameSession);
            foreach (int pid in elevated)
            {
                if (seen.Contains(pid) || !ProcessIdToSessionId(pid, out uint sess) || sess != gameSession) continue;
                string? path = GameFiles.ExePath(pid);
                if (path == null || IsTrustedModule(path) || SignedOnce(path)) continue;
                outp.Add($"admin:{Path.GetFileName(path)}");
                Artifacts.Note(path, "admin");
            }
        }
        finally
        {
            Marshal.FreeHGlobal(buf);
            CloseHandle(mine);
        }
        return outp;
    }

    [DllImport("kernel32.dll")] private static extern bool ProcessIdToSessionId(int pid, out uint session);

    // ── код в игре без файла: DLL, загруженная в обход списка модулей (manual map) ──

    /// <summary>
    /// Исполняемая память игры, за которой нет файла (MEM_PRIVATE с правом исполнения). Оверлеи (Steam, Discord, NVIDIA)
    /// ставят перехваты — это страницы по 4–64 КБ; DLL чита, загруженная вручную, — сотни килобайт и больше
    /// </summary>
    public static List<string> ScanExec(int gamePid)
    {
        var outp = new List<string>();
        nint h = OpenProcess(0x0400, false, gamePid); // PROCESS_QUERY_INFORMATION
        if (h == 0) return outp;
        try
        {
            var byAlloc = new Dictionary<nint, long>();
            nint addr = 0;
            int guard = 0;
            while (guard++ < 200_000 && VirtualQueryEx(h, addr, out var m, (nint)sizeof(MEMORY_BASIC_INFORMATION)) != 0)
            {
                // MEM_COMMIT, MEM_PRIVATE, PAGE_EXECUTE | _READ | _READWRITE | _WRITECOPY
                if (m.State == 0x1000 && m.Type == 0x20000 && (m.Protect & 0xF0) != 0)
                    byAlloc[m.AllocationBase] = byAlloc.GetValueOrDefault(m.AllocationBase) + (long)m.RegionSize;
                long next = (long)m.BaseAddress + (long)m.RegionSize;
                if (next <= (long)addr) break;
                addr = (nint)next;
            }
            if (byAlloc.Values.Any(v => v >= 512 * 1024)) outp.Add("exec:в игре исполняемый код без файла (DLL в обход списка модулей)");
        }
        finally { CloseHandle(h); }
        return outp;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MEMORY_BASIC_INFORMATION { public nint BaseAddress, AllocationBase; public uint AllocationProtect; public ushort PartitionId; public nint RegionSize; public uint State, Protect, Type; }
    [DllImport("kernel32.dll")] private static extern nint VirtualQueryEx(nint h, nint addr, out MEMORY_BASIC_INFORMATION info, nint len);

    // ── виртуальная машина: игра внутри ВМ, а чит читает её память снаружи (memflow/KVM, DMA без платы) ──

    private static string? vmCache;
    private static bool vmDone;

    /// <summary>
    /// Гипервизор по CPUID (кроме Hyper-V самой Windows — он есть у всех с «Целостностью памяти») и производитель из
    /// SMBIOS. Изнутри ВМ чит снаружи не виден — значит, игра в ВМ сама по себе находка
    /// </summary>
    public static string? VirtualMachine()
    {
        if (vmDone) return vmCache;
        vmDone = true;
        try
        {
            if (System.Runtime.Intrinsics.X86.X86Base.IsSupported)
            {
                var (_, _, ecx, _) = System.Runtime.Intrinsics.X86.X86Base.CpuId(1, 0);
                if ((ecx & (1 << 31)) != 0)
                {
                    var (_, b, c, d) = System.Runtime.Intrinsics.X86.X86Base.CpuId(0x40000000, 0);
                    string vendor = System.Text.Encoding.ASCII.GetString([.. BitConverter.GetBytes(b), .. BitConverter.GetBytes(c), .. BitConverter.GetBytes(d)]).TrimEnd('\0').Trim();
                    if (vendor.Length > 0 && vendor != "Microsoft Hv") vmCache = $"vm:гипервизор {vendor}";
                }
            }
        }
        catch { }
        if (vmCache == null)
        {
            try
            {
                using var k = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\BIOS");
                string bios = $"{k?.GetValue("SystemManufacturer")} {k?.GetValue("SystemProductName")} {k?.GetValue("BIOSVendor")}";
                foreach (var w in new[] { "QEMU", "VMware", "VirtualBox", "innotek", "Xen", "Bochs", "KVM", "Parallels", "Standard PC (Q35", "Standard PC (i440FX" })
                    if (bios.Contains(w, StringComparison.OrdinalIgnoreCase)) { vmCache = $"vm:{bios.Trim()}"[..Math.Min(80, $"vm:{bios.Trim()}".Length)]; break; }
            }
            catch { }
        }
        return vmCache;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct HANDLE_ENTRY { public nint Object, Pid, Handle; public uint Access; public ushort Trace, Type; public uint Attributes, Reserved; }

    // ── драйверы: уязвимые драйверы, через которые читы получают доступ к ядру (kdmapper и подобные) ──

    /// <summary>Драйверы, которые загружают ради доступа к памяти ядра; у обычного игрока их нет</summary>
    // только однозначные: драйверы утилит ASUS/Gigabyte/RGB, WinIO, SpeedFan, Genshin стоят у честных — их здесь нет
    private static readonly string[] BadDrivers = ["capcom", "kdmapper", "physmem", "iqvw64e"];

    /// <summary>только проверка на этом ПК: какие ещё имена считать опасными</summary>
    private static readonly string[] TestDrivers = (LabMode.Env("F16GUARD_TESTDRIVER") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries);

    /// <summary>Загруженные драйверы (диспетчер служб, без прав администратора) — «driver:имя» для известных опасных</summary>
    public static List<string> ScanDrivers()
    {
        var outp = new List<string>();
        nint scm = OpenSCManagerW(null, null, 0x0005); // SC_MANAGER_CONNECT | SC_MANAGER_ENUMERATE_SERVICE
        if (scm == 0) return outp;
        try
        {
            uint resume = 0;
            QueryServiceStatusEx(scm, 0, 0x0000000B, 0x1, null, 0, out uint need, out uint count, ref resume, null); // SERVICE_DRIVER, SERVICE_ACTIVE
            if (need == 0) return outp;
            var buf = new byte[need + 4096];
            resume = 0;
            fixed (byte* b = buf)
            {
                if (!QueryServiceStatusEx(scm, 0, 0x0000000B, 0x1, b, (uint)buf.Length, out _, out count, ref resume, null)) return outp;
                for (int i = 0; i < count; i++)
                {
                    var e = (ENUM_SERVICE_STATUS_PROCESSW*)(b + i * sizeof(ENUM_SERVICE_STATUS_PROCESSW));
                    string name = new string(e->ServiceName).ToLowerInvariant();
                    foreach (var bad in BadDrivers.Concat(TestDrivers)) if (name == bad) outp.Add($"driver:{name}");
                    // имя службы читер меняет как хочет — смотрим и сам файл драйвера
                    try { if (DriverFileFlag(scm, name) is { } f) outp.Add(f); } catch { }
                }
            }
        }
        finally { CloseServiceHandle(scm); }
        return outp;
    }

    /// <summary>Исходные имена файлов уязвимых драйверов (из сведений о версии внутри файла — переименование их не меняет)</summary>
    private static readonly string[] BadOriginalNames = ["iqvw64e.sys", "iqvw64.sys", "capcom.sys", "kdmapper", "physmem.sys", "gdrv.sys", "dbutil_2_3.sys", "winring0.sys", "winring0x64.sys", "asrdrv10.sys", "atillk64.sys"];

    private static readonly Dictionary<string, (long size, long time, string? flag)> driverCache = new();

    /// <summary>
    /// Файл драйвера службы: из папки пользователя или временной (kdmapper и подобные кладут уязвимый драйвер в %TEMP%),
    /// файл удалён при работающем драйвере (так заметают следы), исходное имя файла — известный уязвимый драйвер,
    /// SHA-256 — в списке сайта (пульт → «Что ищет Guard» → суммы файлов)
    /// </summary>
    private static string? DriverFileFlag(nint scm, string name)
    {
        nint svc = OpenServiceW(scm, name, 0x0001); // SERVICE_QUERY_CONFIG
        if (svc == 0) return null;
        string? bin;
        try
        {
            QueryServiceConfigW(svc, null, 0, out uint need);
            if (need == 0 || need > 64 * 1024) return null;
            var buf = new byte[need];
            fixed (byte* b = buf)
            {
                if (!QueryServiceConfigW(svc, b, need, out _)) return null;
                char* p = ((QUERY_SERVICE_CONFIGW*)b)->BinaryPathName;
                bin = p == null ? null : new string(p);
            }
        }
        finally { CloseServiceHandle(svc); }
        if (string.IsNullOrWhiteSpace(bin)) return null;
        string path = bin.Trim().Trim('"');
        string win = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        if (path.StartsWith(@"\SystemRoot\", StringComparison.OrdinalIgnoreCase)) path = win + path[11..];
        else if (path.StartsWith(@"\??\")) path = path[4..];
        else if (path.StartsWith(@"system32\", StringComparison.OrdinalIgnoreCase)) path = Path.Combine(win, path);
        string low = path.ToLowerInvariant();
        string where = Path.GetFileName(path);
        if (low.Contains(@"\users\") || low.Contains(@"\windows\temp\") || low.Contains(@"\appdata\")) return $"driver:{name} загружен из папки пользователя ({where})";
        var fi = new FileInfo(path);
        if (!fi.Exists) return low.EndsWith(".sys") && Path.IsPathRooted(path) ? $"driver:{name} работает, а файла {where} уже нет" : null;
        long t = fi.LastWriteTimeUtc.Ticks;
        if (driverCache.TryGetValue(path, out var c) && c.size == fi.Length && c.time == t) return c.flag;
        string? flag = null;
        try
        {
            var vi = System.Diagnostics.FileVersionInfo.GetVersionInfo(path);
            string orig = (vi.OriginalFilename ?? "").Trim().ToLowerInvariant();
            if (orig.Length > 0 && BadOriginalNames.Any(b => orig == b || orig.StartsWith(b))) flag = $"driver:{name} — это {orig}";
        }
        catch { }
        if (flag == null && fi.Length < 8 * 1024 * 1024)
        {
            var hashes = Sweep.Hashes();
            if (hashes.Count > 0)
            {
                using var f = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
                string sum = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(f)).ToLowerInvariant();
                if (hashes.Contains(sum)) flag = $"driver:{name} — файл из списка ({where})";
            }
        }
        if (flag != null) Artifacts.Note(path, "driver");
        if (driverCache.Count > 2000) driverCache.Clear();
        driverCache[path] = (fi.Length, t, flag);
        return flag;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct QUERY_SERVICE_CONFIGW { public uint ServiceType, StartType, ErrorControl; public char* BinaryPathName, LoadOrderGroup; public uint TagId; public char* Dependencies, ServiceStartName, DisplayName; }
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] private static extern nint OpenServiceW(nint scm, string name, uint access);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] private static extern bool QueryServiceConfigW(nint svc, byte* buf, uint size, out uint need);

    [StructLayout(LayoutKind.Sequential)]
    private struct ENUM_SERVICE_STATUS_PROCESSW { public char* ServiceName; public char* DisplayName; public uint Type, State, Controls, Win32Exit, SpecificExit, CheckPoint, WaitHint, ProcessId, Flags; }

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode)] private static extern nint OpenSCManagerW(string? machine, string? db, uint access);
    [DllImport("advapi32.dll")] private static extern bool CloseServiceHandle(nint h);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, EntryPoint = "EnumServicesStatusExW")]
    private static extern bool QueryServiceStatusEx(nint scm, int level, uint type, uint state, byte* buf, uint size, out uint need, out uint count, ref uint resume, string? group);

    // ── окна поверх игры и окна, скрытые от записи экрана ──

    /// <summary>Программы, чьи прозрачные окна поверх игры — норма (оверлеи, запись, уведомления)</summary>
    private static readonly HashSet<string> OverlayAllowed = new(StringComparer.OrdinalIgnoreCase)
    {
        "discord", "steam", "steamwebhelper", "obs64", "obs32", "nvidia share", "nvcontainer", "nvidia overlay", "gamebar", "gamebarftserver",
        "rtss", "msiafterburner", "overwolf", "ow-overlay", "medal", "f16guard", "explorer", "shellexperiencehost", "startmenuexperiencehost", "textinputhost",
        "searchhost", "msedgewebview2", "teamspeak", "ts3client_win64", "radeonsoftware", "amdrsserv", "widgets",
    };

    /// <summary>Инструменты, с которыми рядом с игрой делать нечего: память, отладчики, инжекторы</summary>
    private static readonly string[] Tools = ["cheatengine", "cheat engine", "x64dbg", "x32dbg", "reclass", "extreme injector", "xenos", "processhacker", "process hacker", "systeminformer", "system informer", "ida64", "ollydbg"];
    /// <summary>браузеры и мессенджеры: в заголовке вкладки или чата «aimbot» — не находка</summary>
    private static readonly HashSet<string> TitleSkip = new(StringComparer.OrdinalIgnoreCase)
    {
        "chrome", "msedge", "firefox", "opera", "browser", "yandex", "brave", "vivaldi", "discord", "telegram", "whatsapp", "teamspeak", "ts3client_win64", "steamwebhelper", "steam", "code", "notepad", "explorer",
    };
    private static readonly string[] CheatWords = ["aimbot", "wallhack", "triggerbot", "injector", "cheat menu", "esp hack"];

    private static List<string> ScanWindows(int gamePid)
    {
        var outp = new List<string>();
        nint game = 0;
        RECT gameRect = default;
        var windows = new List<(nint h, int pid)>();
        EnumWindowsCollect(windows);
        foreach (var (h, pid) in windows)
            if (pid == gamePid && IsWindowVisible(h) && GetWindowRect(h, out var r) && r.Right - r.Left > 300) { game = h; gameRect = r; break; }
        var names = new Dictionary<int, string>();
        string Name(int pid)
        {
            if (names.TryGetValue(pid, out var n)) return n;
            try { using var p = Process.GetProcessById(pid); n = p.ProcessName; } catch { n = "?"; }
            names[pid] = n;
            return n;
        }
        int self = Environment.ProcessId;
        foreach (var (h, pid) in windows)
        {
            if (pid == gamePid || pid == self || !IsWindowVisible(h)) continue;
            string name = Name(pid);
            string low = name.ToLowerInvariant();
            // окно, скрытое от записи экрана (WDA_EXCLUDEFROMCAPTURE) — так прячут меню читов от стримов и скриншотов
            // разрешённые программы — по имени и подписи файла (чит с именем discord.exe подписи Discord не имеет)
            bool allowed = OverlayAllowed.Contains(name) && AllowedSigned(pid);
            if (GetWindowDisplayAffinity(h, out uint aff) && aff == 0x11 && !allowed) outp.Add($"hidden:{name}");
            // прозрачное окно «сквозь которое проходит мышь» поверх окна игры — так рисуют ESP
            if (game != 0 && !allowed)
            {
                long ex = GetWindowLongPtrW(h, -20);
                bool clickThrough = (ex & 0x20) != 0 && (ex & 0x80000) != 0; // WS_EX_TRANSPARENT | WS_EX_LAYERED
                if (clickThrough && GetWindowRect(h, out var r) && Overlap(r, gameRect) > 0.5) outp.Add($"overlay:{name}");
            }
            foreach (var t in Tools) if (low.Contains(t.Replace(" ", ""))) outp.Add($"tool:{name}");
            if (TitleSkip.Contains(name)) continue;
            string title = Title(h).ToLowerInvariant();
            foreach (var w in CheatWords) if (title.Contains(w)) outp.Add($"title:{name}");
            foreach (var t in Tools) if (title.Contains(t)) outp.Add($"tool:{name}");
        }
        return outp.Distinct().ToList();
    }

    private static double Overlap(RECT a, RECT b)
    {
        int w = Math.Min(a.Right, b.Right) - Math.Max(a.Left, b.Left), h = Math.Min(a.Bottom, b.Bottom) - Math.Max(a.Top, b.Top);
        if (w <= 0 || h <= 0) return 0;
        double game = (double)(b.Right - b.Left) * (b.Bottom - b.Top);
        return game <= 0 ? 0 : w * (double)h / game;
    }

    private static string Title(nint h)
    {
        char* buf = stackalloc char[256];
        int n = GetWindowTextW(h, buf, 256);
        return n > 0 ? new string(buf, 0, n) : "";
    }

    private static List<(nint, int)>? collecting;

    private static void EnumWindowsCollect(List<(nint, int)> list)
    {
        collecting = list;
        EnumWindows(&OnWindow, 0);
        collecting = null;
    }

    [UnmanagedCallersOnly]
    private static int OnWindow(nint h, nint l)
    {
        GetWindowThreadProcessId(h, out uint pid);
        collecting?.Add((h, (int)pid));
        return 1;
    }

    // ── Windows ──
    [StructLayout(LayoutKind.Sequential)] private struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct UNICODE_STRING { public ushort Length, MaximumLength; public nint Buffer; }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct MODULEENTRY32W
    {
        public uint dwSize, th32ModuleID, th32ProcessID, GlblcntUsage, ProccntUsage;
        public nint modBaseAddr;
        public uint modBaseSize;
        public nint hModule;
        public fixed char szModule[256];
        public fixed char szExePath[260];
    }

    [DllImport("kernel32.dll")] private static extern nint OpenProcess(uint access, bool inherit, int pid);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(nint h);
    [DllImport("kernel32.dll")] private static extern nint GetCurrentProcess();
    [DllImport("kernel32.dll")] private static extern int GetProcessId(nint h);
    [DllImport("kernel32.dll")] private static extern bool DuplicateHandle(nint srcProc, nint src, nint dstProc, out nint dst, uint access, bool inherit, uint options);
    [DllImport("ntdll.dll")] private static extern int NtQueryInformationProcess(nint h, int cls, void* info, int len, out int ret);
    [DllImport("ntdll.dll")] private static extern int NtQuerySystemInformation(int cls, void* info, int len, out int ret);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern nint CreateToolhelp32Snapshot(uint flags, uint pid);
    [DllImport("kernel32.dll")] private static extern bool Module32FirstW(nint snap, ref MODULEENTRY32W me);
    [DllImport("kernel32.dll")] private static extern bool Module32NextW(nint snap, ref MODULEENTRY32W me);
    [DllImport("user32.dll")] private static extern bool EnumWindows(delegate* unmanaged<nint, nint, int> cb, nint l);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint h, out uint pid);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(nint h);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(nint h, out RECT r);
    [DllImport("user32.dll")] private static extern long GetWindowLongPtrW(nint h, int i);
    [DllImport("user32.dll")] private static extern bool GetWindowDisplayAffinity(nint h, out uint affinity);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextW(nint h, char* buf, int max);
}
