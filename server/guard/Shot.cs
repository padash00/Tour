using System.IO.Compression;
using System.Runtime.InteropServices;

namespace F16Guard;

/// <summary>
/// Снимок окна игры — только когда об этом попросил сайт (администратор в пульте или случайная проверка во время матча,
/// если её включили в настройках античита). Снимается только прямоугольник окна CS2 и только когда игра на переднем плане —
/// иначе на снимок попало бы чужое окно. Уменьшается до 1280 точек по ширине, PNG.
/// </summary>
internal static unsafe class Shot
{
    private const int MaxWidth = 1280;
    /// <summary>почему не снялось — для самопроверки</summary>
    public static string LastReason { get; private set; } = "";

    /// <summary>PNG окна игры; null — игра не запущена или не на переднем плане</summary>
    public static byte[]? Capture()
    {
        // координаты окна в настоящих пикселях монитора (второй монитор с другим масштабом — иначе снимок сдвинут)
        try { SetThreadDpiAwarenessContext(-4); } catch { } // PER_MONITOR_AWARE_V2
        // только проверка на этом ПК: окно тестовой «игры» рисуется само в картинку, экран не трогаем
        if (Environment.GetEnvironmentVariable("F16GUARD_TESTSHOT") is { Length: > 0 } t && nint.TryParse(t, out var hw)) return Window(hw);
        int? pid = Checks.GamePid();
        if (pid == null) return null;
        nint fg = GetForegroundWindow();
        GetWindowThreadProcessId(fg, out uint owner);
        if (fg == 0 || owner != (uint)pid.Value || !GetClientRect(fg, out RECT rc)) { LastReason = $"на переднем плане процесс {owner}, игра {pid}"; return null; }
        var tl = new POINT { X = 0, Y = 0 };
        ClientToScreen(fg, ref tl);
        int w = rc.Right - rc.Left, h = rc.Bottom - rc.Top;
        if (w < 64 || h < 64) { LastReason = $"окно {w}×{h}"; return null; }
        var px = Grab(tl.X, tl.Y, w, h, out int ow, out int oh);
        if (px == null) { LastReason = "StretchBlt"; return null; }
        // полноэкранный режим без DWM отдаёт чёрный кадр — это «не снялось», а не снимок
        long sum = 0;
        for (int i = 0; i < px.Length; i += 4 * 97) sum += px[i] + px[i + 1] + px[i + 2];
        if (sum < px.Length / (4 * 97) * 3 * 4) { LastReason = "чёрный кадр (полноэкранный режим)"; return null; }
        return Jpeg.Encode(px, ow, oh, 70);
    }

    /// <summary>
    /// Кадр экрана в прямоугольнике, уменьшенный до MaxWidth: одно копирование видеокарта → память (десятки мс, игру
    /// не останавливает — копирует Windows из уже собранного кадра). Пиксели BGRA, строки сверху вниз.
    /// </summary>
    private static byte[]? Grab(int x, int y, int w, int h, out int ow, out int oh)
    {
        ow = Math.Min(MaxWidth, w);
        oh = (int)((long)h * ow / w);
        nint screen = GetDC(0), mem = CreateCompatibleDC(screen);
        var bi = new BITMAPINFOHEADER { biSize = (uint)sizeof(BITMAPINFOHEADER), biWidth = ow, biHeight = -oh, biPlanes = 1, biBitCount = 32 };
        nint bmp = CreateDIBSection(mem, ref bi, 0, out nint bits, 0, 0);
        nint old = SelectObject(mem, bmp);
        try
        {
            SetStretchBltMode(mem, 4); // HALFTONE
            if (!StretchBlt(mem, 0, 0, ow, oh, screen, x, y, w, h, 0x00CC0020)) return null; // SRCCOPY
            var px = new byte[ow * oh * 4];
            Marshal.Copy(bits, px, 0, px.Length);
            return px;
        }
        finally
        {
            SelectObject(mem, old);
            DeleteObject(bmp);
            DeleteDC(mem);
            ReleaseDC(0, screen);
        }
    }

    /// <summary>Только замер на этом ПК: сколько стоят захват и сжатие кадра 1920×1080 (картинка не сохраняется)</summary>
    public static (long grabMs, long encMs, int bytes) Bench()
    {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        var raw = Grab(0, 0, 1920, 1080, out int ow, out int oh);
        long grab = sw.ElapsedMilliseconds;
        sw.Restart();
        var png = raw == null ? [] : Jpeg.Encode(raw, ow, oh, 70);
        return (grab, sw.ElapsedMilliseconds, png.Length);
    }

    private static byte[]? Window(nint hw)
    {
        if (!GetClientRect(hw, out RECT rc)) { LastReason = "нет окна"; return null; }
        int w = rc.Right - rc.Left, h = rc.Bottom - rc.Top;
        nint screen = GetDC(0), mem = CreateCompatibleDC(screen);
        var bi = new BITMAPINFOHEADER { biSize = (uint)sizeof(BITMAPINFOHEADER), biWidth = w, biHeight = -h, biPlanes = 1, biBitCount = 32 };
        nint bmp = CreateDIBSection(mem, ref bi, 0, out nint bits, 0, 0);
        nint old = SelectObject(mem, bmp);
        try
        {
            if (!PrintWindow(hw, mem, 1 | 2)) return null; // PW_CLIENTONLY | PW_RENDERFULLCONTENT
            var px = new byte[w * h * 4];
            Marshal.Copy(bits, px, 0, px.Length);
            return Jpeg.Encode(px, w, h, 70);
        }
        finally { SelectObject(mem, old); DeleteObject(bmp); DeleteDC(mem); ReleaseDC(0, screen); }
    }

