/**
 * Ник игрока на сайте. Основной — с FACEIT (решение владельца 25.11.2026): его нельзя менять каждый день, как в Steam,
 * поэтому игрока проще узнать и труднее выдать себя за другого. FACEIT не привязан — ник из Steam.
 * Ник из Steam хранится отдельно (players.steam_nickname): он виден в игре, по нему тоже ищут.
 */
export function displayNick(steam: string | null | undefined, faceit: string | null | undefined): string | null {
  return faceit?.trim() || steam?.trim() || null;
}

/*
 * Свой ник (решение владельца 03.12.2026): игрок задаёт его сам, Steam и FACEIT его не перезаписывают
 * (players.custom_nickname; за этим следит триггер в базе). Проверяется тестом scripts/test-nick.mts.
 */

/** Временный ник нового игрока до того, как он придумает свой: по хвосту SteamID, имя из Steam не берём */
export const tempNick = (steamId: string) => `Игрок ${steamId.slice(-6)}`;

export const NICK_MIN = 3;
export const NICK_MAX = 20;
/** как часто игрок может менять ник сам */
export const NICK_COOLDOWN_DAYS = 30;

// буквы, которые на экране не отличить: кириллица → латиница, цифры и «палочки» → одна буква
const LOOKALIKE: Record<string, string> = {
  а: "a", в: "b", е: "e", ё: "e", к: "k", м: "m", н: "h", о: "o", р: "p", с: "c", т: "t", у: "y", х: "x", і: "l",
  "0": "o", "1": "l", i: "l", "|": "l", "3": "e", "5": "s",
};

/** Ник в «сжатом» виде: два ника с одинаковым ключом игроки на глаз не различат */
export function nickKey(nick: string): string {
  return [...nick.normalize("NFKC").toLowerCase()]
    .filter((ch) => !/[\s_.\-]/.test(ch))
    .map((ch) => LOOKALIKE[ch] ?? ch)
    .join("");
}

// корни, по которым ник не принимается: мат и выдача себя за администрацию
const BANNED = ["хуй", "хуе", "хуя", "пизд", "ебат", "ебан", "ебал", "ебло", "бляд", "блят", "сука", "суки", "пидор", "пидар", "гандон", "мудак", "залуп", "шлюх", "fuck", "shit", "bitch", "nigg", "faggot", "cunt", "whore", "nazi", "hitler", "гитлер"];
const RESERVED = ["admin", "админ", "moder", "модер", "f16arena", "support", "поддержк"];

export type NickCheck = { ok: true; nick: string; key: string } | { ok: false; error: string };

/** Годится ли ник. Тексты ошибок — ключи перевода */
export function checkNick(raw: string, opts: { admin?: boolean } = {}): NickCheck {
  const nick = raw.normalize("NFKC").replace(/\s+/g, " ").trim();
  const length = [...nick].length;
  if (length < NICK_MIN) return { ok: false, error: "Ник слишком короткий — минимум 3 символа" };
  if (length > NICK_MAX) return { ok: false, error: "Ник слишком длинный — максимум 20 символов" };
  if (!/^[\p{L}\p{N} _.\-]+$/u.test(nick)) return { ok: false, error: "В нике можно буквы, цифры, пробел, точку, дефис и подчёркивание" };
  if ([...nick].filter((ch) => /[\p{L}\p{N}]/u.test(ch)).length < NICK_MIN) return { ok: false, error: "В нике должно быть хотя бы три буквы или цифры" };
  const flat = nick.toLowerCase().replace(/[\s_.\-]/g, "");
  if (BANNED.some((w) => flat.includes(w))) return { ok: false, error: "Такой ник нельзя — выберите другой" };
  if (!opts.admin && RESERVED.some((w) => flat.includes(w))) return { ok: false, error: "Такой ник нельзя — выберите другой" };
  return { ok: true, nick, key: nickKey(nick) };
}

/** Сколько дней осталось до следующей смены; 0 — можно менять */
export function nickCooldownLeft(changedAt: string | null | undefined, now = Date.now()): number {
  if (!changedAt) return 0;
  const left = NICK_COOLDOWN_DAYS * 86_400_000 - (now - Date.parse(changedAt));
  return left > 0 ? Math.ceil(left / 86_400_000) : 0;
}
