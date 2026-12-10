using System.Runtime.InteropServices;

namespace F16Guard;

/// <summary>
/// Мышь против прицела. Пока запущена CS2, Guard считает движение мыши (Raw Input, без драйвера и прав администратора):
///  • от настоящих устройств — сколько «точек» мышь прошла за отметку;
///  • вставленное программой (SendInput/mouse_event — у такого ввода нет устройства) — так двигают мышь аимботы «с человеческим» вводом.
/// Сайт сравнивает это с поворотами прицела игрока на сервере (2D-поток матча): поворот без движения мыши — аимбот,
/// который пишет углы прямо в игру. Свой поток с окном только для ввода — окно Guard и трей не задерживает.
/// </summary>
internal static unsafe class Input
{
    private static long real, injected, events;
    private static nint window;
    private static bool registered;

    /// <summary>Сколько намерили с прошлого раза — и обнулить (для подписанной отметки)</summary>
    public static (long real, long injected) Take() => (Interlocked.Exchange(ref real, 0), Interlocked.Exchange(ref injected, 0));
    public static long Events => Interlocked.Read(ref events);
    public static bool Listening => registered;

    public static void Start() => new Thread(Run) { IsBackground = true, Name = "input" }.Start();

    private static void Run()
    {
        var hinst = Native.GetModuleHandleW(0);
        fixed (char* cls = "F16GuardInput")
        {
            var wc = new Native.WNDCLASSEX { cbSize = (uint)sizeof(Native.WNDCLASSEX), lpfnWndProc = &Proc, hInstance = hinst, lpszClassName = cls };
            Native.RegisterClassExW(ref wc);
        }
        // HWND_MESSAGE (-3): невидимое окно только для сообщений
        window = Native.CreateWindowExW(0, "F16GuardInput", "F16GuardInput", 0, 0, 0, 0, 0, -3, 0, hinst, 0);
        SetTimer(window, 1, 2000, 0);
        Sync();
        while (Native.GetMessageW(out var msg, 0, 0, 0) > 0) Native.DispatchMessageW(ref msg);
    }

    /// <summary>Слушаем мышь только пока идёт игра: в остальное время Guard о движениях мыши не знает вовсе</summary>
    private static void Sync()
    {
        bool want = Checks.GamePid() != null || Environment.GetEnvironmentVariable("F16GUARD_TESTINPUT") == "1";
        if (want == registered) return;
        var dev = new RAWINPUTDEVICE { usUsagePage = 1, usUsage = 2, dwFlags = want ? RIDEV_INPUTSINK : RIDEV_REMOVE, hwndTarget = want ? window : 0 };
        if (RegisterRawInputDevices(&dev, 1, (uint)sizeof(RAWINPUTDEVICE))) registered = want;
        if (!want) Take();
    }

    [UnmanagedCallersOnly]
    private static nint Proc(nint h, uint m, nint w, nint l)
    {
        try { return ProcSafe(h, m, w, l); }
        catch { return 0; }
    }

    private static nint ProcSafe(nint h, uint m, nint w, nint l)
    {
        if (m == WM_INPUT)
        {
            byte* buf = stackalloc byte[64];
            uint size = 64;
            if (GetRawInputData(l, RID_INPUT, buf, &size, 24) != unchecked((uint)-1) && *(uint*)buf == RIM_TYPEMOUSE)
            {
                nint device = *(nint*)(buf + 8);
                ushort flags = *(ushort*)(buf + 24);
                if ((flags & MOUSE_MOVE_ABSOLUTE) == 0)
                {
                    long d = Math.Abs(*(int*)(buf + 36)) + Math.Abs(*(int*)(buf + 40));
                    if (d > 0)
                    {
                        if (device == 0) Interlocked.Add(ref injected, d);
                        else Interlocked.Add(ref real, d);
                        Interlocked.Increment(ref events);
                    }
                }
            }
            return Native.DefWindowProcW(h, m, w, l);
        }
        if (m == WM_TIMER)
        {
            Sync();
            return 0;
        }
        return Native.DefWindowProcW(h, m, w, l);
    }

    private const uint WM_INPUT = 0x00FF, WM_TIMER = 0x0113, RID_INPUT = 0x10000003, RIM_TYPEMOUSE = 0, RIDEV_INPUTSINK = 0x100, RIDEV_REMOVE = 0x1;
    private const ushort MOUSE_MOVE_ABSOLUTE = 1;

    [StructLayout(LayoutKind.Sequential)]
    private struct RAWINPUTDEVICE { public ushort usUsagePage, usUsage; public uint dwFlags; public nint hwndTarget; }

    [DllImport("user32.dll")] private static extern bool RegisterRawInputDevices(RAWINPUTDEVICE* devices, uint count, uint size);
    [DllImport("user32.dll")] private static extern uint GetRawInputData(nint raw, uint command, void* data, uint* size, uint header);
    [DllImport("user32.dll")] private static extern nuint SetTimer(nint h, nuint id, uint ms, nint proc);
}
