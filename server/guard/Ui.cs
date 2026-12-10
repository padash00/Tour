using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Win32;

namespace F16Guard;

internal sealed record UiSteam(string id, string? name, bool avatar);
internal sealed record UiState(string status, string? ban, UiSteam? steam, bool cs2, bool online, int? lastBeat, int beats, bool registered, double? cpu, double mem, string version, Account? account, bool waitingLogin, List<Probe.Feature> security);

[JsonSerializable(typeof(UiState))]
[JsonSerializable(typeof(Account))]
[JsonSerializable(typeof(List<Probe.Feature>))]
internal partial class UiJson : JsonSerializerContext;

/// <summary>
/// Окно Guard. Страница в стиле сайта лежит внутри exe; Guard отдаёт её с 127.0.0.1 на случайном порту по случайному
/// пути, окно рисует Edge, который есть в каждой Windows 10/11 (режим приложения — без адресной строки, свой профиль).
/// Пока окно закрыто, ничего из этого не работает: сервер окна только ждёт подключения.
/// </summary>
internal static class Ui
{
    private static readonly string Token = Convert.ToHexString(RandomNumberGenerator.GetBytes(12)).ToLowerInvariant();
    private static readonly Dictionary<string, string> Files = Assembly.GetExecutingAssembly().GetManifestResourceNames()
        .ToDictionary(n => n.Replace('\\', '/').Substring("ui/".Length), n => n, StringComparer.OrdinalIgnoreCase);
    private static int port;
    private static Process? window;
    private static long lastLaunch = -10000;

    // состояние для окна — пишет цикл отметок
    public static volatile string Status = "connecting";
    public static volatile string? Ban;
    public static volatile bool Online, Registered;
    public static DateTime? LastBeat;
    public static int Beats;

    private static double lastCpuMs, lastCpuAt;
    private static double? cpu;

    public static void Start()
    {
        var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        port = ((IPEndPoint)listener.LocalEndpoint).Port;
        Program.Log($"запуск {Site.Version}, окно на порту {port}");
        new Thread(HoldSize) { IsBackground = true }.Start();
        // только для проверки на стенде: адрес окна в журнал, чтобы проверка могла нажимать кнопки окна
        if (Environment.GetEnvironmentVariable("F16GUARD_DEBUG") == "1") Program.Log($"окно (отладка): {Url}");
        new Thread(() =>
        {
            while (true)
            {
                try
                {
                    var client = listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(_ => Serve(client));
                }
                catch { Thread.Sleep(200); }
            }
        }) { IsBackground = true }.Start();
    }

    // размер окна задаёт Guard, а не игрок: до входа — побольше (кнопка входа), после — компактное
    private const int Width = 470, HeightLoggedOut = 512, HeightLoggedIn = 332;

