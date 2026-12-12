using System.Runtime.InteropServices;

namespace F16Guard;

/// <summary>
/// Подписан ли файл действительной цифровой подписью (WinVerifyTrust, без сети: отзыв сертификатов не проверяем): своей,
/// встроенной в файл, или через каталог Windows — так подписаны notepad.exe и большинство системных файлов
/// </summary>
internal static unsafe class Authenticode
{
    private static readonly Guid GenericVerifyV2 = new("00AAC56B-CD44-11d0-8CC2-00C04FC295EE");

    [StructLayout(LayoutKind.Sequential)]
    private struct WINTRUST_FILE_INFO { public uint cbStruct; public char* pcwszFilePath; public nint hFile; public nint pgKnownSubject; }

    [StructLayout(LayoutKind.Sequential)]
    private struct WINTRUST_DATA
    {
        public uint cbStruct;
        public nint pPolicyCallbackData, pSIPClientData;
        public uint dwUIChoice, fdwRevocationChecks, dwUnionChoice;
        public WINTRUST_FILE_INFO* pFile;
        public uint dwStateAction;
        public nint hWVTStateData, pwszURLReference;
        public uint dwProvFlags, dwUIContext;
        public nint pSignatureSettings;
    }

    [DllImport("wintrust.dll")] private static extern int WinVerifyTrust(nint hwnd, Guid* action, WINTRUST_DATA* data);

    public static bool IsSigned(string path) => Embedded(path) || Catalog(path);

    private static bool Embedded(string path)
    {
        try
        {
            fixed (char* p = path)
            {
                var file = new WINTRUST_FILE_INFO { cbStruct = (uint)sizeof(WINTRUST_FILE_INFO), pcwszFilePath = p };
                var data = new WINTRUST_DATA
                {
                    cbStruct = (uint)sizeof(WINTRUST_DATA),
                    dwUIChoice = 2,            // WTD_UI_NONE
                    fdwRevocationChecks = 0,   // WTD_REVOKE_NONE
                    dwUnionChoice = 1,         // WTD_CHOICE_FILE
                    pFile = &file,
                    dwStateAction = 1,         // WTD_STATEACTION_VERIFY
                    dwProvFlags = 0x10 | 0x1000, // WTD_REVOCATION_CHECK_NONE | WTD_CACHE_ONLY_URL_RETRIEVAL: без сети — в клубах фильтр режет CRL/OCSP, иначе проверка ждала бы таймаут
                };
                Guid action = GenericVerifyV2;
                int r = WinVerifyTrust(-1, &action, &data);
                data.dwStateAction = 2; // WTD_STATEACTION_CLOSE
                WinVerifyTrust(-1, &action, &data);
                return r == 0;
            }
        }
        catch { return false; }
    }

    // ── подпись через каталог Windows (CatRoot): хеш файла ищется в подписанных каталогах ──

    [StructLayout(LayoutKind.Sequential)]
    private struct WINTRUST_CATALOG_INFO
    {
        public uint cbStruct, dwCatalogVersion;
        public char* pcwszCatalogFilePath, pcwszMemberTag, pcwszMemberFilePath;
        public nint hMemberFile;
        public byte* pbCalculatedFileHash;
        public uint cbCalculatedFileHash;
        public nint pcCatalogContext, hCatAdmin;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct CATALOG_INFO { public uint cbStruct; public fixed char wszCatalogFile[260]; }

    [DllImport("wintrust.dll", CharSet = CharSet.Unicode)] private static extern bool CryptCATAdminAcquireContext2(out nint admin, nint subsystem, string hashAlg, nint policy, uint flags);
    [DllImport("wintrust.dll")] private static extern bool CryptCATAdminCalcHashFromFileHandle2(nint admin, nint file, ref uint cb, byte* hash, uint flags);
    [DllImport("wintrust.dll")] private static extern nint CryptCATAdminEnumCatalogFromHash(nint admin, byte* hash, uint cb, uint flags, nint* prev);
    [DllImport("wintrust.dll")] private static extern bool CryptCATCatalogInfoFromContext(nint cat, CATALOG_INFO* info, uint flags);
    [DllImport("wintrust.dll")] private static extern bool CryptCATAdminReleaseCatalogContext(nint admin, nint cat, uint flags);
    [DllImport("wintrust.dll")] private static extern bool CryptCATAdminReleaseContext(nint admin, uint flags);

    private static bool Catalog(string path)
    {
        foreach (var alg in new[] { "SHA256", "SHA1" })
        {
            try { if (CatalogWith(path, alg)) return true; } catch { }
        }
        return false;
    }

    private static bool CatalogWith(string path, string alg)
    {
        if (!CryptCATAdminAcquireContext2(out nint admin, 0, alg, 0, 0)) return false;
        nint cat = 0;
        try
        {
            byte* hash = stackalloc byte[64];
            uint cb = 64;
            using (var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
                if (!CryptCATAdminCalcHashFromFileHandle2(admin, fs.SafeFileHandle.DangerousGetHandle(), ref cb, hash, 0)) return false;
            cat = CryptCATAdminEnumCatalogFromHash(admin, hash, cb, 0, null);
            if (cat == 0) return false;
            var ci = new CATALOG_INFO { cbStruct = (uint)sizeof(CATALOG_INFO) };
            if (!CryptCATCatalogInfoFromContext(cat, &ci, 0)) return false;
            string tag = Convert.ToHexString(new ReadOnlySpan<byte>(hash, (int)cb));
            fixed (char* p = path)
            fixed (char* t = tag)
            {
                var info = new WINTRUST_CATALOG_INFO
                {
                    cbStruct = (uint)sizeof(WINTRUST_CATALOG_INFO),
                    pcwszCatalogFilePath = ci.wszCatalogFile,
                    pcwszMemberTag = t,
                    pcwszMemberFilePath = p,
                    pbCalculatedFileHash = hash,
                    cbCalculatedFileHash = cb,
                    hCatAdmin = admin,
                };
                var data = new WINTRUST_DATA
                {
                    cbStruct = (uint)sizeof(WINTRUST_DATA),
                    dwUIChoice = 2,
                    fdwRevocationChecks = 0,
                    dwUnionChoice = 2,           // WTD_CHOICE_CATALOG
                    pFile = (WINTRUST_FILE_INFO*)&info,
                    dwStateAction = 1,
                    dwProvFlags = 0x10 | 0x1000,
                };
                Guid action = GenericVerifyV2;
                int r = WinVerifyTrust(-1, &action, &data);
                data.dwStateAction = 2;
                WinVerifyTrust(-1, &action, &data);
                return r == 0;
            }
        }
        finally
        {
            if (cat != 0) CryptCATAdminReleaseCatalogContext(admin, cat, 0);
            CryptCATAdminReleaseContext(admin, 0);
        }
    }
}
