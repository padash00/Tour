namespace F16Guard;

/// <summary>
/// Проверки ПК. Первый этап: пусто — Guard только подтверждает, что запущен на этом ПК под этим Steam.
/// Следующие этапы: процессы и модули CS2, доступ к памяти игры, оверлеи, сеть, файлы. Каждая находка — флаг в отметке.
/// </summary>
internal static class Checks
{
    public static List<string> Flags() => new();
}
