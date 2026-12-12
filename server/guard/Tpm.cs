using System.Security.Cryptography;

namespace F16Guard;

/// <summary>
/// Ключ устройства внутри TPM (Microsoft Platform Crypto Provider, ECDSA P-256): закрытая часть не покидает чип,
/// скопировать её на другой ПК нельзя. Это не аттестация: сайт не может проверить, что ключ правда в TPM, — он только
/// защищает ключ честного Guard от кражи и копирования. Нет TPM 2.0 или сбой — Guard работает с обычным ключом под DPAPI
/// </summary>
internal static class Tpm
{
    private static readonly CngProvider Platform = new("Microsoft Platform Crypto Provider");

    /// <summary>имя ключа: своё у каждой папки данных Guard (у стенда — своё, не мешает настоящему Guard)</summary>
    public static readonly string Name = "F16Guard-" + Convert.ToHexString(SHA256.HashData(System.Text.Encoding.UTF8.GetBytes(Program.Home.ToLowerInvariant())))[..12];

    public static ECDsa? Open(string name)
    {
        try { return CngKey.Exists(name, Platform) ? new ECDsaCng(CngKey.Open(name, Platform)) : null; }
        catch (Exception e) { Program.Log($"TPM: открыть ключ — {e.GetType().Name}"); return null; }
    }

    public static ECDsa? Create(string name)
    {
        // стенд: Guard «без TPM» — чтобы проверить переход обычного ключа в TPM
        if (LabMode.Env("F16GUARD_NOTPM") == "1") return null;
        try
        {
            if (CngKey.Exists(name, Platform)) Delete(name);
            var key = CngKey.Create(CngAlgorithm.ECDsaP256, name, new CngKeyCreationParameters { Provider = Platform, ExportPolicy = CngExportPolicies.None, KeyUsage = CngKeyUsages.Signing });
            var ec = new ECDsaCng(key);
            // проверка, что чип правда подписывает (бывают TPM в «заблокированном» состоянии)
            byte[] test = [1, 2, 3];
            byte[] probe = ec.SignData(test, HashAlgorithmName.SHA256);
            if (!ec.VerifyData(test, probe, HashAlgorithmName.SHA256)) { Delete(name); return null; }
            return ec;
        }
        catch (Exception e)
        {
            Program.Log($"TPM: создать ключ — {e.GetType().Name}: {e.Message}");
            return null;
        }
    }

    public static void Delete(string name)
    {
        try { if (CngKey.Exists(name, Platform)) CngKey.Open(name, Platform).Delete(); } catch { }
    }
}
