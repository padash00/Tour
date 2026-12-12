using System.Security.Cryptography;
using System.Text;

namespace F16Guard;

internal sealed record ArtSection(string name, long vsize, long rsize, double entropy, string flags);
internal sealed record ArtImport(string dll, List<string> funcs);
internal sealed record ArtMeta(
    string name, string where, long size, bool signed, string? company, string? product, string? description, string? original, string? fileVersion,
    string? machine, bool? dll, string? subsystem, string? built, string? entrySection, bool? dotnet, bool? tls, long? overlay,
    List<ArtSection>? sections, List<ArtImport>? imports, int? exportCount, List<string>? exports);
/// <summary>Подозрительный файл для разбора на сайте: только техническое описание, без содержимого файла</summary>
internal sealed record Artifact(string sha, string kind, ArtMeta meta);

/// <summary>
/// Подозрительные файлы (неподписанная DLL в игре, программа с доступом к памяти игры, программа от администратора,
/// драйвер, файл из списка) — сайт разбирает их отдельно от отметок (ИИ-разбор в пульте). Передаётся только устройство
/// файла: заголовок PE, секции и их энтропия, импортируемые функции, подпись и сведения о версии. Путь — с заменой
/// папки пользователя на %USERPROFILE% и без вложенных папок; путь к PDB (в нём бывает имя пользователя) не берём
/// </summary>
internal static class Artifacts
{
    private static readonly object gate = new();
    private static readonly Dictionary<string, (string kind, long at)> pending = new(StringComparer.OrdinalIgnoreCase);
    private static readonly HashSet<string> sent = new(StringComparer.OrdinalIgnoreCase);
    private const long MaxFile = 64L * 1024 * 1024;

    /// <summary>Проверка нашла файл — описать его при следующей отметке (каждый файл один раз за запуск Guard)</summary>
    public static void Note(string? path, string kind)
    {
        if (string.IsNullOrEmpty(path)) return;
        string ext = Path.GetExtension(path).ToLowerInvariant();
        if (ext is not (".exe" or ".dll" or ".sys")) return;
        lock (gate)
        {
            if (sent.Contains(path) || pending.Count > 20) return;
            pending.TryAdd(path, (kind, Environment.TickCount64));
        }
    }

    /// <summary>До двух описаний на отметку</summary>
    public static List<Artifact>? Take()
    {
        List<(string path, string kind)> next;
        lock (gate)
        {
            if (pending.Count == 0) return null;
            next = pending.Take(2).Select(p => (p.Key, p.Value.kind)).ToList();
            foreach (var (p, _) in next) { pending.Remove(p); sent.Add(p); }
        }
        var outp = new List<Artifact>();
        foreach (var (p, k) in next)
        {
            try { if (Describe(p, k) is { } a) outp.Add(a); } catch (Exception e) { Program.Log($"описание файла: {e.GetType().Name}"); }
        }
        return outp.Count > 0 ? outp : null;
    }

