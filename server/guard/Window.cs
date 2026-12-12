using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using static F16Guard.Native;

namespace F16Guard;

/// <summary>
/// Своё окно Guard: заголовок Windows только с «свернуть» и «закрыть», размер задаёт Guard (рамки растягивания и
/// кнопки «развернуть» нет вовсе), внутри — WebView2 (движок Edge, который есть в Windows 10/11) со страницей окна.
/// Загрузчик WebView2 слинкован статически. Нет WebView2 в системе — Ui откроет окно в Edge, как раньше.
/// Всё здесь вызывается только из потока значка в трее (у него цикл сообщений, его требует WebView2).
/// </summary>
internal static unsafe class GuardWindow
{
    public const int Width = 470, HeightLoggedOut = 470, HeightLoggedIn = 290; // клиентская область, логические пиксели
    private const uint Style = 0x00C00000 | 0x00080000 | 0x00020000; // WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX
    private const uint WM_SIZE = 0x0005, WM_CLOSE = 0x0010, WM_DESTROY_ = 0x0002, WM_TIMER = 0x0113, WM_DPICHANGED = 0x02E0;

    public static nint Hwnd;
    private static bool registered;
    private static nint controller, webview;
    private static string url = "";
    private static int lastHeight;
    /// <summary>высота, которую попросила страница окна под своё содержимое; 0 — ещё не сообщила</summary>
    public static volatile int WantHeight;

    /// <summary>Открыть окно (или вывести вперёд). false — WebView2 недоступен, пусть открывает Edge</summary>
    public static bool Open(string pageUrl)
    {
        if (Hwnd != 0)
        {
            ShowWindow(Hwnd, 9); // SW_RESTORE
            Raise(Hwnd);
            return true;
        }
        url = pageUrl;
        var inst = GetModuleHandleW(0);
        if (!registered)
        {
            fixed (char* cls = "F16GuardWindow")
            {
                var wc = new WNDCLASSEX { cbSize = (uint)sizeof(WNDCLASSEX), lpfnWndProc = &Proc, hInstance = inst, lpszClassName = cls, hIcon = Program.TrayIconLarge(), hIconSm = Program.TrayIconSmall(), hbrBackground = CreateSolidBrush(0x00121010) };
                RegisterClassExW(ref wc);
            }
            registered = true;
        }
        lastHeight = TargetHeight();
        var (w, h) = Outer(Width, lastHeight);
        int x = (GetSystemMetrics(0) - w) / 2, y = (GetSystemMetrics(1) - h) / 2;
        Hwnd = CreateWindowExW(0, "F16GuardWindow", "F16 Guard", Style, x, y, w, h, 0, 0, inst, 0);
        if (Hwnd == 0) return false;
        int dark = 1;
        DwmSetWindowAttribute(Hwnd, 20, &dark, 4); // тёмный заголовок — в цвет шапки окна
        string data = Path.Combine(Program.Home, "webview");
        int hr = CreateCoreWebView2EnvironmentWithOptions(null, data, 0, Handler.New(Handler.Env));
        if (hr < 0)
        {
            Program.Log($"окно: WebView2 недоступен ({hr:X8}) — открываю в Edge");
            DestroyWindow(Hwnd);
            Hwnd = 0;
            return false;
        }
        ShowWindow(Hwnd, 5); // SW_SHOW
        Raise(Hwnd);
        SetTimer(Hwnd, 1, 200, 0);
        return true;
    }

    /// <summary>
    /// Поверх всех окон. Windows не даёт фоновой программе забрать фокус (окно только мигнёт на панели задач) —
    /// на миг делаем окно «поверх всех» и снимаем это: оно встаёт над браузером и без фокуса
    /// </summary>
    private static void Raise(nint h)
    {
        SetWindowPos(h, -1, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040); // HWND_TOPMOST, SWP_NOSIZE | SWP_NOMOVE | SWP_SHOWWINDOW
        SetWindowPos(h, -2, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040); // HWND_NOTOPMOST
        SetForegroundWindow(h);
    }

