/*
 * «Сбор» — запись на микс (40-ка) кнопкой в Telegram. Чистая логика без базы: уровни, кто в основе и кто в резерве,
 * текст поста. Проверяется scripts/test-gather.mts.
 */

/** Уровни в том порядке, в каком организаторы ведут список: от C к капитанам */
export const LEVELS = ["C", "B", "A", "S", "cap"] as const;
export type Level = (typeof LEVELS)[number];
export const isLevel = (v: unknown): v is Level => typeof v === "string" && (LEVELS as readonly string[]).includes(v);
export const levelTitle = (l: Level) => (l === "cap" ? "Капитан" : `Уровень ${l}`);

export type GatherInfo = {
  id: number;
  title: string;
  starts_text: string;
  organizer: string;
  fee: number;
  pay_note: string;
  per_level: number;
  status: "open" | "locked" | "closed";
};

export type Entry = {
  id: number;
  tg_user_id: number | null;
  tg_name: string;
  player_id: string | null;
  /** ник на платформе (если привязан) */
  nickname: string | null;
  level: Level | null;
  confirmed: boolean;
  paid: boolean;
  sort_at: string;
};

export const entryName = (e: Pick<Entry, "nickname" | "tg_name">) => e.nickname || e.tg_name || "игрок";

export type Layout = {
  /** основа по уровням: ровно per_level мест, пустое место — null */
  main: Record<Level, (Entry | null)[]>;
  reserve: Record<Level, Entry[]>;
  /** новички без уровня — ждут решения организатора */
  unsorted: Entry[];
  filled: number;
  total: number;
};

const bySort = (a: Entry, b: Entry) => a.sort_at.localeCompare(b.sort_at) || a.id - b.id;

/** Кто в основе, кто в резерве: внутри уровня первые per_level по очереди — основа */
export function layoutOf(perLevel: number, entries: Entry[]): Layout {
  const main = {} as Layout["main"];
  const reserve = {} as Layout["reserve"];
  let filled = 0;
  for (const l of LEVELS) {
    const list = entries.filter((e) => e.level === l).sort(bySort);
    const top = list.slice(0, perLevel);
    filled += top.length;
    main[l] = [...top, ...Array<null>(perLevel - top.length).fill(null)];
    reserve[l] = list.slice(perLevel);
  }
  return { main, reserve, unsorted: entries.filter((e) => !e.level).sort(bySort), filled, total: perLevel * LEVELS.length };
}

/** Где игрок в списке: место в основе (сквозной номер), резерв или «без уровня» */
export function placeOf(layout: Layout, entryId: number): { kind: "main"; n: number; level: Level } | { kind: "reserve"; n: number; level: Level } | { kind: "unsorted" } | null {
  let n = 0;
  for (const l of LEVELS) {
    for (const e of layout.main[l]) {
      n++;
      if (e?.id === entryId) return { kind: "main", n, level: l };
    }
  }
  for (const l of LEVELS) {
    const i = layout.reserve[l].findIndex((e) => e.id === entryId);
    if (i >= 0) return { kind: "reserve", n: i + 1, level: l };
  }
  return layout.unsorted.some((e) => e.id === entryId) ? { kind: "unsorted" } : null;
}

/** Кто поднялся из резерва в основу между двумя состояниями списка */
export function promoted(before: Layout, after: Layout): Entry[] {
  const was = new Set(LEVELS.flatMap((l) => before.reserve[l].map((e) => e.id)));
  return LEVELS.flatMap((l) => after.main[l].filter((e): e is Entry => !!e && was.has(e.id)));
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const marks = (e: Entry) => `${e.paid ? " ✅" : e.confirmed ? " ☑️" : ""}${e.player_id ? "" : " ❔"}`;

/** Текст поста (HTML Telegram) — тот же вид, что вели руками: номер, уровень, ник, галочки */
export function renderPost(g: GatherInfo, entries: Entry[]): string {
  const lay = layoutOf(g.per_level, entries);
  const lines: string[] = [`<b>${esc(g.title)}</b>`];
  if (g.starts_text) lines.push(`Время: ${esc(g.starts_text)}`);
  lines.push("", `Организатор: ${esc(g.organizer)}`);
  if (g.fee > 0) lines.push(`Взнос: ${g.fee.toLocaleString("ru-RU")} тг`);
  if (g.pay_note) lines.push(esc(g.pay_note));
  lines.push("");
  let n = 0;
  for (const l of LEVELS) {
    for (const e of lay.main[l]) {
      n++;
      lines.push(`${n}. [${l}] ${e ? `${esc(entryName(e))}${marks(e)}` : ""}`.trimEnd());
    }
  }
  const reserve = LEVELS.flatMap((l) => lay.reserve[l].map((e) => `[${l}] ${esc(entryName(e))}${marks(e)}`));
  if (reserve.length) lines.push("", "<b>Резерв</b>", ...reserve);
  if (lay.unsorted.length) lines.push("", "<b>Без уровня</b> — организатор определит", ...lay.unsorted.map((e) => `• ${esc(entryName(e))}${marks(e)}`));
  lines.push("", `Записано: ${lay.filled} из ${lay.total}`);
  lines.push("☑️ точно играет · ✅ взнос оплачен · ❔ профиль не привязан");
  if (g.status === "locked") lines.push("", "🔒 Запись закрыта");
  if (g.status === "closed") lines.push("", "Сбор завершён");
  return lines.join("\n");
}