    public static Artifact? Describe(string path, string kind)
    {
        var fi = new FileInfo(path);
        if (!fi.Exists || fi.Length == 0 || fi.Length > MaxFile) return null;
        byte[] data;
        using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete)) { data = new byte[fs.Length]; fs.ReadExactly(data); }
        string sha = Convert.ToHexString(SHA256.HashData(data)).ToLowerInvariant();
        string? company = null, product = null, desc = null, orig = null, fver = null;
        try
        {
            var vi = System.Diagnostics.FileVersionInfo.GetVersionInfo(path);
            company = Clip(vi.CompanyName); product = Clip(vi.ProductName); desc = Clip(vi.FileDescription); orig = Clip(vi.OriginalFilename); fver = Clip(vi.FileVersion);
        }
        catch { }
        var pe = Pe.Parse(data);
        var meta = new ArtMeta(Path.GetFileName(path), Where(path), fi.Length, Authenticode.IsSigned(path), company, product, desc, orig, fver,
            pe?.machine, pe?.dll, pe?.subsystem, pe?.built, pe?.entrySection, pe?.dotnet, pe?.tls, pe?.overlay, pe?.sections, pe?.imports, pe?.exportCount, pe?.exports);
        return new Artifact(sha, kind, meta);
    }

    private static string? Clip(string? s) => string.IsNullOrWhiteSpace(s) ? null : s.Trim()[..Math.Min(s.Trim().Length, 120)];

    /// <summary>Где лежит файл — обезличенно: известная папка + «…» + имя файла</summary>
    public static string Where(string path)
    {
        string name = Path.GetFileName(path);
        string low = path.ToLowerInvariant();
        (string root, string label)[] roots =
        [
            (Path.GetTempPath(), "%TEMP%"),
            (Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "%LOCALAPPDATA%"),
            (Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "%APPDATA%"),
            (Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "%USERPROFILE%"),
            (Environment.GetFolderPath(Environment.SpecialFolder.Windows), "%WINDIR%"),
            (Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "%PROGRAMFILES(X86)%"),
            (Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "%PROGRAMFILES%"),
            (Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData), "%PROGRAMDATA%"),
        ];
        if (low.Contains(@"\steamapps\common\counter-strike global offensive\")) return @"<папка CS2>\…\" + name;
        if (low.Contains(@"\steam\")) return @"<папка Steam>\…\" + name;
        foreach (var (root, label) in roots)
        {
            if (string.IsNullOrEmpty(root) || !path.StartsWith(root.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase)) continue;
            string rest = path[(root.TrimEnd('\\').Length + 1)..];
            var parts = rest.Split('\\');
            // у папки пользователя — только первая папка (Downloads, Desktop…), дальше «…»: в именах папок бывает личное
            if (label == "%USERPROFILE%") return parts.Length > 1 ? $@"{label}\{parts[0]}\…\{name}" : $@"{label}\{name}";
            return parts.Length > 1 ? $@"{label}\…\{name}" : $@"{label}\{name}";
        }
        return $@"{(path.Length > 2 && path[1] == ':' ? path[..2] : "?")}\…\{name}";
    }
}

/// <summary>Разбор заголовка PE: секции, импорт, экспорт, TLS, .NET. Только чтение байтов, файл не запускается</summary>
internal static class Pe
{
    internal sealed record Info(string machine, bool dll, string subsystem, string? built, string? entrySection, bool dotnet, bool tls, long overlay,
        List<ArtSection> sections, List<ArtImport> imports, int exportCount, List<string> exports);

    private record struct Sec(string name, uint va, uint vsize, uint raw, uint rsize, uint ch);

    public static Info? Parse(byte[] d)
    {
        if (d.Length < 0x40 || d[0] != 'M' || d[1] != 'Z') return null;
        int pe = BitConverter.ToInt32(d, 0x3C);
        if (pe <= 0 || pe + 24 > d.Length || BitConverter.ToUInt32(d, pe) != 0x00004550) return null;
        ushort machine = U16(d, pe + 4), nsec = U16(d, pe + 6), optSize = U16(d, pe + 20), chars = U16(d, pe + 22);
        uint stamp = U32(d, pe + 8);
        int opt = pe + 24;
        if (opt + optSize > d.Length) return null;
        bool pe64 = U16(d, opt) == 0x20B;
        uint entry = U32(d, opt + 16);
        ushort subsystem = U16(d, opt + (pe64 ? 68 : 68));
        int dirs = opt + (pe64 ? 112 : 96);
        uint Dir(int i, int part) => dirs + i * 8 + part * 4 + 4 <= opt + optSize ? U32(d, dirs + i * 8 + part * 4) : 0;
        var secs = new List<Sec>();
        int sh = opt + optSize;
        for (int i = 0; i < nsec && i < 96 && sh + 40 <= d.Length; i++, sh += 40)
        {
            string name = Encoding.ASCII.GetString(d, sh, 8).TrimEnd('\0');
            secs.Add(new Sec(Printable(name), U32(d, sh + 12), U32(d, sh + 8), U32(d, sh + 20), U32(d, sh + 16), U32(d, sh + 36)));
        }
        long Off(uint rva)
        {
            foreach (var s in secs)
                if (rva >= s.va && rva < s.va + Math.Max(s.vsize, s.rsize)) { long o = (long)rva - s.va + s.raw; return o < d.Length ? o : -1; }
            return rva < d.Length && secs.Count == 0 ? rva : -1;
        }
        string? CStr(long off, int max = 120)
        {
            if (off < 0 || off >= d.Length) return null;
            int end = (int)off;
            while (end < d.Length && end - off < max && d[end] != 0) end++;
            return Printable(Encoding.ASCII.GetString(d, (int)off, end - (int)off));
        }
        // секции: размер и энтропия (упакованный или зашифрованный код — около 8)
        var sections = secs.Select(s =>
        {
            int from = (int)Math.Min(s.raw, (uint)d.Length), len = (int)Math.Min(s.rsize, (uint)(d.Length - from));
            string f = $"{((s.ch & 0x20000000) != 0 ? "X" : "")}{((s.ch & 0x40000000) != 0 ? "R" : "")}{((s.ch & 0x80000000) != 0 ? "W" : "")}";
            return new ArtSection(s.name, s.vsize, s.rsize, Math.Round(Entropy(d, from, len), 2), f);
        }).ToList();
        string? entrySec = secs.FirstOrDefault(s => entry >= s.va && entry < s.va + Math.Max(s.vsize, s.rsize)).name;
        // импорт
        var imports = new List<ArtImport>();
        int funcs = 0;
        long imp = Off(Dir(1, 0));
        for (int i = 0; imp >= 0 && i < 64 && imp + 20 * (i + 1) <= d.Length; i++)
        {
            long desc = imp + 20 * i;
            uint ilt = U32(d, (int)desc), nameRva = U32(d, (int)desc + 12), iat = U32(d, (int)desc + 16);
            if (nameRva == 0) break;
            string dll = CStr(Off(nameRva), 64)?.ToLowerInvariant() ?? "?";
            var list = new List<string>();
            long t = Off(ilt != 0 ? ilt : iat);
            int step = pe64 ? 8 : 4;
            for (int j = 0; t >= 0 && j < 200 && t + step <= d.Length && funcs < 500; j++, t += step)
            {
                ulong v = pe64 ? BitConverter.ToUInt64(d, (int)t) : U32(d, (int)t);
                if (v == 0) break;
                bool ord = pe64 ? (v & 0x8000000000000000UL) != 0 : (v & 0x80000000UL) != 0;
                string? fn;
                if (ord) fn = $"#{v & 0xFFFF}";
                else { long o = Off((uint)(v & 0x7FFFFFFF)); fn = o >= 0 ? CStr(o + 2, 80) : null; }
                if (fn != null) { list.Add(fn); funcs++; }
            }
            imports.Add(new ArtImport(dll, list));
        }
        // экспорт: число и первые имена
        int exportCount = 0;
        var exports = new List<string>();
        long exp = Off(Dir(0, 0));
        if (exp >= 0 && exp + 40 <= d.Length)
        {
            exportCount = (int)Math.Min(U32(d, (int)exp + 24), 100_000);
            long names = Off(U32(d, (int)exp + 32));
            for (int i = 0; names >= 0 && i < Math.Min(exportCount, 30) && names + 4 * (i + 1) <= d.Length; i++)
                if (CStr(Off(U32(d, (int)names + 4 * i)), 80) is { } n) exports.Add(n);
        }
        long end = secs.Count > 0 ? secs.Max(s => (long)s.raw + s.rsize) : d.Length;
        return new Info(
            machine switch { 0x8664 => "x64", 0x14C => "x86", 0xAA64 => "arm64", _ => $"0x{machine:x}" },
            (chars & 0x2000) != 0,
            subsystem switch { 1 => "native (драйвер)", 2 => "windows gui", 3 => "console", _ => subsystem.ToString() },
            stamp > 0 ? DateTimeOffset.FromUnixTimeSeconds(stamp).UtcDateTime.ToString("yyyy-MM-dd") : null,
            entrySec, Dir(14, 0) != 0, Dir(9, 0) != 0, Math.Max(0, d.Length - end), sections, imports, exportCount, exports);
    }

    private static ushort U16(byte[] d, int o) => o + 2 <= d.Length ? BitConverter.ToUInt16(d, o) : (ushort)0;
    private static uint U32(byte[] d, int o) => o >= 0 && o + 4 <= d.Length ? BitConverter.ToUInt32(d, o) : 0;
    private static string Printable(string s) => new string(s.Where(c => c >= 0x20 && c < 0x7F).ToArray());

    private static double Entropy(byte[] d, int from, int len)
    {
        if (len <= 0) return 0;
        Span<int> c = stackalloc int[256];
        for (int i = from; i < from + len; i++) c[d[i]]++;
        double h = 0;
        foreach (int n in c) if (n > 0) { double p = (double)n / len; h -= p * Math.Log2(p); }
        return h;
    }
}