    public static void Close()
    {
        if (Hwnd != 0) DestroyWindow(Hwnd);
    }

    private static int TargetHeight() => WantHeight > 0 ? WantHeight : Program.Site.Account != null ? HeightLoggedIn : HeightLoggedOut;

    private static (int w, int h) Outer(int cw, int ch)
    {
        uint dpi = Hwnd != 0 ? GetDpiForWindow(Hwnd) : GetDpiForSystem();
        var r = new RECT { Right = cw * (int)dpi / 96, Bottom = ch * (int)dpi / 96 };
        AdjustWindowRectExForDpi(ref r, Style, false, 0, dpi);
        return (r.Right - r.Left, r.Bottom - r.Top);
    }

    private static void FitWebView()
    {
        if (controller == 0 || Hwnd == 0) return;
        GetClientRect(Hwnd, out var rc);
        ((delegate* unmanaged[Stdcall]<nint, RECT, int>)Vt(controller, 6))(controller, rc); // put_Bounds
    }

    [UnmanagedCallersOnly]
    private static nint Proc(nint h, uint m, nint w, nint l)
    {
        try { return ProcSafe(h, m, w, l); }
        catch (Exception e) { Program.Log($"окно: {e.GetType().Name}"); return 0; }
    }

    private static nint ProcSafe(nint h, uint m, nint w, nint l)
    {
        switch (m)
        {
            case WM_SIZE:
                FitWebView();
                return 0;
            case WM_TIMER:
                // вошёл или вышел из аккаунта — окно меняет высоту само
                int want = TargetHeight();
                if (want != lastHeight)
                {
                    lastHeight = want;
                    var (ow, oh) = Outer(Width, want);
                    SetWindowPos(h, 0, 0, 0, ow, oh, 0x0002 | 0x0004); // SWP_NOMOVE | SWP_NOZORDER
                }
                return 0;
            case WM_DPICHANGED:
                lastHeight = 0; // пересчитать размер на следующем тике
                return 0;
            case WM_CLOSE:
                DestroyWindow(h);
                return 0;
            case WM_DESTROY_:
                KillTimer(h, 1);
                if (controller != 0)
                {
                    ((delegate* unmanaged[Stdcall]<nint, int>)Vt(controller, 24))(controller); // Close
                    Release(controller);
                    controller = 0;
                }
                if (webview != 0) { Release(webview); webview = 0; }
                Hwnd = 0;
                GC.Collect(2, GCCollectionMode.Aggressive, true, true); // окно закрыли — отдаём память
                return 0;
        }
        return DefWindowProcW(h, m, w, l);
    }

    // ── COM: вызов по таблице методов и обработчики завершения ──
    private static nint Vt(nint obj, int index) => (*(nint**)obj)[index];
    private static void Release(nint obj) => ((delegate* unmanaged[Stdcall]<nint, uint>)Vt(obj, 2))(obj);
    private static void AddRef(nint obj) => ((delegate* unmanaged[Stdcall]<nint, uint>)Vt(obj, 1))(obj);

    /// <summary>Обработчик завершения WebView2 (окружение или контроллер готовы): IUnknown + Invoke(HRESULT, результат)</summary>
    private struct Handler
    {
        public const int Env = 1, Ctrl = 2;
        public nint vtbl;
        public int refs, kind;
        private static nint table;

        public static nint New(int kind)
        {
            if (table == 0)
            {
                var t = (nint*)NativeMemory.Alloc((nuint)(4 * sizeof(nint)));
                t[0] = (nint)(delegate* unmanaged[Stdcall]<Handler*, Guid*, nint*, int>)&QueryInterface;
                t[1] = (nint)(delegate* unmanaged[Stdcall]<Handler*, uint>)&AddRefH;
                t[2] = (nint)(delegate* unmanaged[Stdcall]<Handler*, uint>)&ReleaseH;
                t[3] = (nint)(delegate* unmanaged[Stdcall]<Handler*, int, nint, int>)&Invoke;
                table = (nint)t;
            }
            var h = (Handler*)NativeMemory.Alloc((nuint)sizeof(Handler));
            h->vtbl = table;
            h->refs = 1;
            h->kind = kind;
            return (nint)h;
        }

