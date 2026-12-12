namespace F16Guard;

/// <summary>
/// Переменные F16GUARD_TEST*, F16GUARD_HOME и подобные — только для проверок на нашем стенде. В сборке для игроков
/// (без -p:Lab=1) их нет: иначе читер направил бы Guard проверять другой процесс вместо CS2 или подменил определение Steam
/// </summary>
internal static class LabMode
{
#if LAB
    public const bool On = true;
    public static string? Env(string name) => Environment.GetEnvironmentVariable(name);
#else
    public const bool On = false;
    public static string? Env(string name) => null;
#endif
}