    /// <summary>PNG из BGRA-пикселей (строки сверху вниз): RGB без прозрачности, фильтр «вверх» сжимает лучше</summary>
    private static byte[] Png(byte[] px, int w, int h)
    {
        fixed (byte* bgra = px) return Png(bgra, w, h);
    }

    private static byte[] Png(byte* bgra, int w, int h)
    {
        var raw = new byte[(w * 3 + 1) * h];
        int o = 0;
        for (int y = 0; y < h; y++)
        {
            raw[o++] = 2; // фильтр Up
            byte* row = bgra + (long)y * w * 4;
            byte* prev = y > 0 ? row - w * 4 : null;
            for (int x = 0; x < w; x++)
            {
                byte r = row[x * 4 + 2], g = row[x * 4 + 1], b = row[x * 4];
                if (prev != null) { r -= prev[x * 4 + 2]; g -= prev[x * 4 + 1]; b -= prev[x * 4]; }
                raw[o++] = r; raw[o++] = g; raw[o++] = b;
            }
        }
        using var ms = new MemoryStream();
        ms.Write([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
        var ihdr = new byte[13];
        BE(ihdr, 0, (uint)w); BE(ihdr, 4, (uint)h);
        ihdr[8] = 8; ihdr[9] = 2; // 8 бит, RGB
        Chunk(ms, "IHDR", ihdr);
        using (var z = new MemoryStream())
        {
            using (var zs = new ZLibStream(z, CompressionLevel.Fastest, true)) zs.Write(raw);
            Chunk(ms, "IDAT", z.ToArray());
        }
        Chunk(ms, "IEND", []);
        return ms.ToArray();
    }

    private static void BE(byte[] b, int at, uint v) { b[at] = (byte)(v >> 24); b[at + 1] = (byte)(v >> 16); b[at + 2] = (byte)(v >> 8); b[at + 3] = (byte)v; }

    private static void Chunk(Stream s, string type, byte[] data)
    {
        var head = new byte[8];
        BE(head, 0, (uint)data.Length);
        for (int i = 0; i < 4; i++) head[4 + i] = (byte)type[i];
        s.Write(head);
        s.Write(data);
        uint crc = Crc(head.AsSpan(4, 4), 0xFFFFFFFF);
        crc = Crc(data, crc) ^ 0xFFFFFFFF;
        var tail = new byte[4];
        BE(tail, 0, crc);
        s.Write(tail);
    }

    private static readonly uint[] Table = MakeTable();
    private static uint[] MakeTable()
    {
        var t = new uint[256];
        for (uint n = 0; n < 256; n++)
        {
            uint c = n;
            for (int k = 0; k < 8; k++) c = (c & 1) != 0 ? 0xEDB88320 ^ (c >> 1) : c >> 1;
            t[n] = c;
        }
        return t;
    }
    private static uint Crc(ReadOnlySpan<byte> d, uint c)
    {
        foreach (var b in d) c = Table[(c ^ b) & 0xFF] ^ (c >> 8);
        return c;
    }

    [StructLayout(LayoutKind.Sequential)] private struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] private struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)]
    private struct BITMAPINFOHEADER
    {
        public uint biSize; public int biWidth, biHeight; public ushort biPlanes, biBitCount; public uint biCompression, biSizeImage; public int biXPelsPerMeter, biYPelsPerMeter; public uint biClrUsed, biClrImportant;
    }

    [DllImport("user32.dll")] private static extern nint GetForegroundWindow();
    [DllImport("user32.dll")] private static extern nint SetThreadDpiAwarenessContext(nint context);
    [DllImport("user32.dll")] private static extern bool PrintWindow(nint h, nint dc, uint flags);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(nint h, out uint pid);
    [DllImport("user32.dll")] private static extern bool GetClientRect(nint h, out RECT r);
    [DllImport("user32.dll")] private static extern bool ClientToScreen(nint h, ref POINT p);
    [DllImport("user32.dll")] private static extern nint GetDC(nint h);
    [DllImport("user32.dll")] private static extern int ReleaseDC(nint h, nint dc);
    [DllImport("gdi32.dll")] private static extern nint CreateCompatibleDC(nint dc);
    [DllImport("gdi32.dll")] private static extern nint CreateDIBSection(nint dc, ref BITMAPINFOHEADER bi, uint usage, out nint bits, nint section, uint offset);
    [DllImport("gdi32.dll")] private static extern nint SelectObject(nint dc, nint obj);
    [DllImport("gdi32.dll")] private static extern bool DeleteObject(nint obj);
    [DllImport("gdi32.dll")] private static extern bool DeleteDC(nint dc);
    [DllImport("gdi32.dll")] private static extern int SetStretchBltMode(nint dc, int mode);
    [DllImport("gdi32.dll")] private static extern bool StretchBlt(nint dst, int x, int y, int w, int h, nint src, int sx, int sy, int sw, int sh, uint rop);
}
