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
internal sealed record Update(string version, string sha256, string url, string? sig);
internal sealed record ProbeReq(long o, int l, string s);
internal sealed record BeatOut(string? nonce, int? every, string? status, string? ban, string? error, string? login, Account? account, Update? update, Rules? rules, ProbeReq? probe, string? shot, bool? gf, List<string>? req, bool? rekeyed = null);
/// <param name="mc">движение мыши от устройств с прошлой отметки</param><param name="mi">движение мыши, вставленное программами</param>
/// <param name="pr">ответ на проверку целостности Guard</param><param name="gf">суммы файлов игры</param>
internal sealed record SecState(bool sb, bool tpm, bool hvci, bool ts, bool dbg, bool dma = false);
/// <param name="bl">игра запущена от администратора: Guard не видит её модули и мышь — сайту «не вижу», а не «чисто»</param>
internal sealed record Payload(string? steam, bool cs2, string v, List<string> lan, List<string> flags, string? act, string? rv, long? mc, long? mi, string? pr, GameReport? gf, SecState? sec, bool? bl, string? sh = null, List<Artifact>? art = null, string? kt = null, string? nk = null, string? nks = null, List<int>? cp = null);
/// <param name="tpm">ключ в TPM (key — имя ключа в Microsoft Platform Crypto Provider), иначе key — закрытый ключ под DPAPI</param>
internal sealed record Saved(string deviceId, string key, bool tpm = false);

