// «Сбор»: кто в основе и кто в резерве, подъём из резерва, текст поста.
// Запуск: npx tsx scripts/test-gather.mts
import { LEVELS, layoutOf, placeOf, promoted, renderPost, type Entry, type GatherInfo } from "../src/lib/gather-core";
import { parseManual, parseNewGather } from "../src/lib/gather-parse";

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✓" : "✕"} ${what}`);
  if (!ok) failed++;
};
let seq = 0;
const e = (level: Entry["level"], name: string, extra: Partial<Entry> = {}): Entry => {
  seq++;
  return { id: seq, tg_user_id: seq, tg_name: name, player_id: `p${seq}`, nickname: name, level, confirmed: false, paid: false, sort_at: new Date(1_700_000_000_000 + seq * 1000).toISOString(), ...extra };
};
const info: GatherInfo = { id: 1, title: "Свободная 40-ка <четверг>", starts_text: "19:00", organizer: "Олжас", fee: 2000, pay_note: "Каспи, ник в комментарии", per_level: 2, status: "open" };

const a1 = e("A", "a1");
const a2 = e("A", "a2");
const a3 = e("A", "a3");
const a4 = e("A", "a4");
const c1 = e("C", "c1", { confirmed: true });
const s1 = e("S", "s1", { paid: true, confirmed: true });
const nov = e(null, "Новичок", { player_id: null, nickname: null });
const all = [a1, a2, a3, a4, c1, s1, nov];
const lay = layoutOf(2, all);
check(lay.total === 10 && lay.filled === 4, "мест 10, занято 4 (резерв и новички не в счёт)");
check(lay.main.A.map((x) => x?.id).join() === `${a1.id},${a2.id}`, "основа уровня — первые по очереди");
check(lay.reserve.A.map((x) => x.id).join() === `${a3.id},${a4.id}`, "лишние уходят в резерв своего уровня");
check(lay.main.C.length === 2 && lay.main.C[1] === null, "пустые места остаются в списке");
check(lay.unsorted.length === 1, "игрок без уровня — отдельно");
const p = placeOf(lay, a2.id);
check(p?.kind === "main" && p.n === 6, "сквозной номер: C1 C2 B3 B4 A5 A6");
const r = placeOf(lay, a4.id);
check(r?.kind === "reserve" && r.n === 2, "место в резерве");
check(placeOf(lay, nov.id)?.kind === "unsorted", "новичок без места");

const after = layoutOf(2, all.filter((x) => x.id !== a1.id));
check(promoted(lay, after).map((x) => x.id).join() === String(a3.id), "ушёл игрок основы — поднимается первый из резерва");
check(promoted(lay, layoutOf(2, all.filter((x) => x.id !== a4.id))).length === 0, "ушёл резервный — никто не поднимается");
const moved = layoutOf(2, all.map((x) => (x.id === a4.id ? { ...x, sort_at: new Date(0).toISOString() } : x)));
check(moved.main.A[0]?.id === a4.id && moved.reserve.A.some((x) => x.id === a2.id), "«в основу»: встаёт первым, последний из основы — в резерв");

const post = renderPost(info, all);
check(post.includes("&lt;четверг&gt;"), "название экранируется");
check(post.includes("1. [C] c1 ☑️"), "серая галочка — точно играет");
check(post.includes("7. [S] s1 ✅"), "зелёная галочка — оплатил");
check(post.includes("2. [C]\n"), "свободное место — номер и уровень без ника");
check(post.includes("<b>Резерв</b>\n[A] a3\n[A] a4"), "резерв по уровням");
check(post.includes("• Новичок ❔"), "непривязанный помечен");
check(post.includes("Записано: 4 из 10"), "счётчик");
check(renderPost({ ...info, per_level: 8 }, []).length < 1500 && LEVELS.length === 5, "пустой пост на 40 мест короткий");
const long = Array.from({ length: 60 }, (_, i) => e(LEVELS[i % 5], `Очень_длинный_ник_игрока_${i}`, { paid: true }));
check(renderPost({ ...info, per_level: 8 }, long).length < 4096, "полный список с резервом влезает в сообщение Telegram");

// шапка сбора одним сообщением боту
const g1 = parseNewGather("Свободная 40ка четверг\n19:00\n5000\nКаспи 8 700 000 00 00, в комментарии ник");
check(g1.title === "Свободная 40ка четверг" && g1.starts_text === "19:00" && g1.fee === 5000 && g1.per_level === 8, "шапка: название, время, взнос, 40 мест");
check(g1.pay_note.startsWith("Каспи 8 700"), "номер Каспи не принят за взнос");
const g2 = parseNewGather("Проба\nпо 2");
check(g2.per_level === 2 && g2.fee === 0 && g2.starts_text === "", "только название и размер");
const g3 = parseNewGather("Микс\nВзнос: 5 000 тг\nВремя: четверг 19.00\nКаспи Олжас");
check(g3.fee === 5000 && g3.starts_text === "четверг 19.00" && g3.pay_note === "Каспи Олжас", "порядок строк любой, подписи «Взнос:» и «Время:» понятны");
check(parseNewGather("Микс\n19.00").fee === 0, "«19.00» — время, а не взнос");
check(parseManual("Kenesky A")?.level === "A" && parseManual("[кап] Big Boss")?.name === "Big Boss", "вписать: ник и уровень в любом порядке");
check(parseManual("Вася С")?.level === "C" && parseManual("Вася") === null, "русская «С» — уровень C; без уровня — переспрос");

if (failed) {
  console.error(`\n${failed} проверок не прошло`);
  process.exit(1);
}
console.log("\nВсё в порядке");