        [UnmanagedCallersOnly(CallConvs = [typeof(CallConvStdcall)])]
        private static int QueryInterface(Handler* self, Guid* iid, nint* obj)
        {
            *obj = (nint)self;
            self->refs++;
            return 0;
        }

        [UnmanagedCallersOnly(CallConvs = [typeof(CallConvStdcall)])]
        private static uint AddRefH(Handler* self) => (uint)++self->refs;

        [UnmanagedCallersOnly(CallConvs = [typeof(CallConvStdcall)])]
        private static uint ReleaseH(Handler* self)
        {
            int n = --self->refs;
            if (n == 0) NativeMemory.Free(self);
            return (uint)n;
        }

        [UnmanagedCallersOnly(CallConvs = [typeof(CallConvStdcall)])]
        private static int Invoke(Handler* self, int hr, nint result)
        {
            try
            {
                if (hr < 0 || result == 0 || Hwnd == 0)
                {
                    Program.Log($"окно: WebView2 ошибка {hr:X8}");
                    return 0;
                }
                if (self->kind == Env)
                {
                    // окружение готово — создаём контроллер в нашем окне
                    ((delegate* unmanaged[Stdcall]<nint, nint, nint, int>)Vt(result, 3))(result, Hwnd, New(Ctrl));
                    return 0;
                }
                AddRef(result);
                controller = result;
                nint wv;
                ((delegate* unmanaged[Stdcall]<nint, nint*, int>)Vt(controller, 25))(controller, &wv); // get_CoreWebView2
                webview = wv;
                nint settings;
                if (((delegate* unmanaged[Stdcall]<nint, nint*, int>)Vt(webview, 3))(webview, &settings) >= 0) // get_Settings
                {
                    // окно — не браузер: без меню по правой кнопке, инструментов разработчика, строки состояния и масштаба
                    ((delegate* unmanaged[Stdcall]<nint, int, int>)Vt(settings, 10))(settings, 0); // put_IsStatusBarEnabled
                    ((delegate* unmanaged[Stdcall]<nint, int, int>)Vt(settings, 12))(settings, 0); // put_AreDevToolsEnabled
                    ((delegate* unmanaged[Stdcall]<nint, int, int>)Vt(settings, 14))(settings, 0); // put_AreDefaultContextMenusEnabled
                    ((delegate* unmanaged[Stdcall]<nint, int, int>)Vt(settings, 18))(settings, 0); // put_IsZoomControlEnabled
                    Release(settings);
                }
                FitWebView();
                fixed (char* u = url) ((delegate* unmanaged[Stdcall]<nint, char*, int>)Vt(webview, 5))(webview, u); // Navigate
            }
            catch (Exception e) { Program.Log($"окно: {e.Message}"); }
            return 0;
        }
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("WebView2Loader", CharSet = CharSet.Unicode)] private static extern int CreateCoreWebView2EnvironmentWithOptions(string? browserFolder, string userDataFolder, nint options, nint handler);
    [DllImport("user32.dll")] private static extern bool DestroyWindow(nint h);
    [DllImport("user32.dll")] private static extern bool ShowWindow(nint h, int cmd);
    [DllImport("user32.dll")] private static extern bool GetClientRect(nint h, out RECT r);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(nint h, nint after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] private static extern nint SetTimer(nint h, nint id, uint ms, nint proc);
    [DllImport("user32.dll")] private static extern bool KillTimer(nint h, nint id);
    [DllImport("user32.dll")] private static extern uint GetDpiForWindow(nint h);
    [DllImport("user32.dll")] private static extern uint GetDpiForSystem();
    [DllImport("user32.dll")] private static extern bool AdjustWindowRectExForDpi(ref RECT r, uint style, bool menu, uint exStyle, uint dpi);
    [DllImport("gdi32.dll")] private static extern nint CreateSolidBrush(uint color);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(nint h, int attr, void* value, int size);
}
