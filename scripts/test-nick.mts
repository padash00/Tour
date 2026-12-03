// Правила своего ника (чистые функции). npx tsx scripts/test-nick.mts
import { checkNick, displayNick, nickCooldownLeft, nickKey } from "../src/lib/nick";

let failed = 0;
const ok = (name: string, cond: unknown) => {
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
};
const good = (s: string) => checkNick(s).ok;

ok("обычный ник проходит", good("ALTX_F4"));
ok("кириллица и казахские буквы проходят", good("Қайрат Батыр"));
ok("пробелы по краям и двойные убираются", (() => { const r = checkNick("  Tas   Zhurek "); return r.ok && r.nick === "Tas Zhurek"; })());
ok("короче трёх символов — нет", !good("ab"));
ok("длиннее двадцати — нет", !good("a".repeat(21)));
ok("ровно двадцать — да", good("a".repeat(20)));
ok("значки и смайлы — нет", !good("pro★player") && !good("nick😀"));
ok("кавычки и точка с запятой — нет (ник уходит в консоль сервера)", !good('a";quit') && !good("a;b;c"));
ok("одни знаки — нет", !good("_-_-_"));
ok("мат — нет, в том числе через разделители", !good("x_fuck_x") && !good("су.ка123"));
ok("выдача себя за администрацию — нет, админу можно", !good("F16 Admin") && checkNick("F16 Admin", { admin: true }).ok);

ok("ключ: регистр и разделители не важны", nickKey("ALTX_F4") === nickKey("altx f4") && nickKey("a.b-c") === nickKey("abc"));
ok("ключ: l, I и 1 — одно и то же", nickKey("Illl1") === nickKey("lIlIl"));
ok("ключ: кириллица, похожая на латиницу", nickKey("Сокол") !== nickKey("Sokol") && nickKey("сор") === nickKey("cop"));
ok("ключ: O и 0", nickKey("PRO0") === nickKey("proo"));
ok("ключ: разные ники различаются", nickKey("Tiger") !== nickKey("Tigar"));

const day = 86_400_000;
const now = Date.parse("2026-12-03T12:00:00Z");
ok("ник ещё не меняли — можно", nickCooldownLeft(null, now) === 0);
ok("сменили вчера — осталось 29 дней", nickCooldownLeft(new Date(now - day).toISOString(), now) === 29);
ok("прошло 30 дней — можно", nickCooldownLeft(new Date(now - 30 * day).toISOString(), now) === 0);
ok("прежнее правило живо: FACEIT, иначе Steam", displayNick("steam", "faceit") === "faceit" && displayNick("steam", " ") === "steam");

console.log(failed ? `\nПровалено: ${failed}` : "\nВсе проверки пройдены");
process.exit(failed ? 1 : 0);
