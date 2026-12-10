namespace F16Guard;

/// <summary>
/// Простой кодировщик JPEG (baseline, 4:2:0, стандартные таблицы JPEG Annex K) — снимок окна игры весит 150–300 КБ
/// вместо 2–3 МБ в PNG: уходит за секунду и не трогает пинг. Без WIC и сторонних библиотек (NativeAOT).
/// </summary>
internal static class Jpeg
{
    private static readonly byte[] Zigzag =
    [
        0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28,
        35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63,
    ];
    private static readonly byte[] LumQ =
    [
        16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62,
        18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99,
    ];
    private static readonly byte[] ChrQ =
    [
        17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99,
        99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99,
    ];
    // стандартные таблицы Хаффмана (Annex K.3)
    private static readonly byte[] DcLumBits = [0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0];
    private static readonly byte[] DcLumVal = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    private static readonly byte[] DcChrBits = [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0];
    private static readonly byte[] DcChrVal = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    private static readonly byte[] AcLumBits = [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 0x7d];
    private static readonly byte[] AcLumVal =
    [
        0x01, 0x02, 0x03, 0x00, 0x04, 0x11, 0x05, 0x12, 0x21, 0x31, 0x41, 0x06, 0x13, 0x51, 0x61, 0x07, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 0x08,
        0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 0x09, 0x0a, 0x16, 0x17, 0x18, 0x19, 0x1a, 0x25, 0x26, 0x27, 0x28,
        0x29, 0x2a, 0x34, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58, 0x59,
        0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x83, 0x84, 0x85, 0x86, 0x87, 0x88, 0x89,
        0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4, 0xb5, 0xb6,
        0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda, 0xe1, 0xe2,
        0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf1, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
    ];
    private static readonly byte[] AcChrBits = [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 0x77];
    private static readonly byte[] AcChrVal =
    [
        0x00, 0x01, 0x02, 0x03, 0x11, 0x04, 0x05, 0x21, 0x31, 0x06, 0x12, 0x41, 0x51, 0x07, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 0x08, 0x14, 0x42, 0x91,
        0xa1, 0xb1, 0xc1, 0x09, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 0x0a, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1, 0x17, 0x18, 0x19, 0x1a, 0x26,
        0x27, 0x28, 0x29, 0x2a, 0x35, 0x36, 0x37, 0x38, 0x39, 0x3a, 0x43, 0x44, 0x45, 0x46, 0x47, 0x48, 0x49, 0x4a, 0x53, 0x54, 0x55, 0x56, 0x57, 0x58,
        0x59, 0x5a, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x69, 0x6a, 0x73, 0x74, 0x75, 0x76, 0x77, 0x78, 0x79, 0x7a, 0x82, 0x83, 0x84, 0x85, 0x86, 0x87,
        0x88, 0x89, 0x8a, 0x92, 0x93, 0x94, 0x95, 0x96, 0x97, 0x98, 0x99, 0x9a, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7, 0xa8, 0xa9, 0xaa, 0xb2, 0xb3, 0xb4,
        0xb5, 0xb6, 0xb7, 0xb8, 0xb9, 0xba, 0xc2, 0xc3, 0xc4, 0xc5, 0xc6, 0xc7, 0xc8, 0xc9, 0xca, 0xd2, 0xd3, 0xd4, 0xd5, 0xd6, 0xd7, 0xd8, 0xd9, 0xda,
        0xe2, 0xe3, 0xe4, 0xe5, 0xe6, 0xe7, 0xe8, 0xe9, 0xea, 0xf2, 0xf3, 0xf4, 0xf5, 0xf6, 0xf7, 0xf8, 0xf9, 0xfa,
    ];

    private sealed class Huff
    {
        public readonly ushort[] Code = new ushort[256];
        public readonly byte[] Len = new byte[256];
        public Huff(byte[] bits, byte[] vals)
        {
            int code = 0, k = 0;
            for (int l = 1; l <= 16; l++)
            {
                for (int i = 0; i < bits[l - 1]; i++) { Code[vals[k]] = (ushort)code; Len[vals[k]] = (byte)l; k++; code++; }
                code <<= 1;
            }
        }
    }

    private static readonly Huff DcL = new(DcLumBits, DcLumVal), DcC = new(DcChrBits, DcChrVal), AcL = new(AcLumBits, AcLumVal), AcC = new(AcChrBits, AcChrVal);

    private sealed class Bits(Stream s)
    {
        private int acc, n;
        public void Put(int code, int len)
        {
            acc = (acc << len) | (code & ((1 << len) - 1));
            n += len;
            while (n >= 8)
            {
                int b = (acc >> (n - 8)) & 0xFF;
                s.WriteByte((byte)b);
                if (b == 0xFF) s.WriteByte(0); // байт-набивка
                n -= 8;
            }
            acc &= (1 << n) - 1;
        }
        public void Flush()
        {
            if (n > 0) Put(0x7F, 7 - ((n - 1) % 8)); // добиваем единицами
        }
    }

