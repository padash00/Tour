// Разбор уведомлений и списка клипов Allstar (чистые функции). npx tsx scripts/test-allstar.mts
import { clipFromPayload, clipWeek, demoFileInfo, errorFromPayload, freeClipIds, isShowable, playerSrc } from "../src/lib/allstar-core";

let failed = 0;
const ok = (name: string, cond: unknown) => {
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}`);
};

// строка списка — как её реально отдаёт сервис (свои данные лежат в metadata)
const listed = {
  _id: "6b116909f90ee1f956a12da6",
  clipUrl: "https://allstar.gg/iframe?clip=6b116909f90ee1f956a12da6&known=true&platform=F16ARENA&useCase=BP",
  username: "GXhttp",
  roundNumber: 16,
  steamid: "76561199860667458",
  clipLength: 14.93,
  status: "Processed",
  clipTitle: "Mirage AK-47 2K at Match Point",
  clipSnapshotURL: "https://media2.allstar.gg/x/og/a_og.jpg",
  clipImageThumbURL: "https://media2.allstar.gg/x/thumbs/a_thumb.jpg",
  requestId: "5eb24be6-2137-4d09-8aa5-9bde55559096",
  metadata: [
    { key: "Weapons", value: "AK-47", category: "CS_ARS" },
    { key: "Map", value: "Mirage" },
    { key: "f16_file", value: "2026-11-30_23-48-44_1000095_map1_de_mirage.dem" },
    { key: "parentTrackId", value: "5b24760e-824f-43e2-9903-68b49d5acf57" },
  ],
};
const a = clipFromPayload(listed)!;
ok("клип из списка", a?.id === listed._id && a.status === "Processed" && a.steam_id === listed.steamid);
ok("родительский запрос", a.parent_request_id === "5b24760e-824f-43e2-9903-68b49d5acf57" && a.request_id === listed.requestId);
ok("имя файла демо", a.demo_file === "2026-11-30_23-48-44_1000095_map1_de_mirage.dem");
ok("свои ключи не попадают в свойства клипа", a.extra.length === 2 && a.extra.some((e) => e.key === "Map" && e.value === "Mirage"));
ok("картинки только с адресов сервиса", a.thumb_url !== null && clipFromPayload({ ...listed, clipImageThumbURL: "https://evil.example/x.jpg" })!.thumb_url === null);

// уведомление — свои данные в additionalData, ключи с приставкой CS_
const hook = { event: "clip", ...listed, status: "Submitted", metadata: undefined, additionalData: [{ key: "CS_Map", value: "Overpass" }, { key: "CS_Kill Count", value: 5 }] };
const b = clipFromPayload(hook)!;
ok("клип из уведомления", b.status === "Submitted" && b.extra.some((e) => e.key === "Map" && e.value === "Overpass") && b.extra.some((e) => e.key === "Kill Count" && e.value === "5"));
ok("монтаж — не клип", clipFromPayload({ ...hook, event: "montage" }) === null);
ok("чужой адрес плеера отклоняется", clipFromPayload({ ...listed, clipUrl: "https://evil.example/iframe?clip=1" }) === null);
ok("без номера клипа — не клип", clipFromPayload({ event: "clip", status: "Error", requestId: "r", message: "x" }) === null);
ok("заготовка по запросу", clipFromPayload({ ...listed, status: "Pruned", onDemand: true })!.status === "OnDemand");
ok("удалённый клип остаётся Pruned", clipFromPayload({ ...listed, status: "Pruned" })!.status === "Pruned");
ok("битый SteamID отбрасывается", clipFromPayload({ ...listed, steamid: "abc" })!.steam_id === null);

const e = errorFromPayload({ event: "clip", status: "Error", requestId: "a17c", message: "An error occurred processing the clip : telnet timed out." });
ok("ошибка запроса", e?.request_id === "a17c" && /telnet/.test(e.message));
ok("ошибка клипа с номером — не ошибка запроса", errorFromPayload({ ...listed, status: "Error" }) === null);

ok("имя файла → матч и карта", demoFileInfo("2026-11-30_23-48-44_1000095_map1_de_mirage.dem")?.matchzyId === 1000095 && demoFileInfo("2026-11-30_23-48-44_1000095_map1_de_mirage.dem")?.map === 1);
ok("чужое имя файла", demoFileInfo("../etc/passwd") === null && demoFileInfo(null) === null);

const src = new URL(playerSrc(listed.clipUrl, "76561199550199666", "userProfile", true));
ok("адрес плеера: свои параметры добавлены, чужие целы", src.searchParams.get("UID") === "76561199550199666" && src.searchParams.get("location") === "userProfile" && src.searchParams.get("useCase") === "BP" && src.searchParams.get("autoplay") === "true");
ok("гостю UID не ставится", !new URL(playerSrc(listed.clipUrl, null, "matchResults")).searchParams.has("UID"));
ok("что показываем", isShowable("Processed") && isShowable("Submitted") && isShowable("OnDemand") && !isShowable("Error") && !isShowable("Pruned"));

// подписка: без неё открыт первый показываемый клип недели (неделя с понедельника по времени Астаны)
{
  // 30.11.2026 — понедельник. Воскресенье 23:30 Астаны (18:30 UTC) — ещё прошлая неделя, понедельник 00:30 — уже новая
  ok("неделя: воскресенье вечером и понедельник ночью — разные недели", clipWeek("2026-11-29T18:30:00Z") + 1 === clipWeek("2026-11-29T19:30:00Z"));
  ok("неделя: понедельник и воскресенье одной недели совпадают", clipWeek("2026-11-30T05:00:00Z") === clipWeek("2026-12-06T18:00:00Z"));
  const free = freeClipIds([
    { id: "err", player_id: "a", status: "Error", created_at: "2026-11-30T10:00:00Z" },
    { id: "a1", player_id: "a", status: "Processed", created_at: "2026-12-01T10:00:00Z" },
    { id: "a2", player_id: "a", status: "Processed", created_at: "2026-12-03T10:00:00Z" },
    { id: "a3", player_id: "a", status: "Submitted", created_at: "2026-12-08T10:00:00Z" },
    { id: "b1", player_id: "b", status: "Processed", created_at: "2026-12-03T11:00:00Z" },
    { id: "n1", player_id: null, status: "Processed", created_at: "2026-12-03T11:00:00Z" },
  ]);
  ok("бесплатный клип: первый за неделю у каждого игрока, ошибочный не считается", free.has("a1") && free.has("b1") && !free.has("err"));
  ok("бесплатный клип: второй за ту же неделю закрыт", !free.has("a2"));
  ok("бесплатный клип: на следующей неделе снова один", free.has("a3"));
  ok("бесплатный клип: клип без игрока в счёт не идёт", !free.has("n1") && free.size === 3);
}

if (failed) {
  console.log(`\nНе прошло: ${failed}`);
  process.exit(1);
}
console.log("\nВсе проверки пройдены");
