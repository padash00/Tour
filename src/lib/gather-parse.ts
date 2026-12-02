import type { Level } from "./gather-core";

/*
 * Разбор сообщений организатора боту: шапка нового сбора и строка «ник уровень». Чистые функции — проверяются
 * тестом scripts/test-gather.mts.
 */

/** Взнос: «5000», «5 000 тг», «5000₸». null — строка не про деньги */
function feeOf(line: string): number | null {
  const m = /^(\d[\d\s.,]*)\s*(?:тг|тенге|₸|kzt|т)?\.?$/i.exec(line.trim());
  if (!m) return null;
  const digits = m[1].replace(/\D/g, "");
  // «19.00» и «19,30» — это время, а не взнос
  if (/^\d{1,2}[.,:]\d{2}$/.test(line.trim())) return null;
  return digits.length >= 3 && digits.length <= 7 ? Number(digits) : null;
}

/**
 * Шапка сбора, как её пишут руками: первая строка — название, дальше в любом порядке время, взнос («5000»),
 * размер («по 4») и куда платить. Всё, кроме названия, необязательно.
 */
export function parseNewGather(body: string) {
  const lines = body
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const out = { title: lines[0] ?? "", starts_text: "", fee: 0, pay_note: "", per_level: 8 };
  let feeSeen = false;
  let timeSeen = false;
  const note: string[] = [];
  for (const raw of lines.slice(1)) {
    const size = /^по\s*(\d{1,2})(?:\s|$)/i.exec(raw);
    if (size) {
      out.per_level = Number(size[1]);
      continue;
    }
    const fee = feeSeen ? null : feeOf(raw.replace(/^взнос\s*:?\s*/i, ""));
    if (fee !== null) {
      out.fee = fee;
      feeSeen = true;
      continue;
    }
    const line = raw.replace(/^время\s*:?\s*/i, "");
    if (!timeSeen && !/^(каспи|kaspi|куда)/i.test(raw)) {
      out.starts_text = line;
      timeSeen = true;
      continue;
    }
    note.push(raw);
  }
  out.pay_note = note.join(" ");
  return out;
}

// уровень пишут и латиницей, и похожими русскими буквами: «А», «В», «С»
const LEVEL_WORDS: Record<string, Level> = { c: "C", с: "C", b: "B", в: "B", a: "A", а: "A", s: "S", cap: "cap", кап: "cap", капитан: "cap" };

/** «Kenesky A», «[A] Kenesky», «Kenesky кап» → ник и уровень */
export function parseManual(text: string): { name: string; level: Level } | null {
  const parts = text.replace(/[[\]]/g, " ").trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2) return null;
  const last = LEVEL_WORDS[parts[parts.length - 1].toLowerCase()];
  if (last) return { name: parts.slice(0, -1).join(" "), level: last };
  const first = LEVEL_WORDS[parts[0].toLowerCase()];
  if (first) return { name: parts.slice(1).join(" "), level: first };
  return null;
}