    /// <summary>
    /// Держит окно своего размера: убирает рамку растягивания и кнопку «развернуть», и если размер всё же поменяли
    /// (двойной щелчок по заголовку, край окна) — возвращает. Работает, только пока окно открыто.
    /// </summary>
    private static void HoldSize()
    {
        while (true)
        {
            Thread.Sleep(250);
            nint h = FindWindowW("Chrome_WidgetWin_1", "F16 Guard");
            if (h == 0) { Thread.Sleep(1750); continue; } // окна нет — проверяем реже
            const int GWL_STYLE = -16;
            const long WS_THICKFRAME = 0x00040000, WS_MAXIMIZEBOX = 0x00010000;
            long style = GetWindowLongPtrW(h, GWL_STYLE);
            if ((style & (WS_THICKFRAME | WS_MAXIMIZEBOX)) != 0) SetWindowLongPtrW(h, GWL_STYLE, (nint)(style & ~(WS_THICKFRAME | WS_MAXIMIZEBOX)));
            if (IsZoomed(h)) ShowWindow(h, 9); // SW_RESTORE
            double scale = GetDpiForWindow(h) / 96.0;
            int w = (int)Math.Round(Width * scale), hh = (int)Math.Round((Program.Site.Account != null ? HeightLoggedIn : HeightLoggedOut) * scale);
            if (GetWindowRect(h, out var r) && (r.Right - r.Left != w || r.Bottom - r.Top != hh))
                SetWindowPos(h, 0, 0, 0, w, hh, 0x0002 | 0x0004 | 0x0020); // SWP_NOMOVE | SWP_NOZORDER | SWP_FRAMECHANGED
        }
    }

    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }
    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern long GetWindowLongPtrW(nint h, int i);
    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern nint SetWindowLongPtrW(nint h, int i, nint v);
    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool IsZoomed(nint h);
    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern uint GetDpiForWindow(nint h);
    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool GetWindowRect(nint h, out RECT r);
    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool SetWindowPos(nint h, nint after, int x, int y, int cx, int cy, uint flags);

    public static string Url => $"http://127.0.0.1:{port}/{Token}/";

    /// <summary>Открыть окно Guard: своё окно с WebView2 (из потока значка), без WebView2 — в Edge</summary>
    public static void Show() => Program.PostShow();

    /// <summary>Закрыть окно Guard (Guard остаётся в трее)</summary>
    public static void Close() => Program.PostCloseWindow();

    /// <summary>Запасной путь без WebView2: окно Edge в режиме приложения; уже открыто — выводим вперёд</summary>
    public static void ShowEdge()
    {
        try
        {
            // окно уже открыто (даже если Edge передал его другому своему процессу) — вывести вперёд
            nint open = FindWindowW("Chrome_WidgetWin_1", "F16 Guard");
            if (open != 0)
            {
                ShowWindow(open, 9); // SW_RESTORE
                SetForegroundWindow(open);
                return;
            }
            // окно только что запускали, Edge ещё не успел его показать — второе не открываем
            if (Environment.TickCount64 - lastLaunch < 5000) return;
            lastLaunch = Environment.TickCount64;
            string url = $"http://127.0.0.1:{port}/{Token}/";
            // Edge восстанавливает прошлый сеанс профиля (после сбоя или принудительного закрытия) — тогда открылось бы
            // два окна: удаляем сохранённый сеанс, окна открывает только Guard
            string profile = Path.Combine(Program.Home, "ui");
            foreach (var dir in new[] { Path.Combine(profile, "Default", "Sessions"), Path.Combine(profile, "Default", "Session Storage") })
                try { if (Directory.Exists(dir)) Directory.Delete(dir, true); } catch { }
            string? edge = EdgePath();
            if (edge == null)
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true })?.Dispose();
                return;
            }
            var psi = new ProcessStartInfo(edge) { UseShellExecute = false };
            foreach (var a in new[] { $"--app={url}", "--window-size=470,512", $"--user-data-dir={Path.Combine(Program.Home, "ui")}", "--no-first-run", "--no-default-browser-check", "--disable-session-crashed-bubble", "--hide-crash-restore-bubble", "--disable-extensions", "--disable-features=Translate,msEdgeSidebarV2" })
                psi.ArgumentList.Add(a);
            window = Process.Start(psi);
        }
        catch { }
    }

    /// <summary>Закрыть окно Edge: ищем его по заголовку — процесс, который мы запускали, мог уже передать окно другому процессу Edge</summary>
    public static void CloseEdge()
    {
        Program.Log($"окно: закрыть, найдено {FindWindowW("Chrome_WidgetWin_1", "F16 Guard") != 0}");
        for (int i = 0; i < 5; i++)
        {
            nint h = FindWindowW("Chrome_WidgetWin_1", "F16 Guard");
            if (h == 0) break;
            PostMessageW(h, 0x0010, 0, 0); // WM_CLOSE
            Thread.Sleep(100);
        }
        window = null;
    }

    [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)] private static extern nint FindWindowW(string? cls, string? title);
    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool ShowWindow(nint h, int cmd);
    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool SetForegroundWindow(nint h);
    [System.Runtime.InteropServices.DllImport("user32.dll")] private static extern bool PostMessageW(nint h, uint m, nint w, nint l);

    private static string? EdgePath()
    {
        try
        {
            using var k = Registry.LocalMachine.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe");
            if (k?.GetValue(null) is string p && File.Exists(p)) return p;
        }
        catch { }
        foreach (var root in new[] { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles) })
        {
            string p = Path.Combine(root, @"Microsoft\Edge\Application\msedge.exe");
            if (File.Exists(p)) return p;
        }
        return null;
    }

    private static void Serve(TcpClient client)
    {
        using (client)
        {
            try
            {
                client.ReceiveTimeout = 3000;
                var stream = client.GetStream();
                var buf = new byte[4096];
                int n = stream.Read(buf, 0, buf.Length);
                if (n <= 0) return;
                string head = Encoding.ASCII.GetString(buf, 0, n);
                string[] first = head.Split("\r\n")[0].Split(' ');
                if (first.Length < 2) return;
                string method = first[0], path = first[1].Split('?')[0];
                if (method == "POST") Program.Log($"окно: {path[(path.LastIndexOf('/') + 1)..]}");
                string prefix = $"/{Token}/";
                if (!path.StartsWith(prefix)) { Send(stream, 404, "text/plain", "nf"u8.ToArray()); return; }
                string rel = Uri.UnescapeDataString(path[prefix.Length..]);
                if (rel == "") rel = "index.html";
                if (rel == "state") { Send(stream, 200, "application/json", JsonSerializer.SerializeToUtf8Bytes(State(), UiJson.Default.UiState)); return; }
                if (rel == "avatar") { var a = AvatarFile(); Send(stream, a != null ? 200 : 404, "image/png", a != null ? File.ReadAllBytes(a) : []); return; }
                if (rel == "open-help" && method == "POST") { Process.Start(new ProcessStartInfo(Site.Home + "/guard#security") { UseShellExecute = true })?.Dispose(); Send(stream, 200, "text/plain", []); return; }
                if (rel == "open-site" && method == "POST") { Process.Start(new ProcessStartInfo(Site.Home) { UseShellExecute = true })?.Dispose(); Send(stream, 200, "text/plain", []); return; }
                if (rel == "close" && method == "POST") { Send(stream, 200, "text/plain", []); Close(); return; }
                if (rel == "size" && method == "POST")
                {
                    // страница окна сообщает нужную высоту — окно подстраивается (в разумных пределах)
                    var q = first[1].Split('?').ElementAtOrDefault(1) ?? "";
                    if (q.StartsWith("h=") && int.TryParse(q[2..], out int ch)) GuardWindow.WantHeight = Math.Clamp(ch, 200, 640);
                    Send(stream, 200, "text/plain", []);
                    return;
                }
                if (rel == "login" && method == "POST") { Send(stream, 200, "text/plain", []); Program.Login(); return; }
                if (rel == "logout" && method == "POST") { Send(stream, 200, "text/plain", []); Program.Logout(); return; }
                if (rel == "quit" && method == "POST") { Send(stream, 200, "text/plain", []); Program.Quit(); return; }
                if (Files.TryGetValue(rel, out var res))
                {
                    using var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(res)!;
                    using var ms = new MemoryStream();
                    s.CopyTo(ms);
                    Send(stream, 200, Mime(rel), ms.ToArray());
                    return;
                }
                Send(stream, 404, "text/plain", "nf"u8.ToArray());
            }
            catch { }
        }
    }

    private static string Mime(string f) => Path.GetExtension(f).ToLowerInvariant() switch
    {
        ".html" => "text/html; charset=utf-8",
        ".svg" => "image/svg+xml",
        ".woff2" => "font/woff2",
        _ => "application/octet-stream",
    };

    private static void Send(NetworkStream s, int code, string type, byte[] body)
    {
        string head = $"HTTP/1.1 {code} OK\r\nContent-Type: {type}\r\nContent-Length: {body.Length}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n";
        s.Write(Encoding.ASCII.GetBytes(head));
        s.Write(body);
    }

    private static (long at, UiState? s) stateCache;

    /// <summary>Состояние для окна — не чаще раза в секунду, даже если страница спрашивает чаще</summary>
    private static UiState State()
    {
        if (stateCache.s != null && Environment.TickCount64 - stateCache.at < 900) return stateCache.s;
        var s = StateNow();
        stateCache = (Environment.TickCount64, s);
        return s;
    }

    private static UiState StateNow()
    {
        using var me = Process.GetCurrentProcess();
        double now = Environment.TickCount64, used = me.TotalProcessorTime.TotalMilliseconds;
        if (lastCpuAt > 0 && now - lastCpuAt >= 4000)
        {
            cpu = (used - lastCpuMs) / ((now - lastCpuAt) * Environment.ProcessorCount) * 100;
            lastCpuMs = used; lastCpuAt = now;
        }
        else if (lastCpuAt == 0) { lastCpuMs = used; lastCpuAt = now; }
        string? id = Probe.SteamId();
        var steam = id == null ? null : new UiSteam(id, Probe.SteamName(id), AvatarFile() != null);
        int? ago = LastBeat is { } t ? (int)(DateTime.UtcNow - t).TotalSeconds : null;
        return new UiState(Online || Status != "connecting" ? Status : "connecting", Ban, steam, Probe.Cs2Running(), Online, ago, Beats, Registered, cpu, me.WorkingSet64 / 1048576.0, Site.Version,
            Program.Site.Account, Program.WaitingLogin, Probe.Security());
    }

    private static string? AvatarFile()
    {
        string? id = Probe.SteamId();
        string? dir = Probe.SteamDir();
        if (id == null || dir == null) return null;
        string f = Path.Combine(dir, "config", "avatarcache", $"{id}.png");
        return File.Exists(f) ? f : null;
    }
}

