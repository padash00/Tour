using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace F16Guard;

internal sealed record RegisterIn(string publicKey, string fingerprint, string version);
internal sealed record RegisterOut(string? deviceId, string? error);
internal sealed record BeatIn(string deviceId, string? nonce, string? payload, string? sig);
internal sealed record Account(string nickname, string? avatar, string? since, string steam);
internal sealed record Update(string version, string sha256, string url);
internal sealed record BeatOut(string? nonce, int? every, string? status, string? ban, string? error, string? login, Account? account, Update? update, Rules? rules);
internal sealed record Payload(string? steam, bool cs2, string v, List<string> lan, List<string> flags, string? act, string? rv);
internal sealed record Saved(string deviceId, string key);

[JsonSerializable(typeof(RegisterIn))]
[JsonSerializable(typeof(RegisterOut))]
[JsonSerializable(typeof(BeatIn))]
[JsonSerializable(typeof(BeatOut))]
[JsonSerializable(typeof(Payload))]
[JsonSerializable(typeof(Saved))]
[JsonSerializable(typeof(Account))]
[JsonSerializable(typeof(Update))]
[JsonSerializable(typeof(Rules))]
[JsonSourceGenerationOptions(DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull)]
internal partial class Json : JsonSerializerContext;

/// <summary>
/// Связь с сайтом. Ключ устройства (ECDSA P-256) создаётся при первом запуске и хранится под DPAPI текущего
/// пользователя Windows — скопировать его на другой ПК не выйдет. Каждая отметка подписана этим ключом.
/// </summary>
internal sealed class Site
{
    /// <summary>сайт для игрока — кнопки «Открыть F16 Arena» (всегда настоящий, даже при проверке на тестовом сервере)</summary>
    public const string Home = "https://tournament.f16-arena.kz";
    /// <summary>адрес сайта для отметок; F16GUARD_URL — только для проверки на тестовом сервере</summary>
    public static readonly string Url = Environment.GetEnvironmentVariable("F16GUARD_URL") is { Length: > 0 } u ? u.TrimEnd('/') : "https://tournament.f16-arena.kz";
    public static readonly string Version = typeof(Site).Assembly.GetName().Version is { } v ? $"{v.Major}.{v.Minor}.{v.Build}" : "1.0.0";

    private readonly HttpClient http = new(new SocketsHttpHandler { AutomaticDecompression = DecompressionMethods.All }) { Timeout = TimeSpan.FromSeconds(10), BaseAddress = new Uri(Url) };
    private readonly string file = Path.Combine(Program.Home, "device.json");
    private ECDsa? key;
    private string? deviceId;
    private string? nonce;

    public string? Status { get; private set; }
    public string? Ban { get; private set; }
    public int Every { get; private set; } = 10;
    public bool Registered => deviceId != null;
    /// <summary>аккаунт сайта, в который вошёл Guard; null — не вошёл</summary>
    public Account? Account { get; private set; }
    /// <summary>код входа от сайта: открыть /guard/login?code=…</summary>
    public string? LoginCode { get; set; }
    /// <summary>что попросить в следующей отметке: login — код входа, logout — выйти из аккаунта</summary>
    public volatile string? Pending;
    /// <summary>сайт предлагает новую версию Guard (адрес и SHA-256 файла)</summary>
    public Update? Update { get; private set; }

    private void LoadOrCreateKey()
    {
        if (key != null) return;
        try
        {
            if (File.Exists(file))
            {
                var s = JsonSerializer.Deserialize(File.ReadAllText(file), Json.Default.Saved);
                if (s != null)
                {
                    var k = ECDsa.Create();
                    k.ImportPkcs8PrivateKey(Native.Dpapi(Convert.FromBase64String(s.key), false), out _);
                    key = k;
                    deviceId = s.deviceId;
                    return;
                }
            }
        }
        catch { }
        key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        deviceId = null;
    }

    private void Save()
    {
        Directory.CreateDirectory(Program.Home);
        var protectedKey = Convert.ToBase64String(Native.Dpapi(key!.ExportPkcs8PrivateKey(), true));
        File.WriteAllText(file, JsonSerializer.Serialize(new Saved(deviceId!, protectedKey), Json.Default.Saved));
    }

    private async Task<bool> Register()
    {
        var body = new RegisterIn(Convert.ToBase64String(key!.ExportSubjectPublicKeyInfo()), Probe.Fingerprint(), Version);
        using var res = await http.PostAsJsonAsync("/api/guard/register", body, Json.Default.RegisterIn);
        var r = await res.Content.ReadFromJsonAsync(Json.Default.RegisterOut);
        if (r?.deviceId == null) return false;
        deviceId = r.deviceId;
        Save();
        return true;
    }

    /// <summary>Скачать новую версию и сверить SHA-256 с тем, что сообщил сайт. null — не вышло</summary>
    public async Task<string?> Download(Update u)
    {
        string dir = Path.Combine(Program.Home, "update");
        Directory.CreateDirectory(dir);
        string file = Path.Combine(dir, "F16Guard.exe");
        var bytes = await http.GetByteArrayAsync(u.url);
        string sum = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        if (sum != u.sha256.ToLowerInvariant()) return null;
        await File.WriteAllBytesAsync(file, bytes);
        return file;
    }

    /// <summary>Одна отметка. false — сайт недоступен (попробуем снова)</summary>
    public async Task<bool> Beat()
    {
        LoadOrCreateKey();
        if (deviceId == null && !await Register()) return false;
        string? payload = null, sig = null;
        if (nonce != null)
        {
            var p = new Payload(Probe.SteamId(), Probe.Cs2Running(), Version, Probe.LanAddresses(), Checks.Flags().Concat(Sweep.Flags()).Distinct().Take(20).ToList(), Pending, Sweep.Version);
            payload = JsonSerializer.Serialize(p, Json.Default.Payload);
            sig = Convert.ToBase64String(key!.SignData(Encoding.UTF8.GetBytes($"{nonce}.{payload}"), HashAlgorithmName.SHA256));
        }
        using var res = await http.PostAsJsonAsync("/api/guard/beat", new BeatIn(deviceId!, nonce, payload, sig), Json.Default.BeatIn);
        var r = await res.Content.ReadFromJsonAsync(Json.Default.BeatOut);
        if (res.StatusCode == HttpStatusCode.NotFound || r?.error == "device")
        {
            // устройство удалили на сайте — регистрируемся заново с тем же ключом
            deviceId = null;
            nonce = null;
            return await Register();
        }
        if (r == null) return false;
        nonce = r.nonce;
        if (payload != null && r.error == null)
        {
            // просьба дошла с подписанной отметкой
            if (Pending == "logout") Account = null;
            Pending = null;
            LoginCode = r.login;
            if (r.status != null) Account = r.account;
        }
        if (r.every is > 2 and < 120) Every = r.every.Value;
        if (r.status != null) Status = r.status;
        Ban = r.ban;
        Update = r.update;
        if (r.rules != null && r.error == null) Sweep.SetRules(r.rules);
        return true;
    }
}
