import "server-only";
import { cache } from "react";
import { db } from "./supabase";

/** Настройки, которые админ меняет на сайте. Значение из базы важнее переменной окружения. */
export const SETTINGS = {
  STEAM_API_KEY: { label: "Steam Web API key", secret: true, hint: "steamcommunity.com/dev/apikey — ники и аватары игроков" },
  FACEIT_API_KEY: { label: "FACEIT API key", secret: true, hint: "developers.faceit.com — Server side key, уровень и ELO" },
  TELEGRAM_BOT_TOKEN: { label: "Токен Telegram-бота", secret: true, hint: "@BotFather → бот → API Token. Бот подтверждает Telegram игроков и шлёт уведомления. После смены токена нажмите «Подключить бота» в разделе Telegram." },
  TELEGRAM_BOT_USERNAME: { label: "Имя Telegram-бота", secret: false, hint: "Без @, например f16_tournament_bot — для ссылки «Подтвердить Telegram»." },
  ANTHROPIC_API_KEY: { label: "Ключ Claude API (помощник в Telegram)", secret: true, hint: "console.anthropic.com → API Keys. Бот отвечает на вопросы игроков в темах чата, где админ написал /faq. Пусто — помощник выключен." },
  STT_API_KEY: {
    label: "Ключ OpenAI (ИИ-проверка мата и голосовых в Telegram)",
    secret: true,
    hint: "OpenAI: platform.openai.com → API keys, ключ sk-… — бот переводит голосовые и кружки в текст и проверяет через ИИ сообщения, которые обычный фильтр мата пропустил (намеренные опечатки, замены букв, оскорбления). Можно ключ Groq (gsk_…, бесплатно) — тогда только голосовые, без ИИ-проверки. Пусто — выключено.",
  },
  TG_PERSONA_GENERAL: {
    label: "Бот в чате: характер (общий)",
    secret: false,
    hint: "Как бот ведёт себя во всех темах, где включён /talk. Например: «меньше эмодзи, чаще зови в клуб, называй игроков по нику». Пусто — характер по умолчанию: свой парень из клуба, добрые подколы про игру.",
  },
  TG_PERSONA_BANTER: { label: "Бот в чате: тема «Общение»", secret: false, hint: "Дополнительные указания для «Общения». Например: «шути больше, раз в день спрашивай, кто сегодня в клуб». Пусто — по умолчанию." },
  TG_PERSONA_TEAMMATES: { label: "Бот в чате: тема «Поиск тиммейтов»", secret: false, hint: "Указания для «Поиска тиммейтов». Пусто — по умолчанию: сводит игроков, спрашивает роль и ELO." },
  TG_PERSONA_TOURNAMENTS: { label: "Бот в чате: тема «Турниры»", secret: false, hint: "Указания для «Турниров». Пусто — по умолчанию: строго по регламенту, без шуток." },
  SUPPORT_PLAYER_ID: { label: "Аккаунт поддержки", secret: false, hint: "id игрока-админа, которому приходят сообщения «Поддержка». Пусто — первый администратор сайта." },
  PLAYER_IP: {
    label: "IP сервера для игроков",
    secret: false,
    hint: "Адрес для игроков турниров и лобби, без порта. Для ПК в 192.168.100.* укажите адрес роутера с их стороны (например, 192.168.100.210). Пусто — автоматический выбор по типу сети.",
  },
  INTERNET_IP: {
    label: "IP для игроков из интернета",
    secret: false,
    hint: "Публичный адрес пересылки (VPS 185.113.132.3), без порта. Лобби с сетью «Интернет» и онлайн-турниры дают игрокам этот адрес, LAN-лобби и турниры в клубе — адрес выше. Пусто — интернет-лобби тоже получают адрес клуба.",
  },
  TEAMSPEAK_ADDRESS: {
    label: "Адрес сервера TeamSpeak",
    secret: false,
    hint: "Имя или IP сервера голосовой связи, без порта и без ts3server:// — например, f16-arena.kz. Показывается в комнате лобби, на странице матча, на главной и на странице «TeamSpeak». Пусто — блок голосовой связи скрыт.",
  },
  BACKUP_RETENTION_DAYS: {
    label: "Сколько дней хранить бэкапы раундов",
    secret: false,
    hint: "Агент удаляет на серверном ПК бэкапы раундов старше этого срока (файлы идущего матча не трогает). Пусто — 1 день.",
  },
  DEMO_RETENTION_DAYS: {
    label: "Сколько дней хранить демо",
    secret: false,
    hint: "Демо карт лежат на серверном ПК, игроки скачивают их со страницы матча. Старше этого срока агент удаляет. Пусто — 7 дней, максимум 365.",
  },
  ALLSTAR_API_KEY: { label: "Allstar: ключ сервера (хайлайты)", secret: true, hint: "developer.allstar.gg → Dashboard → Server API Key. Сайт отдаёт Allstar демо сыгранных карт, а тот делает клипы лучших моментов." },
  ALLSTAR_WEBHOOK_AUTH: { label: "Allstar: строка авторизации уведомлений", secret: true, hint: "Та же строка, что в кабинете Allstar в поле Webhook Auth. Адрес для поля Webhook URL: https://tournament.f16-arena.kz/api/allstar/webhook" },
  ALLSTAR_MODE: { label: "Allstar: какие клипы делать", secret: false, hint: "bp — каждому игроку его лучший момент (до 10 клипов с карты). potg — один лучший момент карты. Пусто — клипы не делаются." },
  OBSERVER_STEAM_IDS: {
    label: "SteamID observer-аккаунтов",
    secret: false,
    hint: "Через запятую. Эти аккаунты пускаются на сервер матча зрителями (ПК 801–803).",
  },
  MAX_PARALLEL_MATCHES: {
    label: "Турнирных матчей одновременно",
    secret: false,
    hint: "По местам в зале: 5×5 — мест / 10 (55 мест → 5). Автопилот не отправит на серверы больше матчей сразу, остальные ждут. Касается только турниров в клубе (LAN): у онлайн-турниров игроки дома, их матчи мест не занимают. Пусто — по числу серверов.",
  },
} as const;

