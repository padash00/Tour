using System.Runtime.InteropServices;

namespace F16Guard;

/// <summary>Вызовы Windows: окно для значка в трее, значок, DPAPI, сообщения</summary>
internal static unsafe partial class Native
{
    public const int WM_DESTROY = 0x0002, WM_COMMAND = 0x0111, WM_USER = 0x0400, WM_APP_TRAY = WM_USER + 1;
    public const int WM_LBUTTONUP = 0x0202, WM_RBUTTONUP = 0x0205;
    public const uint NIM_ADD = 0, NIM_MODIFY = 1, NIM_DELETE = 2;
    public const uint NIF_MESSAGE = 1, NIF_ICON = 2, NIF_TIP = 4, NIF_INFO = 0x10;
    public const uint NIIF_INFO = 1, NIIF_WARNING = 2;
    public const uint MF_STRING = 0, MF_GRAYED = 1, MF_SEPARATOR = 0x800;
    public const uint TPM_RIGHTBUTTON = 2, TPM_RETURNCMD = 0x100;
    public const uint MB_OK = 0, MB_ICONINFORMATION = 0x40, MB_ICONWARNING = 0x30;
    public const int IDI_SHIELD = 32518;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct WNDCLASSEX
    {
        public uint cbSize, style;
        public delegate* unmanaged<nint, uint, nint, nint, nint> lpfnWndProc;
        public int cbClsExtra, cbWndExtra;
        public nint hInstance, hIcon, hCursor, hbrBackground;
        public char* lpszMenuName, lpszClassName;
        public nint hIconSm;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct NOTIFYICONDATA
    {
        public uint cbSize;
        public nint hWnd;
        public uint uID, uFlags, uCallbackMessage;
        public nint hIcon;
        public fixed char szTip[128];
        public uint dwState, dwStateMask;
        public fixed char szInfo[256];
        public uint uVersion;
        public fixed char szInfoTitle[64];
        public uint dwInfoFlags;
        public Guid guidItem;
        public nint hBalloonIcon;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MSG { public nint hwnd; public uint message; public nint wParam, lParam; public uint time; public int x, y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int x, y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct DATA_BLOB { public int cbData; public nint pbData; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern ushort RegisterClassExW(ref WNDCLASSEX c);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern nint CreateWindowExW(uint exStyle, string cls, string name, uint style, int x, int y, int w, int h, nint parent, nint menu, nint inst, nint param);
    [DllImport("user32.dll")] public static extern nint DefWindowProcW(nint h, uint m, nint w, nint l);
    [DllImport("user32.dll")] public static extern int GetMessageW(out MSG m, nint h, uint min, uint max);
    [DllImport("user32.dll")] public static extern bool TranslateMessage(ref MSG m);
    [DllImport("user32.dll")] public static extern nint DispatchMessageW(ref MSG m);
    [DllImport("user32.dll")] public static extern void PostQuitMessage(int code);
    [DllImport("user32.dll")] public static extern bool PostMessageW(nint h, uint m, nint w, nint l);
    [DllImport("user32.dll")] public static extern nint LoadIconW(nint inst, nint name);
    [DllImport("user32.dll")] public static extern nint CreatePopupMenu();
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool AppendMenuW(nint menu, uint flags, nint id, string? text);
    [DllImport("user32.dll")] public static extern int TrackPopupMenu(nint menu, uint flags, int x, int y, int r, nint h, nint rect);
    [DllImport("user32.dll")] public static extern bool DestroyMenu(nint menu);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(nint h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int MessageBoxW(nint h, string text, string caption, uint type);
    [DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern bool Shell_NotifyIconW(uint msg, ref NOTIFYICONDATA d);
    [DllImport("kernel32.dll")] public static extern nint GetModuleHandleW(nint name);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern nint LoadImageW(nint inst, string name, uint type, int cx, int cy, uint load);
    [DllImport("user32.dll")] public static extern int GetSystemMetrics(int index);

    [DllImport("crypt32.dll", SetLastError = true)] public static extern bool CryptProtectData(ref DATA_BLOB input, nint desc, nint entropy, nint reserved, nint prompt, int flags, out DATA_BLOB output);
    [DllImport("crypt32.dll", SetLastError = true)] public static extern bool CryptUnprotectData(ref DATA_BLOB input, nint desc, nint entropy, nint reserved, nint prompt, int flags, out DATA_BLOB output);
    [DllImport("kernel32.dll")] public static extern nint LocalFree(nint mem);

    /// <summary>DPAPI: зашифровать или расшифровать для текущего пользователя Windows</summary>
    /// <summary>Фоновый режим Windows для текущего потока: низкий приоритет процессора, диска и памяти</summary>
    public static void BackgroundThread(bool on) => SetThreadPriority(GetCurrentThread(), on ? 0x00010000 : 0x00020000);
    [DllImport("kernel32.dll")] private static extern bool SetThreadPriority(nint thread, int priority);
    [DllImport("kernel32.dll")] private static extern nint GetCurrentThread();

    public static byte[] Dpapi(byte[] data, bool protect)
    {
        fixed (byte* p = data)
        {
            var input = new DATA_BLOB { cbData = data.Length, pbData = (nint)p };
            bool ok = protect ? CryptProtectData(ref input, 0, 0, 0, 0, 1, out var output) : CryptUnprotectData(ref input, 0, 0, 0, 0, 1, out output);
            if (!ok) throw new InvalidOperationException("DPAPI");
            try
            {
                var result = new byte[output.cbData];
                Marshal.Copy(output.pbData, result, 0, output.cbData);
                return result;
            }
            finally { LocalFree(output.pbData); }
        }
    }

    public static void SetFixed(char* dst, int size, string s)
    {
        int n = Math.Min(s.Length, size - 1);
        for (int i = 0; i < n; i++) dst[i] = s[i];
        dst[n] = '\0';
    }
}
