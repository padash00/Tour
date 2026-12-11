// «Быстрая игра» без базы: FP, калибровка, уход из матча, рамка поиска, десятка из очереди, деление на команды, баны.
// Запуск: npx tsx scripts/test-quick.mts
import { banOrder, CALIBRATION_GAMES, pairKey, pickTen, searchWindow, settle, softReset, splitTeams, startFp, tierOf, type QueueEntry } from "../src/lib/quick-core";

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✓" : "✕"} ${what}`);
  if (!ok) failed++;
};

// старт и тиры
check(startFp(null) === 1000, "без FACEIT — 1000");
check(startFp(2000) === 1500, "FACEIT 2000 → 1500");
check(startFp(5000) === 2000 && startFp(100) === 600, "старт ограничен 600..2000");
check(tierOf(1700) === "S" && tierOf(1699) === "A" && tierOf(1350) === "A" && tierOf(1000) === "B" && tierOf(999) === "C", "тиры S/A/B/C");

// рамка
check(searchWindow(0) === 150 && searchWindow(119) === 150 && searchWindow(120) === 300 && searchWindow(299) === 300 && searchWindow(300) === Infinity, "рамка ±150 → ±300 → любой");

// пересчёт: равные команды, после калибровки
const even = (games: number, extra: Partial<{ left: string; rating: number }> = {}) =>
  Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, fp: 1400, games, team: (i < 5 ? 1 : 2) as 1 | 2, rating: extra.rating ?? 1, left: extra.left === `p${i}` }));
let r = settle(even(20), 1);
check(r.slice(0, 5).every((x) => x.delta === 16) && r.slice(5).every((x) => x.delta === -16), "равные команды: +16 / −16 всем поровну");
check(r.every((x) => x.reason !== "leave"), "без ушедших");

// андердог
const under = [...Array.from({ length: 5 }, (_, i) => ({ id: `a${i}`, fp: 1200, games: 20, team: 1 as const })), ...Array.from({ length: 5 }, (_, i) => ({ id: `b${i}`, fp: 1500, games: 20, team: 2 as const }))];
const upset = settle(under, 1)[0].delta;
const favWin = settle(under, 2)[5].delta;
check(upset > 16 && favWin < 16 && upset > favWin, `победа над сильными даёт больше (${upset} против ${favWin})`);

// ушёл из матча
r = settle(even(20, { left: "p0" }), 2);
check(r[0].delta === -32 && r[0].reason === "leave", "ушёл и команда проиграла — вдвое (−32)");
check(r.slice(1, 5).every((x) => x.delta === -16), "остальные проигравшие — как обычно");
r = settle(even(20, { left: "p0" }), 1);
check(r[0].delta === 0 && r.slice(1, 5).every((x) => x.delta === 16), "ушёл, а команда выиграла — ему 0, остальным +16");

// калибровка: крупнее и с личной игрой
r = settle(even(3, { rating: 1.3 }), 1);
check(r[0].delta === 30 + 12 && !r[0].calibrated && r[0].games === 4, `калибровка: 60×0.5 + личная игра (${r[0].delta})`);
r = settle(even(3, { rating: 2.5 }), 2);
check(r[0].delta === -30 + 15, "личная игра в калибровке не больше ±15");
r = settle(even(CALIBRATION_GAMES - 1), 1);
check(r[0].calibrated && r[0].games === CALIBRATION_GAMES, "десятая игра закрывает калибровку");
check(settle(even(20, { rating: 2 }), 1)[0].delta === 16, "после калибровки личная игра не считается");
check(softReset(1700) === 1595 && softReset(1000) === 1105, "мягкий сброс сезона на 30% к середине");

// очередь
const now = 1_000_000;
const q = (id: string, fp: number, agoSec: number, newbie = false): QueueEntry => ({ id, fp, since: now - agoSec * 1000, newbie });
const close = Array.from({ length: 10 }, (_, i) => q(`c${i}`, 1400 + i * 10, 30));
check(pickTen(close.slice(0, 9), now) === null, "девять — не игра");
check(pickTen(close, now)?.length === 10, "десять близких — игра");
const spread = Array.from({ length: 10 }, (_, i) => q(`s${i}`, 1000 + i * 60, 30));
check(pickTen(spread, now) === null, "разброс 540 при свежем поиске — ждём");
check(pickTen(spread.map((x) => ({ ...x, since: now - 400_000 })), now)?.length === 10, "через 5 минут — любой");
const mixed = [...Array.from({ length: 9 }, (_, i) => q(`m${i}`, 1720 + i, 400)), q("new", 1000, 400, true)];
check(pickTen(mixed, now) === null, "новичок с тиром S в одну игру не попадает");
check(pickTen([...mixed, q("x", 1730, 10)], now)?.every((p) => !p.newbie) === true, "без новичка тир S играет");

// деление
const ten = [1800, 1650, 1600, 1550, 1500, 1450, 1400, 1350, 1300, 1200].map((fp, i) => ({ id: `t${i}`, fp }));
const sp = splitTeams(ten);
check(sp.team1.length === 5 && sp.team2.length === 5, "пять на пять");
check(sp.team1.some((p) => p.id === "t0") && sp.team2.some((p) => p.id === "t1"), "двое сильнейших — в разных командах");
check(Math.abs(sp.avg1 - sp.avg2) <= 20, `средние близки (${sp.avg1} / ${sp.avg2})`);
const pairs = new Set(sp.team1.slice(1).flatMap((a, i, t) => t.slice(i + 1).map((b) => pairKey(a.id, b.id))));
const sp2 = splitTeams(ten, pairs);
const repeated = sp2.team1.flatMap((a, i, t) => t.slice(i + 1).filter((b) => pairs.has(pairKey(a.id, b.id)))).length;
check(repeated < 6, `недавние напарники по возможности врозь (повторов ${repeated})`);

// баны
check(banOrder(7, 2).join("") === "212121", "BO1 из 7 карт: 6 банов по очереди");

if (failed) {
  console.log(`\n${failed} проверок не прошли`);
  process.exit(1);
}
console.log("\nвсё верно");