export type SettingKey = keyof typeof SETTINGS;

const loadAll = cache(async () => {
  const { data } = await db().from("app_settings").select("key, value");
  return new Map((data ?? []).map((r) => [r.key, r.value as string]));
});

export async function getSetting(key: SettingKey): Promise<string | null> {
  try {
    const v = (await loadAll()).get(key);
    if (v) return v;
  } catch {
    // таблицы может ещё не быть — берём из окружения
  }
  return process.env[key] || null;
}

export async function getSettingsStatus() {
  const stored = await loadAll().catch(() => new Map<string, string>());
  return (Object.keys(SETTINGS) as SettingKey[]).map((key) => {
    const value = stored.get(key) ?? process.env[key] ?? "";
    return {
      key,
      ...SETTINGS[key],
      source: stored.has(key) ? ("site" as const) : process.env[key] ? ("env" as const) : null,
      preview: !value ? "" : SETTINGS[key].secret ? `••••${value.slice(-4)}` : value,
    };
  });
}

/** Адрес сервера TeamSpeak клуба для блока «Голосовая связь»; null — блок скрыт */
export async function getVoiceAddress(): Promise<string | null> {
  const v = ((await getSetting("TEAMSPEAK_ADDRESS")) ?? "").trim();
  return /^[a-z0-9.-]{1,253}$/i.test(v) ? v : null;
}

