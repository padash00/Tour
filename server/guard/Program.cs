using System.Text.Json;
using System.Diagnostics;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using static F16Guard.Native;

namespace F16Guard;

/// <summary>
/// F16 Guard. Скачанный exe при запуске сам ставит себя в профиль пользователя (%LOCALAPPDATA%\F16Guard), в автозапуск
/// и запускает установленную копию — без прав администратора и без перезагрузки. Установленная копия живёт в трее и
/// каждые несколько секунд шлёт на сайт подписанную отметку. Новая версия ставится поверх: старая копия закрывается сама.
/// </summary>
internal static unsafe class Program
{
    public static readonly bool Debug = Environment.GetEnvironmentVariable("F16GUARD_DEBUG") == "1";
    public static readonly string Home = LabMode.Env("F16GUARD_HOME") is { Length: > 0 } h ? h : PickHome();

    /// <summary>
    /// Папка Guard: %LOCALAPPDATA%\F16Guard. Если она недоступна для записи (киоск-профиль, запреты клуба) — %TEMP%\F16Guard,
    /// в крайнем случае рядом с самим exe. Без записываемой папки нет ключа устройства и журнала.
    /// </summary>
    private static string PickHome()
    {
        foreach (var root in new[] { Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), Path.GetTempPath(), Path.GetDirectoryName(Environment.ProcessPath) ?? "" })
        {
            if (string.IsNullOrEmpty(root) || !Path.IsPathRooted(root)) continue;
            string dir = Path.Combine(root, "F16Guard");
            try
            {
                Directory.CreateDirectory(dir);
                string probe = Path.Combine(dir, ".write");
                File.WriteAllText(probe, "1");
                File.Delete(probe);
                return dir;
            }
            catch { }
        }
        return Path.Combine(Path.GetTempPath(), "F16Guard");
    }
    private static readonly string Installed = Path.Combine(Home, "F16Guard.exe");
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\F16Guard";
    /// <summary>копия Guard для проверки (F16GUARD_HOME) — со своими именами: не мешает настоящему Guard на том же ПК</summary>
    private static readonly string Tag = LabMode.Env("F16GUARD_HOME") is { Length: > 0 } ? ".lab" + Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(Home.ToLowerInvariant())))[..8] : "";
    /// <summary>копия для проверки не трогает автозапуск и «Приложения» настоящего Guard</summary>
    private static bool Lab => Tag.Length > 0;
    private static readonly string MutexName = $@"Local\F16Guard.Running{Tag}";
    private static readonly string QuitName = $@"Local\F16Guard.Quit{Tag}";
    private static readonly string ShowName = $@"Local\F16Guard.Show{Tag}";
    private const uint WM_APP_UPDATE = WM_USER + 2, WM_APP_SHOW = WM_USER + 3, WM_APP_CLOSEWIN = WM_USER + 4;

    /// <summary>окно Guard создаётся и закрывается только в потоке значка (там цикл сообщений для WebView2)</summary>
    public static void PostShow() => PostMessageW(window, WM_APP_SHOW, 0, 0);
    public static void PostCloseWindow() => PostMessageW(window, WM_APP_CLOSEWIN, 0, 0);
    public static nint TrayIconSmall() => TrayIcon("ok");
    public static nint TrayIconLarge()
    {
        try
        {
            string f = Path.Combine(Home, "guard-ok.ico");
            int size = GetSystemMetrics(11); // SM_CXICON
            nint h = LoadImageW(0, f, 1, size, size, 0x10);
            return h != 0 ? h : TrayIcon("ok");
        }
        catch { return TrayIcon("ok"); }
    }
    private const int CmdSite = 1, CmdQuit = 2, CmdOpen = 3;

    private static nint window;
    private static NOTIFYICONDATA icon;
    private static volatile string tip = "F16 Guard — запуск";
    private static string? balloon;
    private static string? lastShown;

    [STAThread]
    private static int Main(string[] args)
    {
        // проверка на тестовом сервере (F16GUARD_URL, F16GUARD_HOME): три отметки без установки, итог в selftest.txt
        if (args.Contains("--selftest")) return SelfTest();
        // проверка определения Steam без сети: пишет аккаунт и способ в steam-test.txt рядом с данными Guard
        if (args.Contains("--steam-test")) { Directory.CreateDirectory(Home); File.WriteAllText(Path.Combine(Home, "steam-test.txt"), $"{Probe.SteamId() ?? "нет"} | {Probe.SteamHow}"); return 0; }
        // описание файла для ИИ-разбора (как его увидит сайт) — в describe.json рядом с данными Guard; для проверки на стенде
        if (Array.IndexOf(args, "--describe") is int di and >= 0 && di + 1 < args.Length)
        {
            Directory.CreateDirectory(Home);
            var art = Artifacts.Describe(args[di + 1], "lab");
            File.WriteAllText(Path.Combine(Home, "describe.json"), art == null ? "null" : JsonSerializer.Serialize(art, Json.Default.Artifact));
            return 0;
        }
        if (LabMode.On && args.Contains("--lab-tpm-delete")) { Tpm.Delete(Tpm.Name); return 0; }
        // стенд: ложные срабатывания — какие DLL/EXE честных программ в этих папках Guard счёл бы «неподписанной DLL в игре»
        if (LabMode.On && Array.IndexOf(args, "--lab-fp") is int fi and >= 0)
        {
            Directory.CreateDirectory(Home);
            var lines = new List<string>();
            int total = 0, flagged = 0;
            foreach (var dir in args.Skip(fi + 1).Where(Directory.Exists))
            {
                int n = 0, bad = 0;
                foreach (var f in Directory.EnumerateFiles(dir, "*.*", new EnumerationOptions { RecurseSubdirectories = true, IgnoreInaccessible = true, MaxRecursionDepth = 6 })
                    .Where(x => x.EndsWith(".dll", StringComparison.OrdinalIgnoreCase) || x.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)).Take(4000))
                {
                    n++;
                    if (Checks.IsTrustedModule(f) || Authenticode.IsSigned(f)) continue;
                    bad++;
                    if (bad <= 40) lines.Add($"  ЛОЖНОЕ? {f}");
                }
                total += n; flagged += bad;
                lines.Insert(0, $"{dir}: файлов {n}, было бы находок {bad}");
            }
            lines.Insert(0, $"всего файлов {total}, находок {flagged}");
            File.WriteAllLines(Path.Combine(Home, "lab-fp.txt"), lines);
            return 0;
        }
        if (args.Contains("--uninstall")) return Uninstall();
        if (args.Contains("--selftest-checks"))
        {
            var sw = Stopwatch.StartNew();
            var found = Checks.ScanNow();
            Directory.CreateDirectory(Home);
            long gameMs = sw.ElapsedMilliseconds;
            // сеть и папки — по спискам из rules.json (сайт присылает их с отметкой)
            var rules = JsonSerializer.Deserialize(File.Exists(Path.Combine(Home, "rules.json")) ? File.ReadAllText(Path.Combine(Home, "rules.json")) : "{\"v\":\"\",\"domains\":[],\"files\":[],\"hashes\":[]}", Json.Default.Rules)!;
            sw.Restart();
            var dnsNames = Sweep.DnsCache().Count;
            var net = Sweep.ScanDns(rules);
            long netMs = sw.ElapsedMilliseconds;
            var files = Sweep.ScanFiles(rules);
            var devRules = (rules.devices ?? []).Concat((LabMode.Env("F16GUARD_TESTDEVICE") ?? "").Split(',', StringSplitOptions.RemoveEmptyEntries)).Select(x => x.ToLowerInvariant()).ToList();
            sw.Restart();
            var devs = Sweep.ScanDevices(devRules);
            long devMs = sw.ElapsedMilliseconds;
            var remote = Sweep.ScanRemote();
            // игра (или процесс, который за неё выдаёт F16GUARD_TESTGAME): снимок окна и суммы файлов
            var bench = LabMode.Env("F16GUARD_BENCHSHOT") == "1" ? Shot.Bench() : default;
            var shotPng = Shot.Capture();
            if (shotPng != null) File.WriteAllBytes(Path.Combine(Home, "selftest-shot.jpg"), shotPng);
            var gamePid = Checks.GamePid();
            var gameExe = gamePid != null ? GameFiles.ExePath(gamePid.Value) : null;
            var gameRep = gameExe != null ? GameFiles.Compute(gameExe) : null;
            var proc = Process.GetCurrentProcess();
            File.WriteAllLines(Path.Combine(Home, "selftest-checks.txt"), [$"игра: {Checks.GamePid()}", $"время: {gameMs} мс", .. found,
                $"кэш DNS: {dnsNames} имён, {netMs} мс", .. net,
                $"папки: {Sweep.LastScanFiles} записей, {Sweep.LastScanMs} мс", .. Sweep.LastScanDetail, .. files,
                $"Steam на ПК: {Probe.SteamId() ?? "не найден"}",
                $"подпись выпуска: {ReleaseCheck()}",
                $"защита: {string.Join(", ", Probe.Security().Select(f => $"{f.name} {(f.ok ? "да" : "нет")}"))}",
                $"подпись ядра: тестовая {(Probe.CodeIntegrity().testSign ? "ВКЛ" : "нет")}, отладка {(Probe.CodeIntegrity().debug ? "ВКЛ" : "нет")}",
                $"порты CS2: {(Probe.Cs2Ports() is { } cps ? string.Join(", ", cps) : "нет")}",
                $"виртуальная машина: {Checks.VirtualMachine() ?? "нет"}",
                $"код без файла в игре: {(Checks.GamePid() is { } gp ? (Checks.ScanExec(gp) is { Count: > 0 } ex ? ex[0] : "нет") : "игра не запущена")}",
                $"драйверы: {(Checks.ScanDrivers() is { Count: > 0 } dr ? string.Join(", ", dr) : "опасных нет")}",
                $"устройства: {devMs} мс", .. devs,
                $"удалённый доступ: {(remote.Count == 0 ? "нет" : string.Join(", ", remote))}",
                $"замер снимка 1920×1080: захват {bench.grabMs} мс, сжатие {bench.encMs} мс, {bench.bytes / 1024} КБ",
                $"снимок: {(shotPng == null ? $"нет ({Shot.LastReason})" : $"{shotPng.Length / 1024} КБ")}",
                $"файлы игры: {(gameRep == null ? "нет" : $"сборка {gameRep.b}, {string.Join(", ", gameRep.f.Select(kv => $"{kv.Key} {kv.Value[..8]}"))}")}",
                $"процессор всего: {proc.TotalProcessorTime.TotalMilliseconds:0} мс, память: {proc.PeakWorkingSet64 >> 20} МБ"]);
            return 0;
        }
        string self = Environment.ProcessPath ?? "";
        if (!string.Equals(Path.GetFullPath(self), Path.GetFullPath(Installed), StringComparison.OrdinalIgnoreCase))
        {
            if (Install(self, quiet: args.Contains("--update"), keepWindow: args.Contains("--keep-window")) == 0) return 0;
            // установить не дали (запреты клуба, AppLocker) — работаем прямо отсюда, без автозапуска
            Log("установка не удалась — Guard работает на месте, без автозапуска");
        }

        using var mutex = new Mutex(true, MutexName, out bool first);
        if (!first)
        {
            // уже работает: попросить его открыть окно
            if (args.Contains("--show") && EventWaitHandle.TryOpenExisting(ShowName, out var show)) { show.Set(); show.Dispose(); }
            return 0;
        }
        // после автообновления скачанный файл больше не нужен
        try { Directory.Delete(Path.Combine(Home, "update"), true); } catch { }
        using var quit = new EventWaitHandle(false, EventResetMode.AutoReset, QuitName);
        using var showEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowName);
        CreateTray();
        Ui.Start();
        new Thread(() => { while (true) { showEvent.WaitOne(); Ui.Show(); } }) { IsBackground = true }.Start();
        if (args.Contains("--show")) Ui.Show();
        new Thread(() => { quit.WaitOne(); PostMessageW(window, WM_DESTROY, 0, 0); }) { IsBackground = true }.Start();
        new Thread(BeatLoop) { IsBackground = true }.Start();
        Sweep.Start();
        Checks.Start();
        Input.Start();
        while (GetMessageW(out var msg, 0, 0, 0) > 0)
        {
            TranslateMessage(ref msg);
            DispatchMessageW(ref msg);
        }
        Shell_NotifyIconW(NIM_DELETE, ref icon);
        GuardWindow.Close();
        Ui.CloseEdge();
        return 0;
    }

    /// <summary>Выключить Guard (кнопка «Выйти» в окне): значок убирается, окно закрывается</summary>
    public static void Quit()
    {
        Log("выход по кнопке");
        PostMessageW(window, WM_DESTROY, 0, 0);
    }

    /// <summary>Короткий журнал Guard (guard.log в его папке): для разбора проблем у игрока, не больше 256 КБ</summary>
    public static void Log(string line)
    {
        try
        {
            string f = Path.Combine(Home, "guard.log");
            if (File.Exists(f) && new FileInfo(f).Length > 256 * 1024) File.Delete(f);
            File.AppendAllText(f, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {line}{Environment.NewLine}");
        }
        catch { }
    }

    /// <summary>Удаление: закрыть работающий Guard, убрать автозапуск и запись в «Приложениях», стереть папку</summary>
    private static int Uninstall()
    {
        const uint MB_YESNO = 0x4;
        if (MessageBoxW(0, "Удалить F16 Guard?\n\nБез него сервер F16 Arena с включённым античитом не пустит в матч.", "F16 Guard", MB_YESNO | MB_ICONWARNING) != 6) return 0; // IDYES
        if (EventWaitHandle.TryOpenExisting(QuitName, out var running)) { running.Set(); running.Dispose(); }
        try { using var run = Registry.CurrentUser.OpenSubKey(RunKey, true); run?.DeleteValue("F16 Guard", false); } catch { }
        try { Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false); } catch { }
        // свою папку (и этот exe) стереть изнутри нельзя — поручаем cmd через пару секунд, когда Guard закроется
        var psi = new ProcessStartInfo("cmd.exe") { UseShellExecute = false, CreateNoWindow = true };
        psi.ArgumentList.Add("/c");
        psi.ArgumentList.Add($"ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"{Home}\"");
        Process.Start(psi)?.Dispose();
        MessageBoxW(0, "F16 Guard удалён.", "F16 Guard", MB_OK | MB_ICONINFORMATION);
        return 0;
    }

    private static void RegisterUninstall()
    {
        // в «Параметры → Приложения»: удалить Guard можно, как любую программу (для пользователя, без прав администратора)
        using var un = Registry.CurrentUser.CreateSubKey(UninstallKey);
        un.SetValue("DisplayName", "F16 Guard");
        un.SetValue("DisplayVersion", Site.Version);
        un.SetValue("Publisher", "F16 Arena");
        un.SetValue("DisplayIcon", $"\"{Installed}\",0");
        un.SetValue("UninstallString", $"\"{Installed}\" --uninstall");
        un.SetValue("InstallLocation", Home);
        un.SetValue("URLInfoAbout", Site.Home + "/guard");
        un.SetValue("NoModify", 1, RegistryValueKind.DWord);
        un.SetValue("NoRepair", 1, RegistryValueKind.DWord);
        un.SetValue("EstimatedSize", (int)(new FileInfo(Installed).Length / 1024), RegistryValueKind.DWord);
    }

    private static int SelfTest()
    {
        var site = new Site();
        var log = new List<string>();
        for (int i = 0; i < 3; i++)
        {
            bool ok;
            try { ok = site.Beat().GetAwaiter().GetResult(); }
            catch (Exception e) { ok = false; log.Add(e.Message); }
            log.Add($"beat {i}: {(ok ? "ok" : "fail")} status={site.Status}");
        }
        Directory.CreateDirectory(Home);
        File.WriteAllLines(Path.Combine(Home, "selftest.txt"), log);
        return site.Status is "ok" or "no_steam" or "logged_out" ? 0 : 1;
    }

    /// <summary>Установка или обновление: закрыть старую копию, положить себя в профиль, автозапуск, запустить</summary>
    private static int Install(string self, bool quiet = false, bool keepWindow = false)
    {
        try
        {
            Directory.CreateDirectory(Home);
            if (EventWaitHandle.TryOpenExisting(QuitName, out var running))
            {
                running.Set();
                running.Dispose();
            }
            for (int i = 0; ; i++)
            {
                try
                {
                    File.Copy(self, Installed, true);
                    break;
                }
                catch (IOException) when (i < 20)
                {
                    Thread.Sleep(250); // старая копия ещё закрывается
                }
            }
            if (!Lab) using (var run = Registry.CurrentUser.CreateSubKey(RunKey)) run.SetValue("F16 Guard", $"\"{Installed}\"");
            if (!Lab) RegisterUninstall();
            // установленная копия сразу открывает своё окно — оно и показывает, что всё готово
            var start = new ProcessStartInfo(Installed) { UseShellExecute = false };
            if (!quiet || keepWindow) start.ArgumentList.Add("--show"); // автообновление — без окна, если оно не было открыто
            Process.Start(start)?.Dispose();
            return 0;
        }
        catch (Exception e)
        {
            Log($"установка: {e.GetType().Name}: {e.Message}");
            return 1;
        }
    }

    /// <summary>связь с сайтом — общая для цикла отметок и окна (кнопки «Войти» и «Выйти из аккаунта»)</summary>
    public static readonly Site Site = new();
    private static readonly AutoResetEvent wake = new(false);
    private static long loginWaitUntil;

    /// <summary>«Войти через F16 Arena»: следующая отметка просит код входа, сайт откроется с ним</summary>
    public static void Login()
    {
        Site.Pending = "login";
        loginWaitUntil = Environment.TickCount64 + 10 * 60_000;
        wake.Set();
    }

    /// <summary>«Выйти из аккаунта»: Guard остаётся работать, но без аккаунта сервер с античитом не пустит</summary>
    public static void Logout()
    {
        Site.Pending = "logout";
        wake.Set();
    }

    private static string? updateTried;
    private static long updateRetryAt;
    private static long lastCollect;

    /// <summary>
    /// Автообновление: скачать новую версию, сверить SHA-256 и запустить её — она ставится поверх этой (старая копия
    /// закрывается сама, окно не открывается). Не вышло — попробуем со следующей версией, не каждые 10 секунд.
    /// </summary>
    private static void TryUpdate(Site site, Update up)
    {
        // при сбое (медленная сеть клуба) — повтор через 5 минут, а не только после перезапуска
        if (Environment.TickCount64 < updateRetryAt) return;
        // только вперёд: старый выпуск с настоящей подписью не ставим (в нём могли быть закрытые дыры)
        if (!Version.TryParse(up.version, out var nv) || !Version.TryParse(Site.Version, out var cv) || nv <= cv) { updateTried = up.version; return; }
        updateRetryAt = Environment.TickCount64 + 5 * 60_000;
        try
        {
            string? file = site.Download(up).GetAwaiter().GetResult();
            if (file == null) { Log($"обновление {up.version}: нет подписи выпуска или сумма не сошлась — не ставлю"); return; }
            updateTried = up.version;
            Log($"обновление {Site.Version} → {up.version}");
            var psi = new ProcessStartInfo(file) { UseShellExecute = false };
            psi.ArgumentList.Add("--update");
            if (GuardWindow.Hwnd != 0) psi.ArgumentList.Add("--keep-window"); // окно было открыто — новая версия откроет его снова
            Process.Start(psi)?.Dispose();
        }
        catch (Exception e) { Log($"обновление {up.version}: {e.Message}"); }
    }

    public static bool WaitingLogin => Site.Account == null && Environment.TickCount64 < loginWaitUntil;

    private static void BeatLoop()
    {
        var site = Site;
        int fails = 0;
        while (true)
        {
            bool ok;
            try { ok = site.Beat().GetAwaiter().GetResult(); }
            catch (Exception e) { ok = false; if (fails < 3) Log($"отметка: {e.GetType().Name}: {e.Message}"); }
            fails = ok ? 0 : fails + 1;
            if (site.LoginCode is { } code)
            {
                site.LoginCode = null; // код одноразовый: сайт открываем один раз
                OpenUrl($"{Site.Url}/guard/login?code={code}");
                Log("вход: открыт сайт");
            }
            if (site.Account != null)
            {
                // вход подтвердили на сайте — окно Guard само выходит поверх браузера: видно, что вошли
                if (loginWaitUntil != 0)
                {
                    Log("вход: подтверждён на сайте — показываю окно");
                    Ui.Show();
                    balloon = $"F16 Guard — вошли как {site.Account.nickname}, Guard работает";
                }
                loginWaitUntil = 0;
            }
            if (site.Update is { } up && up.version != updateTried) TryUpdate(site, up);
            Ui.Online = ok || (fails < 3 && Ui.Beats > 0);
            Ui.Registered = site.Registered;
            if (ok) { Ui.LastBeat = DateTime.UtcNow; Ui.Beats++; }
            Ui.Status = fails >= 3 ? "offline" : site.Status ?? "connecting";
            Ui.Ban = site.Ban;
            string text = !ok ? (fails >= 3 ? "нет связи с сайтом F16 Arena" : tip.Replace("F16 Guard — ", ""))
                : site.Status switch
                {
                    "ok" => "работает",
                    "no_steam" => "запустите Steam",
                    "banned" => $"ПК заблокирован{(site.Ban != null ? $": {site.Ban}" : "")}",
                    "outdated" => "устарел — скачайте новую версию на сайте",
                    null => "подключение…",
                    _ => site.Status,
                };
            tip = $"F16 Guard — {text}";
            // всплывающее сообщение — только когда состояние стало плохим или снова хорошим
            if (site.Status is "banned" or "outdated" or "no_steam" || (fails >= 3)) balloon = tip;
            else if (lastShown != null && text == "работает") balloon = tip;
            PostMessageW(window, WM_APP_UPDATE, 0, 0);
            // первая отметка после запуска — только вызов; вторая с подписью сразу, чтобы статус появился без ожидания
            // первая отметка после запуска — только вызов, вторая с подписью сразу; ждём подтверждения входа — чаще
            var pause = ok && site.Status == null ? TimeSpan.FromMilliseconds(300)
                : !ok ? TimeSpan.FromSeconds(Math.Min(5 * (fails + 1), 30))
                : WaitingLogin ? TimeSpan.FromSeconds(2)
                : TimeSpan.FromSeconds(site.Every);
            wake.WaitOne(pause);
            // раз в 5 минут убираем за собой память: Guard живёт сутками, пусть занимает минимум
            if (Environment.TickCount64 - lastCollect > 300_000) { lastCollect = Environment.TickCount64; GC.Collect(2, GCCollectionMode.Aggressive, true, true); }
        }
    }

    private static void CreateTray()
    {
        var hinst = GetModuleHandleW(0);
        fixed (char* cls = "F16GuardTray")
        {
            var wc = new WNDCLASSEX { cbSize = (uint)sizeof(WNDCLASSEX), lpfnWndProc = &WndProc, hInstance = hinst, lpszClassName = cls };
            RegisterClassExW(ref wc);
        }
        window = CreateWindowExW(0, "F16GuardTray", "F16GuardTray", 0, 0, 0, 0, 0, 0, 0, hinst, 0);
        icon = new NOTIFYICONDATA { cbSize = (uint)sizeof(NOTIFYICONDATA), hWnd = window, uID = 1, uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP, uCallbackMessage = WM_APP_TRAY, hIcon = TrayIcon("ok") };
        fixed (char* t = icon.szTip) SetFixed(t, 128, tip);
        Shell_NotifyIconW(NIM_ADD, ref icon);
    }

    private static readonly Dictionary<string, nint> icons = new();

    /// <summary>Свой значок (оранжевый щит — всё хорошо, красный — проблема) нужного трею размера; файл — во встроенных ресурсах</summary>
    private static nint TrayIcon(string kind)
    {
        if (icons.TryGetValue(kind, out var h)) return h;
        try
        {
            string f = Path.Combine(Home, $"guard-{kind}.ico");
            using (var res = typeof(Program).Assembly.GetManifestResourceStream($"icon/guard-{kind}.ico")!)
            using (var file = File.Create(f)) res.CopyTo(file);
            int size = GetSystemMetrics(49); // SM_CXSMICON — размер значка трея с учётом масштаба экрана
            h = LoadImageW(0, f, 1, size, size, 0x10);
        }
        catch { h = 0; }
        if (h == 0) h = LoadIconW(0, IDI_SHIELD);
        icons[kind] = h;
        return h;
    }

    private static void UpdateTray()
    {
        icon.uFlags = NIF_TIP | NIF_ICON;
        icon.hIcon = TrayIcon(tip.EndsWith("работает") ? "ok" : "bad");
        fixed (char* t = icon.szTip) SetFixed(t, 128, tip);
        string? b = balloon;
        balloon = null;
        if (b != null && b != lastShown)
        {
            icon.uFlags |= NIF_INFO;
            fixed (char* i = icon.szInfo) SetFixed(i, 256, b.Replace("F16 Guard — ", ""));
            fixed (char* it = icon.szInfoTitle) SetFixed(it, 64, "F16 Guard");
            icon.dwInfoFlags = b.EndsWith("работает") ? NIIF_INFO : NIIF_WARNING;
            lastShown = b.EndsWith("работает") ? null : b;
        }
        Shell_NotifyIconW(NIM_MODIFY, ref icon);
    }

    private const int CmdLogin = 4, CmdPlay = 5, CmdProfile = 6;

    /// <summary>Меню в трее — тёмное, как окно Guard: состояние, аккаунт, быстрые ссылки на сайт</summary>
    private static void ShowMenu()
    {
        DarkMenus();
        var menu = CreatePopupMenu();
        AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, $"{tip}   ·   {Site.Version}");
        var acc = Site.Account;
        AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, acc != null ? $"Аккаунт: {acc.nickname}" : "Не вошли в аккаунт — без этого в матч не пустит");
        AppendMenuW(menu, MF_SEPARATOR, 0, null);
        if (acc == null) AppendMenuW(menu, MF_STRING, CmdLogin, "Войти в аккаунт F16 Arena…");
        AppendMenuW(menu, MF_STRING, CmdOpen, "Открыть окно F16 Guard");
        AppendMenuW(menu, MF_SEPARATOR, 0, null);
        AppendMenuW(menu, MF_STRING, CmdPlay, "Найти игру");
        if (acc != null) AppendMenuW(menu, MF_STRING, CmdProfile, "Мой профиль");
        AppendMenuW(menu, MF_STRING, CmdSite, "Сайт F16 Arena");
        // главный пункт жирным: «Войти», пока не вошли, иначе — окно
        SetMenuDefaultItem(menu, acc == null ? CmdLogin : CmdOpen, 0);
        // выключить Guard игрок не может — только удалить через «Приложения»: античит работает всегда, пока стоит
        GetCursorPos(out var p);
        SetForegroundWindow(window);
        int cmd = TrackPopupMenu(menu, TPM_RIGHTBUTTON | TPM_RETURNCMD, p.x, p.y, 0, window, 0);
        DestroyMenu(menu);
        if (cmd == CmdOpen) Ui.Show();
        if (cmd == CmdLogin) { Login(); Ui.Show(); }
        if (cmd == CmdPlay) OpenUrl($"{Site.Home}/quick");
        if (cmd == CmdProfile && acc != null) OpenUrl($"{Site.Home}/players/{acc.steam}");
        if (cmd == CmdSite) OpenUrl(Site.Home);
        if (cmd == CmdQuit) { Log("выход из меню в трее"); PostMessageW(window, WM_DESTROY, 0, 0); }
    }

    private static bool darkTried;
    /// <summary>
    /// Тёмные меню, как у Проводника в тёмной теме: uxtheme SetPreferredAppMode(ForceDark) и FlushMenuThemes — функции
    /// без имени (номера 135 и 136), есть в Windows 10 1903+ и 11. Нет их — меню остаётся обычным
    /// </summary>
    private static void DarkMenus()
    {
        if (darkTried) return;
        darkTried = true;
        try
        {
            nint ux = LoadLibraryW("uxtheme.dll");
            if (ux == 0) return;
            nint setMode = GetProcAddress(ux, 135), flush = GetProcAddress(ux, 136);
            if (setMode != 0) ((delegate* unmanaged<int, int>)setMode)(2); // ForceDark
            if (flush != 0) ((delegate* unmanaged<void>)flush)();
        }
        catch { }
    }
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern nint LoadLibraryW(string name);
    [DllImport("kernel32.dll")] private static extern nint GetProcAddress(nint module, nint ordinal);
    [DllImport("user32.dll")] private static extern bool SetMenuDefaultItem(nint menu, int item, int byPos);

    /// <summary>Проводник перезапустился (в клубах оболочка так делает) — значок трея пропал, ставим заново</summary>
    private static readonly uint WM_TASKBARCREATED = RegisterWindowMessageW("TaskbarCreated");
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern uint RegisterWindowMessageW(string name);

    /// <summary>Только проверка на этом ПК: F16GUARD_TESTRELEASE=папка public/guard — сходится ли подпись выпуска</summary>
    private static string ReleaseCheck()
    {
        if (LabMode.Env("F16GUARD_TESTRELEASE") is not { Length: > 0 } dir) return "не проверялась";
        try
        {
            string v = File.ReadAllText(Path.Combine(dir, "version.txt")).Trim();
            string sha = Convert.ToHexString(System.Security.Cryptography.SHA256.HashData(File.ReadAllBytes(Path.Combine(dir, "F16Guard.exe")))).ToLowerInvariant();
            string sig = File.ReadAllText(Path.Combine(dir, "version.sig")).Trim();
            bool good = Site.ReleaseSigned(new Update(v, sha, "", sig));
            bool forged = Site.ReleaseSigned(new Update(v, new string('0', 64), "", sig));
            return $"{(good ? "сходится" : "НЕ сходится")}, подменённый файл {(forged ? "ПРИНЯТ" : "отклонён")}";
        }
        catch (Exception e) { return e.GetType().Name; }
    }

    /// <summary>Открыть адрес в браузере; в киоск-оболочке браузера по умолчанию может не быть — Guard не должен падать</summary>
    public static void OpenUrl(string url)
    {
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true })?.Dispose(); }
        catch (Exception e) { Log($"открыть {url}: {e.GetType().Name}"); }
    }

    // исключение в обработчике окна убило бы весь Guard (NativeAOT) — ловим всё
    [UnmanagedCallersOnly]
    private static nint WndProc(nint h, uint m, nint w, nint l)
    {
        try { return WndProcSafe(h, m, w, l); }
        catch (Exception e) { Log($"окно трея: {e.GetType().Name}"); return 0; }
    }

    private static nint WndProcSafe(nint h, uint m, nint w, nint l)
    {
        if (m == WM_TASKBARCREATED && m != 0)
        {
            Shell_NotifyIconW(NIM_ADD, ref icon);
            return 0;
        }
        switch (m)
        {
            case WM_APP_UPDATE:
                UpdateTray();
                return 0;
            case WM_APP_SHOW:
                if (!GuardWindow.Open(Ui.Url)) Ui.ShowEdge();
                return 0;
            case WM_APP_CLOSEWIN:
                GuardWindow.Close();
                Ui.CloseEdge();
                return 0;
            case WM_APP_TRAY:
                if ((int)l == WM_LBUTTONUP) Ui.Show();
                if ((int)l == WM_RBUTTONUP) ShowMenu();
                return 0;
            case WM_DESTROY:
                PostQuitMessage(0);
                return 0;
        }
        return DefWindowProcW(h, m, w, l);
    }
}