    /// <summary>JPEG из BGRA (строки сверху вниз). quality 1..100</summary>
    public static byte[] Encode(byte[] bgra, int w, int h, int quality = 70)
    {
        int scale = quality < 50 ? 5000 / quality : 200 - quality * 2;
        var ql = new int[64];
        var qc = new int[64];
        for (int i = 0; i < 64; i++)
        {
            ql[i] = Math.Clamp((LumQ[i] * scale + 50) / 100, 1, 255);
            qc[i] = Math.Clamp((ChrQ[i] * scale + 50) / 100, 1, 255);
        }
        using var ms = new MemoryStream();
        void U16(int v) { ms.WriteByte((byte)(v >> 8)); ms.WriteByte((byte)v); }
        ms.Write([0xFF, 0xD8]); // SOI
        // DQT
        ms.Write([0xFF, 0xDB]); U16(132);
        ms.WriteByte(0); for (int i = 0; i < 64; i++) ms.WriteByte((byte)ql[Zigzag[i]]);
        ms.WriteByte(1); for (int i = 0; i < 64; i++) ms.WriteByte((byte)qc[Zigzag[i]]);
        // SOF0: 3 компонента, Y 2x2, Cb/Cr 1x1
        ms.Write([0xFF, 0xC0]); U16(17); ms.WriteByte(8); U16(h); U16(w); ms.WriteByte(3);
        ms.Write([1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
        // DHT
        void Dht(int cls, byte[] bits, byte[] vals)
        {
            ms.Write([0xFF, 0xC4]); U16(3 + 16 + vals.Length); ms.WriteByte((byte)cls); ms.Write(bits); ms.Write(vals);
        }
        Dht(0x00, DcLumBits, DcLumVal); Dht(0x10, AcLumBits, AcLumVal); Dht(0x01, DcChrBits, DcChrVal); Dht(0x11, AcChrBits, AcChrVal);
        // SOS
        ms.Write([0xFF, 0xDA]); U16(12); ms.WriteByte(3); ms.Write([1, 0x00, 2, 0x11, 3, 0x11]); ms.Write([0, 63, 0]);

        var bits = new Bits(ms);
        int dcY = 0, dcCb = 0, dcCr = 0;
        var blk = new float[64];
        var cb = new float[64];
        var cr = new float[64];
        for (int my = 0; my < h; my += 16)
            for (int mx = 0; mx < w; mx += 16)
            {
                Array.Clear(cb); Array.Clear(cr);
                for (int by = 0; by < 2; by++)
                    for (int bx = 0; bx < 2; bx++)
                    {
                        for (int y = 0; y < 8; y++)
                            for (int x = 0; x < 8; x++)
                            {
                                int px = Math.Min(w - 1, mx + bx * 8 + x), py = Math.Min(h - 1, my + by * 8 + y);
                                int o = (py * w + px) * 4;
                                float b = bgra[o], g = bgra[o + 1], r = bgra[o + 2];
                                blk[y * 8 + x] = 0.299f * r + 0.587f * g + 0.114f * b - 128;
                                int ci = (by * 4 + y / 2) * 8 + bx * 4 + x / 2;
                                cb[ci] += (-0.168736f * r - 0.331264f * g + 0.5f * b) / 4;
                                cr[ci] += (0.5f * r - 0.418688f * g - 0.081312f * b) / 4;
                            }
                        dcY = Block(bits, blk, ql, dcY, DcL, AcL);
                    }
                dcCb = Block(bits, cb, qc, dcCb, DcC, AcC);
                dcCr = Block(bits, cr, qc, dcCr, DcC, AcC);
            }
        bits.Flush();
        ms.Write([0xFF, 0xD9]); // EOI
        return ms.ToArray();
    }

    private static readonly float[] Cos = MakeCos();
    private static float[] MakeCos()
    {
        var c = new float[64];
        for (int x = 0; x < 8; x++)
            for (int u = 0; u < 8; u++) c[x * 8 + u] = (float)Math.Cos((2 * x + 1) * u * Math.PI / 16);
        return c;
    }

    /// <summary>DCT блока 8×8, квантование, Хаффман. Возвращает DC для разностного кодирования</summary>
    private static int Block(Bits bits, float[] data, int[] q, int prevDc, Huff dc, Huff ac)
    {
        Span<float> tmp = stackalloc float[64];
        Span<int> zz = stackalloc int[64];
        // разделимая DCT: строки, потом столбцы
        for (int y = 0; y < 8; y++)
            for (int u = 0; u < 8; u++)
            {
                float s = 0;
                for (int x = 0; x < 8; x++) s += data[y * 8 + x] * Cos[x * 8 + u];
                tmp[y * 8 + u] = s * (u == 0 ? 0.70710678f : 1f) / 2;
            }
        for (int u = 0; u < 8; u++)
            for (int v = 0; v < 8; v++)
            {
                float s = 0;
                for (int y = 0; y < 8; y++) s += tmp[y * 8 + u] * Cos[y * 8 + v];
                float coef = s * (v == 0 ? 0.70710678f : 1f) / 2;
                coefs[v * 8 + u] = coef;
            }
        for (int i = 0; i < 64; i++)
        {
            int k = Zigzag[i];
            zz[i] = (int)MathF.Round(coefs[k] / q[k]);
        }
        // DC
        int diff = zz[0] - prevDc;
        Emit(bits, dc, diff, 0);
        // AC
        int run = 0;
        for (int i = 1; i < 64; i++)
        {
            if (zz[i] == 0) { run++; continue; }
            while (run > 15) { bits.Put(ac.Code[0xF0], ac.Len[0xF0]); run -= 16; }
            Emit(bits, ac, zz[i], run);
            run = 0;
        }
        if (run > 0) bits.Put(ac.Code[0x00], ac.Len[0x00]); // EOB
        return zz[0];
    }

    [ThreadStatic] private static float[]? coefsT;
    private static float[] coefs => coefsT ??= new float[64];

    private static void Emit(Bits bits, Huff t, int v, int run)
    {
        int a = Math.Abs(v), size = 0;
        while (a > 0) { size++; a >>= 1; }
        int sym = (run << 4) | size;
        bits.Put(t.Code[sym], t.Len[sym]);
        if (size > 0) bits.Put(v > 0 ? v : v + (1 << size) - 1, size);
    }
}