[JsonSerializable(typeof(RegisterIn))]
[JsonSerializable(typeof(RegisterOut))]
[JsonSerializable(typeof(BeatIn))]
[JsonSerializable(typeof(BeatOut))]
[JsonSerializable(typeof(Payload))]
[JsonSerializable(typeof(Saved))]
[JsonSerializable(typeof(Account))]
[JsonSerializable(typeof(Update))]
[JsonSerializable(typeof(Rules))]
[JsonSerializable(typeof(Artifact))]
[JsonSerializable(typeof(ProbeReq))]
[JsonSerializable(typeof(SecState))]
[JsonSerializable(typeof(GameReport))]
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
    public static readonly string Url = LabMode.Env("F16GUARD_URL") is { Length: > 0 } u ? u.TrimEnd('/') : "https://tournament.f16-arena.kz";
    public static readonly string Version = typeof(Site).Assembly.GetName().Version is { } v ? $"{v.Major}.{v.Minor}.{v.Build}" : "1.0.0";

    /// <summary>для снимков: отправка неспешная, ей нужно больше 10 секунд</summary>
    private readonly HttpClient slow = new() { Timeout = TimeSpan.FromSeconds(90), BaseAddress = new Uri(Url) };
    private readonly HttpClient http = new(new SocketsHttpHandler { AutomaticDecompression = DecompressionMethods.All }) { Timeout = TimeSpan.FromSeconds(10), BaseAddress = new Uri(Url) };
    private readonly string file = Path.Combine(Program.Home, "device.json");
    private ECDsa? key;
    /// <summary>ключ устройства в TPM: его нельзя скопировать на другой ПК (это не аттестация — сайт верит Guard на слово)</summary>
    private bool keyTpm;
    /// <summary>новый ключ в TPM, ждёт подтверждения сайта (замена ключа у того же устройства — вход в аккаунт не теряется)</summary>
    private ECDsa? pendingKey;
    private bool rekeyTried;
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
                if (s != null && s.tpm)
                {
                    // ключ в TPM; TPM сбросили или ПК другой — ключа нет, регистрируемся заново (нужен новый вход)
                    if (Tpm.Open(s.key) is { } t) { key = t; keyTpm = true; deviceId = s.deviceId; return; }
                    Program.Log("ключ в TPM не открылся — новое устройство");
                }
                else if (s != null)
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
        // новое устройство: сразу ключ в TPM, если он есть; нет — обычный ключ под DPAPI
        if (Tpm.Create(Tpm.Name) is { } nt) { key = nt; keyTpm = true; }
        else { key = ECDsa.Create(ECCurve.NamedCurves.nistP256); keyTpm = false; }
        deviceId = null;
    }

    /// <summary>Обычный ключ → ключ в TPM: просьба в отметке, подписанная старым ключом, и подпись вызова новым</summary>
    private (string nk, string nks)? RekeyOffer(string nonce)
    {
        if (keyTpm || rekeyTried || deviceId == null) return null;
        if (pendingKey == null)
        {
            if (!Probe.Security().Any(f => f.key == "tpm" && f.ok)) { rekeyTried = true; return null; }
            pendingKey = Tpm.Create(Tpm.Name);
            if (pendingKey == null) { rekeyTried = true; return null; }
        }
        try
        {
            return (Convert.ToBase64String(pendingKey.ExportSubjectPublicKeyInfo()), Convert.ToBase64String(pendingKey.SignData(Encoding.UTF8.GetBytes($"rekey.{nonce}"), HashAlgorithmName.SHA256)));
        }
        catch (Exception e)
        {
            Program.Log($"ключ в TPM: {e.GetType().Name}");
            Tpm.Delete(Tpm.Name);
            pendingKey = null;
            rekeyTried = true;
            return null;
        }
    }

    private void Save()
    {
        Directory.CreateDirectory(Program.Home);
        var saved = keyTpm ? new Saved(deviceId!, Tpm.Name, true) : new Saved(deviceId!, Convert.ToBase64String(Native.Dpapi(key!.ExportPkcs8PrivateKey(), true)));
        File.WriteAllText(file, JsonSerializer.Serialize(saved, Json.Default.Saved));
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

    /// <summary>
    /// Открытый ключ выпусков F16 Guard. Закрытый — только на ПК выпускающего (scripts/guard-sign.mjs), не на сайте:
    /// даже взломанный сайт не раздаст игрокам чужую программу под видом обновления.
    /// </summary>
    private const string ReleaseKey = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEQueR8ye5dhBjr0O7f5QvYT2uq3Bz8i5OrCZKeu+hKgubFn/cX9wxM8piWmYv9zgCBOwwg8R6TxMaozEQtvV/Bg==";

    /// <summary>Подпись выпуска «версия|SHA-256» сходится с зашитым ключом</summary>
    public static bool ReleaseSigned(Update u)
    {
        if (string.IsNullOrEmpty(u.sig)) return false;
        try
        {
            using var k = ECDsa.Create();
            k.ImportSubjectPublicKeyInfo(Convert.FromBase64String(ReleaseKey), out _);
            return k.VerifyData(Encoding.UTF8.GetBytes($"{u.version}|{u.sha256.ToLowerInvariant()}"), Convert.FromBase64String(u.sig), HashAlgorithmName.SHA256);
        }
        catch { return false; }
    }

    /// <summary>Скачать новую версию: подпись выпуска нашим ключом и SHA-256 файла. null — не вышло или не наше</summary>
    public async Task<string?> Download(Update u)
    {
        if (!ReleaseSigned(u)) return null;
        string dir = Path.Combine(Program.Home, "update");
        Directory.CreateDirectory(dir);
        string file = Path.Combine(dir, "F16Guard.exe");
        var bytes = await slow.GetByteArrayAsync(u.url); // несколько МБ в медленном клубе — больше 10 секунд
        string sum = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        if (sum != u.sha256.ToLowerInvariant()) return null;
        await File.WriteAllBytesAsync(file, bytes);
        return file;
    }

    private string? probeAnswer;
    private static int shotBusy;

    /// <summary>Защита Windows для сайта: Secure Boot, TPM 2.0, «Целостность памяти», тестовая подпись и отладка ядра</summary>
    private static SecState Sec()
    {
        var f = Probe.Security();
        var ci = Probe.CodeIntegrity();
        bool On(string k) => f.FirstOrDefault(x => x.key == k)?.ok ?? false;
        return new SecState(On("sb"), On("tpm"), On("hvci"), ci.testSign, ci.debug, On("dma"));
    }

    /// <summary>
    /// Проверка, что Guard не подменён: сайт называет случайный кусок файла Guard и соль, Guard отвечает SHA-256(соль + кусок)
    /// следующей подписанной отметкой. Сайт считает то же по своему файлу этой версии — переделанный Guard ответит иначе.
    /// </summary>
    public static string? Answer(ProbeReq p)
    {
        try
        {
            using var f = new FileStream(Environment.ProcessPath!, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            if (p.o < 0 || p.l <= 0 || p.l > 1 << 20 || p.o + p.l > f.Length) return "range";
            var buf = new byte[p.l];
            f.Position = p.o;
            f.ReadExactly(buf);
            using var h = IncrementalHash.CreateHash(HashAlgorithmName.SHA256);
            h.AppendData(Encoding.UTF8.GetBytes(p.s));
            h.AppendData(buf);
            return Convert.ToHexString(h.GetHashAndReset()).ToLowerInvariant();
        }
        catch { return null; }
    }

    /// <summary>Снимок окна игры по просьбе сайта: подписан ключом устройства вместе с одноразовым токеном</summary>
    private async Task SendShot(string token)
    {
        try
        {
            byte[]? png = Shot.Capture();
            using var req = new HttpRequestMessage(HttpMethod.Post, "/api/guard/shot");
            req.Headers.Add("x-device", deviceId);
            req.Headers.Add("x-token", token);
            if (png == null)
            {
                req.Headers.Add("x-none", "1"); // игра не на переднем плане — снимать нечего
                req.Headers.Add("x-sig", Convert.ToBase64String(key!.SignData(Encoding.UTF8.GetBytes($"{token}.none"), HashAlgorithmName.SHA256)));
                req.Content = new ByteArrayContent([]);
            }
            else
            {
                string sum = Convert.ToHexString(SHA256.HashData(png)).ToLowerInvariant();
                req.Headers.Add("x-sig", Convert.ToBase64String(key!.SignData(Encoding.UTF8.GetBytes($"{token}.{sum}"), HashAlgorithmName.SHA256)));
                req.Content = new SlowContent(png);
                req.Content.Headers.ContentType = new("image/jpeg");
            }
            using var res = await slow.SendAsync(req);
            Program.Log($"снимок: {(png == null ? "игра не на переднем плане" : $"{png.Length / 1024} КБ")}, сайт {(int)res.StatusCode}");
        }
        catch (Exception e) { Program.Log($"снимок: {e.GetType().Name}"); }
    }

    /// <summary>Одна отметка. false — сайт недоступен (попробуем снова)</summary>
    public async Task<bool> Beat()
    {
        LoadOrCreateKey();
        if (deviceId == null && !await Register()) return false;
        string? payload = null, sig = null, sentAct = Pending;
        if (nonce != null)
        {
            var (mc, mi) = Input.Listening ? Input.Take() : (0L, 0L);
            int? gp = Checks.GamePid();
            bool blind = gp != null && Checks.GameBlind(gp.Value);
            if (Program.Debug && Input.Listening) Program.Log($"мышь: устройства {mc}, программы {mi}");
            var gf = GameFiles.Take();
            var offer = RekeyOffer(nonce);
            var p = new Payload(Probe.SteamId(), Probe.Cs2Running(), Version, Probe.LanAddresses(), Checks.Flags().Concat(Sweep.Flags()).Distinct().Take(20).ToList(), sentAct, Sweep.Version,
                Input.Listening && !blind ? mc : null, Input.Listening && !blind ? mi : null, probeAnswer, gf, Sec(), blind ? true : null, Probe.SteamHow is { Length: > 0 } h ? h[..Math.Min(h.Length, 200)] : null, Artifacts.Take(),
                keyTpm ? "tpm" : "soft", offer?.nk, offer?.nks, Probe.Cs2Ports());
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
            // сбрасываем только отправленную просьбу: если «Войти» нажали, пока отметка была в полёте, — новая останется
            if (sentAct == "logout") Account = null;
            if (Pending == sentAct) Pending = null;
            LoginCode = r.login;
            if (r.status != null) Account = r.account;
            // ответ на проверку целостности дошёл с этой отметкой — больше не шлём (не дошёл — пошлём снова)
            if (payload.Contains("\"pr\":")) probeAnswer = null;
        }
        // сайт принял ключ из TPM — дальше подписываем им; не принял (старая версия сайта) — до следующего запуска не просим
        if (pendingKey != null && payload != null && payload.Contains("\"nk\":\"") && r.error == null)
        {
            if (r.rekeyed == true)
            {
                key = pendingKey;
                keyTpm = true;
                Save();
                Program.Log("ключ устройства перенесён в TPM");
            }
            else Tpm.Delete(Tpm.Name);
            pendingKey = null;
            rekeyTried = true;
        }
        if (r.every is > 2 and < 120) Every = r.every.Value;
        if (r.status != null) Status = r.status;
        Ban = r.ban;
        Update = r.update;
        if (r.rules != null && r.error == null) Sweep.SetRules(r.rules);
        if (r.probe != null) probeAnswer = Answer(r.probe);
        if (r.gf == true) GameFiles.Resend();
        if (r.error == null) Probe.Required = (r.req ?? []).ToArray();
        // снимок — скрытно и без нагрузки: свой поток с самым низким приоритетом (фоновый режим Windows: и процессор, и диск)
        // один снимок за раз: пока предыдущий отправляется (до ~15 с), новые просьбы не плодят потоки и копии
        if (r.shot is { Length: > 0 } token && Interlocked.CompareExchange(ref shotBusy, 1, 0) == 0)
            new Thread(() =>
            {
                Native.BackgroundThread(true);
                try { SendShot(token).GetAwaiter().GetResult(); } finally { Native.BackgroundThread(false); Interlocked.Exchange(ref shotBusy, 0); }
            }) { IsBackground = true, Priority = ThreadPriority.Lowest, Name = "shot" }.Start();
        return true;
    }
}

/// <summary>
/// Отправка снимка без влияния на пинг: кусками по 16 КБ, не быстрее ~250 КБ/с (снимок 1–1,5 МБ уходит за 4–6 секунд).
/// </summary>
internal sealed class SlowContent(byte[] data) : HttpContent
{
    protected override async Task SerializeToStreamAsync(Stream stream, System.Net.TransportContext? context)
    {
        const int chunk = 16 * 1024;
        for (int at = 0; at < data.Length; at += chunk)
        {
            await stream.WriteAsync(data.AsMemory(at, Math.Min(chunk, data.Length - at)));
            await Task.Delay(64);
        }
    }

    protected override bool TryComputeLength(out long length)
    {
        length = data.Length;
        return true;
    }
}
