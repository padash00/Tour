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

    private static string? SteamIdNow()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam\ActiveProcess");
            if (key?.GetValue("ActiveUser") is int account && account != 0 && Running("steam"))
                return (SteamBase + (uint)account).ToString();
        }
        catch { }
        // В компьютерных клубах Steam часто запускает оболочка клуба от другого пользователя Windows — записи в реестре
        // текущего пользователя нет. Тогда: Steam запущен → аккаунт, вошедший последним, из config\loginusers.vdf
        // (папка — из реестра или по самому запущенному steam.exe).
        try { return RecentSteamId(); } catch { return null; }
    }

    private static string? RecentSteamId()
    {
        string? dir = SteamDir();
        if (dir == null)
        {
            foreach (var p in System.Diagnostics.Process.GetProcessesByName("steam"))
            {
                string? exe = GameFiles.ExePath(p.Id);
                p.Dispose();
                if (exe != null) { dir = Path.GetDirectoryName(exe); break; }
            }
        }
        else if (!Running("steam")) return null;
        if (dir == null) return null;
        string f = Path.Combine(dir, "config", "loginusers.vdf");
        if (!File.Exists(f)) return null;
        string text = File.ReadAllText(f);
        // «MostRecent 1» есть в старых версиях Steam; в новых — время последнего входа (timestamp): берём самый свежий
        string? best = null;
        long bestAt = -1;
        foreach (System.Text.RegularExpressions.Match m in System.Text.RegularExpressions.Regex.Matches(text, @"""(7656\d{13})""\s*\{([^}]*)\}"))
        {
            string body = m.Groups[2].Value;
            if (System.Text.RegularExpressions.Regex.IsMatch(body, @"""MostRecent""\s+""1""")) return m.Groups[1].Value;
            var ts = System.Text.RegularExpressions.Regex.Match(body, @"""timestamp""\s+""(\d+)""");
            long at = ts.Success && long.TryParse(ts.Groups[1].Value, out var v) ? v : 0;
            if (at > bestAt) { bestAt = at; best = m.Groups[1].Value; }
        }
        return best;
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

    public sealed record Feature(string name, bool ok);
    private static (long at, List<Feature> list)? security;

    /// <summary>
    /// Рекомендуемая защита Windows, как в клиенте FACEIT: Secure Boot, TPM 2.0, «Целостность памяти» (HVCI).
    /// Читается без прав администратора; раз в 10 минут.
    /// </summary>
    public static List<Feature> Security()
    {
        if (security is { } c && Environment.TickCount64 - c.at < 600_000) return c.list;
        var list = new List<Feature>
        {
            new("Secure Boot", RegDword(@"SYSTEM\CurrentControlSet\Control\SecureBoot\State", "UEFISecureBootEnabled") == 1),
            new("TPM 2.0", Tpm2()),
            new("Целостность памяти", RegDword(@"SYSTEM\CurrentControlSet\Control\DeviceGuard\Scenarios\HypervisorEnforcedCodeIntegrity", "Enabled") == 1),
        };
        security = (Environment.TickCount64, list);
        return list;
    }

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