/** Сколько турнирных матчей может идти на серверах одновременно (места в зале). null — без ограничения */
export async function getMaxParallelMatches(): Promise<number | null> {
  const n = Number.parseInt((await getSetting("MAX_PARALLEL_MATCHES")) ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Олимпийка с отборочными: «сначала отборочные» — матчи следующих раундов не вызываются в зал и не уходят на серверы,
 * пока не сыграны все матчи первого раунда. Выключено — 1/8 идёт параллельно с отборочными на свободных местах.
 * Хранится в app_settings под ключом PLAYIN_FIRST:<id турнира> («1» — включено).
 */
export const playInFirstKey = (tournamentId: string) => `PLAYIN_FIRST:${tournamentId}`;

export async function getPlayInFirst(tournamentIds: string[]): Promise<Set<string>> {
  if (!tournamentIds.length) return new Set();
  const { data } = await db().from("app_settings").select("key, value").in("key", tournamentIds.map(playInFirstKey));
  return new Set((data ?? []).filter((r) => r.value === "1").map((r) => r.key.slice("PLAYIN_FIRST:".length)));
}

/**
 * Олимпийка «строго по раундам»: матч следующего раунда не вызывается в зал и не уходит на сервер, пока не сыграны
 * все матчи предыдущих раундов; финал — последним, после матча за 3-е место. app_settings ROUND_STRICT:<id турнира> «1».
 */
export const roundStrictKey = (tournamentId: string) => `ROUND_STRICT:${tournamentId}`;

export async function getRoundStrict(tournamentIds: string[]): Promise<Set<string>> {
  if (!tournamentIds.length) return new Set();
  const { data } = await db().from("app_settings").select("key, value").in("key", tournamentIds.map(roundStrictKey));
  return new Set((data ?? []).filter((r) => r.value === "1").map((r) => r.key.slice("ROUND_STRICT:".length)));
}

/** Библиотека карт Workshop: строки «name@id» (хранится в app_settings.WORKSHOP_MAPS как JSON) */
export async function getWorkshopMaps(): Promise<string[]> {
  try {
    const raw = (await loadAll()).get("WORKSHOP_MAPS");
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    return list.filter((x) => /^[^@\s]+@\d+$/.test(x));
  } catch {
    return [];
  }
}

/** Картинки карт: { "de_mirage": url, "aim_map@3070549948": url } (app_settings.MAP_IMAGES) */
export async function getMapImages(): Promise<Record<string, string>> {
  try {
    const raw = (await loadAll()).get("MAP_IMAGES");
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

/** Официальные карты, которые админ скрыл из выбора в турнирах (app_settings.MAPS_DISABLED) */
export async function getDisabledMaps(): Promise<string[]> {
  try {
    const raw = (await loadAll()).get("MAPS_DISABLED");
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

/** Виды скинов F16 — ключи совпадают с флагами WeaponPaints (Additional.<Key>Enabled) в агенте */
export const SKIN_PARTS = [
  { key: "skin", label: "Скины оружия", hint: "!skins — раскраски всего оружия" },
  { key: "knife", label: "Ножи", hint: "!knife — модель ножа" },
  { key: "glove", label: "Перчатки", hint: "!gloves" },
  { key: "agent", label: "Агенты", hint: "!agents — модели игроков; влияют на заметность" },
  { key: "music", label: "Музыка MVP", hint: "!music" },
  { key: "pins", label: "Значки", hint: "!pins — значок в таблице счёта" },
] as const;
export type SkinPart = (typeof SKIN_PARTS)[number]["key"];
export type SkinParts = Record<SkinPart, boolean>;

/** Разрешённые виды скинов (app_settings.SERVER_SKIN_PARTS, JSON). Нет записи — разрешено всё */
export async function getSkinParts(): Promise<SkinParts> {
  const all = Object.fromEntries(SKIN_PARTS.map((p) => [p.key, true])) as SkinParts;
  const { data } = await db().from("app_settings").select("value").eq("key", "SERVER_SKIN_PARTS").maybeSingle();
  try {
    const saved = data?.value ? (JSON.parse(data.value) as Partial<SkinParts>) : {};
    for (const p of SKIN_PARTS) if (typeof saved[p.key] === "boolean") all[p.key] = saved[p.key]!;
  } catch {}
  return all;
}

/**
 * Меню скинов: «text» — обычное (чат и центр экрана), «panorama» — окна F16 с мышью.
 * Окнам нужен клиентский аддон в Workshop (SERVER_UI_ADDON — его номер); без номера агент оставляет обычное меню.
 */
export async function getSkinsMenu(): Promise<{ mode: "text" | "panorama"; addon: string }> {
  const { data } = await db().from("app_settings").select("key, value").in("key", ["SERVER_SKINS_MENU", "SERVER_UI_ADDON"]);
  const v = new Map((data ?? []).map((r) => [r.key, r.value]));
  return { mode: v.get("SERVER_SKINS_MENU") === "panorama" ? "panorama" : "text", addon: /^\d+$/.test(v.get("SERVER_UI_ADDON") ?? "") ? v.get("SERVER_UI_ADDON")! : "" };
}

/** Скины F16 на игровых серверах (WeaponPaints): app_settings.SERVER_SKINS «1» — включены. Применяет агент */
export async function isServerSkins(): Promise<boolean> {
  const { data } = await db().from("app_settings").select("value").eq("key", "SERVER_SKINS").maybeSingle();
  return data?.value === "1";
}

/** Вход на игровые серверы для всех (наблюдатели, трансляция, тренировка). app_settings.SERVER_OPEN_JOIN «0» — только матч */
export async function isServerOpenJoin(): Promise<boolean> {
  const { data } = await db().from("app_settings").select("value").eq("key", "SERVER_OPEN_JOIN").maybeSingle();
  return data?.value !== "0";
}
