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
    public static string? SteamId()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Valve\Steam\ActiveProcess");
            if (key?.GetValue("ActiveUser") is int account && account != 0 && Process.GetProcessesByName("steam").Length > 0)
                return (SteamBase + (uint)account).ToString();
        }
        catch { }
        return null;
    }

    public static bool Cs2Running()
    {
        var list = Process.GetProcessesByName("cs2");
        foreach (var p in list) p.Dispose();
        return list.Length > 0;
    }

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
