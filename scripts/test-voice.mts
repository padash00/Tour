// Голосовая связь без базы: ссылка привязки (подпись, срок) и комнаты команд по лобби.
// Запуск: npx tsx --conditions=react-server scripts/test-voice.mts
import { isTsUid, matchJoins, namedCaptains, tsNick, readVoiceToken, roomName, roomsOf, voiceToken } from "../src/lib/voice";

let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? "✓" : "✕"} ${what}`);
  if (!ok) failed++;
};

const UID = "qRVW2tX5c1PmBGLk0v0aJ3X6m9E=";
check(isTsUid(UID) && !isTsUid("короткий") && !isTsUid(""), "идентификатор TeamSpeak: base64, не короче 20 знаков");

// ссылка привязки
const token = voiceToken(UID)!;
check(readVoiceToken(token)?.uid === UID, "ссылка читается обратно: тот же идентификатор");
check(`[URL]https://tournament.f16-arena.kz/v/${token}[/URL]`.length <= 100, "ссылка с разметкой помещается во всплывающее предупреждение TeamSpeak (100 знаков)");
check(readVoiceToken(token.slice(0, -2) + (token.endsWith("AA") ? "BB" : "AA")) === null, "чужая подпись — ссылка не принимается");
const other = voiceToken("AAAAAAAAAAAAAAAAAAAAAAAAAAA=")!;
check(readVoiceToken(other.slice(0, 32) + token.slice(32)) === null, "подмена идентификатора при старой подписи — не принимается");
check(readVoiceToken("") === null && readVoiceToken(null) === null && readVoiceToken(token.slice(0, 30)) === null, "пустая и обрезанная ссылка — не принимается");
check(voiceToken("короткий") === null && voiceToken("AAAA") === null, "идентификатор не того вида — ссылка не выдаётся");
const realNow = Date.now;
Date.now = () => realNow() + 11 * 60_000;
check(readVoiceToken(token) === null, "через 11 минут ссылка устарела");
Date.now = realNow;

// названия каналов
check(roomName("Бомжи", "CCJTG5") === "Бомжи · CCJTG5", "название комнаты: команда и код лобби");
check(roomName("Очень длинное название команды для проверки обрезки", "CCJTG5").length <= 40, "название канала не длиннее 40 знаков");

// комнаты: обычное лобби на две команды
const settings = (players: number, cup_of: unknown = null) => ({ players, cup_of }) as never;
const lobby = { id: "L1", code: "AAAAAA", settings: settings(10), team1_name: "Ёбыри", team2_name: "Бомжи", bracket: null };
const members = [
  { lobby_id: "L1", player_id: "p1", slot: "team1" },
  { lobby_id: "L1", player_id: "p2", slot: "team1" },
  { lobby_id: "L1", player_id: "p3", slot: "team2" },
  { lobby_id: "L1", player_id: "p4", slot: "spec" },
  { lobby_id: "L1", player_id: "p5", slot: "wait" },
];
const uidOf = new Map([
  ["p1", ["u1", "u1b"]],
  ["p3", ["u3"]],
  ["p4", ["u4"]],
]);
const rooms = roomsOf([lobby], members, uidOf);
check(rooms.length === 2 && rooms[0].key === "AAAAAA:team1" && rooms[1].key === "AAAAAA:team2", "две команды — две комнаты с ключами по коду лобби и слоту");
check(rooms[0].name === "Ёбыри · AAAAAA" && rooms[1].name === "Бомжи · AAAAAA", "комнаты названы по командам");
check(rooms[0].uids.join() === "u1,u1b" && rooms[1].uids.join() === "u3", "в комнате — только привязанные игроки команды; наблюдатель и ожидающий не попадают");

// одинаковые названия команд — каналы различаются
const same = roomsOf([{ ...lobby, team1_name: "Команда", team2_name: "Команда" }], members, uidOf);
check(same[0].name !== same[1].name, "две команды с одним названием — разные названия каналов");

// большое лобби на четыре команды: названия из сетки; комната матча (cup_of) своих комнат не создаёт
const big = { id: "L2", code: "BBBBBB", settings: settings(20), team1_name: "x", team2_name: "y", bracket: { names: ["Альфа", "Бета", "Гамма", "Дельта"] } };
const child = { id: "L3", code: "CCCCCC", settings: settings(10, { code: "BBBBBB", match: "m1" }), team1_name: "Альфа", team2_name: "Бета", bracket: null };
const bigMembers = [
  { lobby_id: "L2", player_id: "p1", slot: "team1" },
  { lobby_id: "L2", player_id: "p3", slot: "team4" },
  { lobby_id: "L3", player_id: "p1", slot: "team1" },
  { lobby_id: "L3", player_id: "p3", slot: "team2" },
];
const bigRooms = roomsOf([big, child], bigMembers, uidOf);
check(bigRooms.length === 2 && bigRooms.every((r) => r.key.startsWith("BBBBBB:")), "комната матча большого лобби не плодит своих комнат — команды сидят в комнатах общего лобби");
check(bigRooms[0].name === "Альфа · BBBBBB" && bigRooms[1].name === "Дельта · BBBBBB", "в большом лобби названия команд берутся из сетки");

// вход по кнопке сайта
const J = (over = {}) => ({ playerId: "p1", nick: "100ZBS", ip: "1.2.3.4", at: 1000, ...over });
const C = (uid: string, nick: string, ip = "1.2.3.4") => ({ uid, nick, ip });
const m = (j: ReturnType<typeof J>[], c: ReturnType<typeof C>[], now = 2000) => matchJoins(j, c, now).map((x) => `${x.playerId}:${x.uid}`).join();
check(m([J()], [C("a", "100zbs"), C("b", "Gang")]) === "p1:a", "совпали адрес и ник — привязан");
check(m([J()], [C("a", "100ZBS1")]) === "p1:a", "ник занят — TeamSpeak дописал цифру, всё равно узнали");
check(m([J()], [C("a", "100ZBS"), C("b", "100ZBS1")]) === "p1:a", "точное совпадение важнее");
check(m([J()], [C("a", "100ZBS", "9.9.9.9")]) === "" && m([J()], [C("a", "Gang")]) === "", "другой адрес или другой ник — не привязываем");
check(m([J()], [C("a", "100ZBS"), C("a", "ZLQ")]) === "", "один ключ у двоих — не гадаем");
check(m([J()], [C("a", "100ZBS")], 1000 + 4 * 60_000) === "", "нажал давно — не привязываем");
check(m([J(), J({ playerId: "p2", nick: "ZLQ" })], [C("a", "100ZBS"), C("b", "ZLQ")]) === "p1:a,p2:b", "двое из одного клуба — каждый к своему профилю");
check(m([J(), J({ playerId: "p2" })], [C("a", "100ZBS")]) === "p1:a", "одно подключение двум профилям не отдаём");
check(m([J({ ip: "::ffff:1.2.3.4" })], [C("a", "100ZBS")]) === "p1:a" && tsNick("ab").length === 3, "адрес в записи IPv6, короткий ник");
check(namedCaptains([{ settings: settings(10), draft: { captains: ["x", "y"] }, bracket: null }, { settings: settings(20), draft: null, bracket: { rosters: [["k", "z"], ["l"]] } }]).join() === "x,y,k,l", "капитаны: из выбора игроков и из сетки");

if (failed) {
  console.error(`\nНе прошло проверок: ${failed}`);
  process.exit(1);
}
console.log("\nГолосовая связь: все проверки прошли");
