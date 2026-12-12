// F16 Guard: сайт принимает только подписанные отметки на свой одноразовый вызов; вход аккаунтом как в клиент FACEIT;
// журнал для пульта; бан ПК по железу. Изолированная база (PGlite), в сеть не ходит.
// С GUARD_EXE=путь — ещё и настоящий клиент F16Guard.exe против этого кода.
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createPgRest } from "./lib/pg-rest.mjs";
import { migratedDatabase } from "./lib/test-db.mjs";

const sql = await migratedDatabase();
globalThis.fetch = createPgRest(sql) as typeof fetch;
const G = await import("../src/lib/guard");
const A = await import("../src/lib/guard-admin");

let checks = 0;
const ok = (name: string) => (checks++, console.log(`✓ ${name}`));
const one = async <T,>(q: string, p: unknown[] = []) => (await sql.query<T>(q, p)).rows[0];
const STEAM = "76561199550199666";
const me = await one<{ id: string }>("insert into players(steam_id, nickname) values($1, 'ALTX_F4') returning id", [STEAM]);
const twin = await one<{ id: string }>("insert into players(steam_id, nickname) values('76561190000000001', 'twink') returning id");

function device() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const signBeat = (nonce: string, payload: string) => sign("sha256", Buffer.from(`${nonce}.${payload}`), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");
  return { spki, signBeat };
}
/** одна подписанная отметка с этого устройства (вызов → подпись) */
async function signedBeat(id: string, d: ReturnType<typeof device>, body: Record<string, unknown>, ip: string | null = "37.150.141.168") {
  const n = (await G.beat({ deviceId: id }, null)).nonce!;
  const payload = JSON.stringify({ steam: STEAM, cs2: true, v: "1.3.1", lan: ["192.168.100.250"], flags: [], ...body });
  return G.beat({ deviceId: id, nonce: n, payload, sig: d.signBeat(n, payload) }, ip);
}
const events = async (id: string) => (await sql.query<{ kind: string }>("select kind from guard_events where device_id = $1 order by id", [id])).rows.map((r) => r.kind);

const d = device();
const reg = await G.registerDevice(d.spki, "a".repeat(64), "1.0.0");
assert.ok("deviceId" in reg && reg.deviceId);
const id = reg.deviceId!;
assert.deepEqual(await G.registerDevice(d.spki, "a".repeat(64), "1.0.0"), { deviceId: id }, "the same key is the same device");

// ── отметки: только подписанные, на свежий вызов
{
  const first = await G.beat({ deviceId: id }, null);
  const payload = JSON.stringify({ steam: STEAM, v: "1.3.1", lan: [], flags: [] });
  const r = await G.beat({ deviceId: id, nonce: first.nonce, payload, sig: d.signBeat(first.nonce!, payload) }, null);
  assert.equal(r.status, "logged_out", "a fresh Guard is not logged in");
  assert.equal((await G.beat({ deviceId: id, nonce: first.nonce, payload, sig: d.signBeat(first.nonce!, payload) }, null)).error, "nonce", "a challenge works once");
  const n2 = (await G.beat({ deviceId: id }, null)).nonce!;
  assert.equal((await G.beat({ deviceId: id, nonce: n2, payload, sig: device().signBeat(n2, payload) }, null)).error, "sig", "another key is refused");
  const n3 = (await G.beat({ deviceId: id }, null)).nonce!;
  assert.equal((await G.beat({ deviceId: id, nonce: n3, payload: payload.replace("1.3.1", "9.9.9"), sig: d.signBeat(n3, payload) }, null)).error, "sig", "an edited payload is refused");
  ok("Beats: only a signed answer to a fresh challenge counts; replay, another key and an edited payload are refused");
}

// ── ключ в TPM: замена ключа у того же устройства (вход сохраняется); без подписи новым ключом — не заменяется
{
  const x = device();
  const xr = await G.registerDevice(x.spki, "f".repeat(64), "1.3.6");
  const xid = "deviceId" in xr ? xr.deviceId! : "";
  const t = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const tSpki = t.publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const tSign = (s: string) => sign("sha256", Buffer.from(s), { key: t.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");
  // чужая подпись «новым» ключом — замены нет, отметка при этом проходит
  let n = (await G.beat({ deviceId: xid }, null)).nonce!;
  let payload = JSON.stringify({ steam: STEAM, v: "1.3.6", lan: [], flags: [], kt: "soft", nk: tSpki, nks: device().signBeat("x", "y") });
  let r = await G.beat({ deviceId: xid, nonce: n, payload, sig: x.signBeat(n, payload) }, null);
  assert.ok(!r.error && !(r as { rekeyed?: boolean }).rekeyed, "a rekey without proof of the new key is ignored, the beat still counts");
  // правильная замена
  n = r.nonce!;
  payload = JSON.stringify({ steam: STEAM, v: "1.3.6", lan: [], flags: [], kt: "soft", nk: tSpki, nks: tSign(`rekey.${n}`) });
  r = await G.beat({ deviceId: xid, nonce: n, payload, sig: x.signBeat(n, payload) }, null);
  assert.equal((r as { rekeyed?: boolean }).rekeyed, true, "the site accepts the TPM key");
  // дальше — только новым ключом
  n = r.nonce!;
  payload = JSON.stringify({ steam: STEAM, v: "1.3.6", lan: [], flags: [], kt: "tpm" });
  assert.equal((await G.beat({ deviceId: xid, nonce: n, payload, sig: x.signBeat(n, payload) }, null)).error, "sig", "the old key no longer works");
  n = (await G.beat({ deviceId: xid }, null)).nonce!;
  assert.ok(!(await G.beat({ deviceId: xid, nonce: n, payload, sig: tSign(`${n}.${payload}`) }, null)).error, "the new key signs beats for the same device");
  assert.ok((await events(xid)).includes("rekey"), "the journal shows the key move");
  ok("TPM key: the same device switches to the new key only with proof from both keys; the old key stops working");
}

// ── проверка целостности: ответ на вопрос соседней копии сайта (выкладка) — не подмена; один неверный — переспрашиваем, второй подряд — изменён
{
  const exe = readFileSync(path.join(process.cwd(), "public", "guard", "F16Guard.exe"));
  const version = readFileSync(path.join(process.cwd(), "public", "guard", "version.txt"), "utf8").trim();
  const x = device();
  const xr = await G.registerDevice(x.spki, "e".repeat(64), version);
  const xid = "deviceId" in xr ? xr.deviceId! : "";
  let nonce = (await G.beat({ deviceId: xid }, null)).nonce!;
  const send = async (pr?: string) => {
    const payload = JSON.stringify({ steam: STEAM, v: version, lan: [], flags: [], ...(pr && { pr }) });
    const r = await G.beat({ deviceId: xid, nonce, payload, sig: x.signBeat(nonce, payload) }, null);
    nonce = r.nonce!;
    return r as typeof r & { probe?: { o: number; l: number; s: string } | null };
  };
  const answer = (q: { o: number; l: number; s: string }) => createHash("sha256").update(q.s, "utf8").update(exe.subarray(q.o, q.o + q.l)).digest("hex");
  const hub = (globalThis as unknown as { __f16Guard: { probes: Map<string, { expect: string }>; probeAt: Map<string, number>; tampered: Map<string, number> } }).__f16Guard;
  const ask = async () => {
    hub.probes.delete(xid);
    hub.probeAt.delete(xid);
    return (await send()).probe!;
  };
  const a1 = await ask();
  await send(answer(a1));
  assert.ok(!hub.tampered.has(xid), "a right answer passes");
  // вопрос задала соседняя копия сайта две минуты назад, а здесь ждут ответа на другой
  const other = G.makeProbe(xid, Date.now() - 2 * 60_000)!;
  await ask();
  await send(other.expect);
  assert.ok(!hub.tampered.has(xid), "an answer to the neighbour copy's question is not tampering");
  // один неверный ответ: переспрашиваем, верный снимает подозрение
  await ask();
  const again = (await send("bad")).probe!;
  assert.ok(again && !hub.tampered.has(xid), "one wrong answer only asks again");
  await send(answer(again));
  await ask();
  await send("bad");
  assert.ok(!hub.tampered.has(xid), "a right answer in between resets the strike");
  assert.equal((await send("bad")).status, "tampered", "two wrong answers in a row = tampered");
  ok("Integrity: answers to the other site copy during a deploy are fine; two wrong answers in a row mean a modified Guard");
}

// ── вход как в FACEIT: код от Guard, «Продолжить как …» на сайте, выход
{
  const asked = await signedBeat(id, d, { act: "login" });
  assert.match(String(asked.login), /^[A-Z0-9]{8}$/, "Guard gets a login code");
  assert.equal(await G.confirmLogin("ZZZZZZZZ", me.id), "Ссылка устарела — нажмите «Войти» в F16 Guard ещё раз");
  assert.equal(await G.confirmLogin(asked.login!, me.id), null);
  assert.notEqual(await G.confirmLogin(asked.login!, me.id), null, "a login code works once");
  const r = await signedBeat(id, d, {});
  assert.equal(r.status, "ok");
  assert.equal(r.account?.nickname, "ALTX_F4");
  const st = G.guardState([STEAM])[STEAM];
  assert.ok(st.ok);
  assert.deepEqual([...st.ips].sort(), ["192.168.100.250", "37.150.141.168"]);
  // в Steam на ПК другой аккаунт — не пускаем
  assert.equal((await signedBeat(id, d, { steam: "76561190000000001" })).status, "wrong_steam");
  assert.equal(G.guardState([STEAM])[STEAM].ok, false);
  assert.equal((await signedBeat(id, d, {})).status, "ok");
  // перезапуск сайта (выкладка): память пуста — состояние поднимается из guard_live, без минуты «не знаю»
  {
    const h = (globalThis as unknown as { __f16Guard: { live: Map<string, unknown>; startedAt: number } }).__f16Guard;
    const l = (globalThis as unknown as { __f16GuardLive: { restored: boolean } }).__f16GuardLive;
    h.live.clear();
    h.startedAt = Date.now();
    l.restored = false;
    assert.equal(G.guardState([STEAM])[STEAM].ok, false, "memory alone is empty after a restart");
    await G.restoreLive();
    assert.equal(G.guardWarming(), false, "restored from the database: no blind minute");
    assert.equal(G.guardState([STEAM])[STEAM].ok, true, "the live Guard is known right after the restart");
    assert.deepEqual([...G.guardState([STEAM])[STEAM].ips].sort(), ["192.168.100.250", "37.150.141.168"]);
    ok("Site restart: Guard state comes back from guard_live at once; nobody is let in blind");
  }
  // привязка к игре: в зале сервер видит настоящий порт CS2 — сверяем с портами CS2 у Guard этого аккаунта
  {
    await signedBeat(id, d, { cp: [27005] });
    const acc = BigInt(STEAM) - BigInt("76561197960265728");
    const line = (ip: string, port: number) => `L 12/12/2026 - 12:00:00: "ALTX_F4<3><[U:1:${acc}]><>" connected, address "${ip}:${port}"`;
    assert.deepEqual(G.guardBindCheck(line("192.168.100.250", 27005)).map((x) => x.ok), [true], "the game comes from the PC with Guard");
    assert.deepEqual(G.guardBindCheck(line("192.168.100.77", 27005)).map((x) => x.ok), [false], "another PC in the hall is a find");
    assert.deepEqual(G.guardBindCheck(line("37.150.141.168", 51000)), [], "from the internet the router changes the port — not checked here");
    const h = (globalThis as unknown as { __f16Guard: { siteFlags: Map<string, Set<string>> } }).__f16Guard;
    assert.ok([...(h.siteFlags.get(id) ?? [])].some((f) => f.startsWith("bind:")), "the mismatch lands in the journal as a find");
    h.siteFlags.delete(id);
    assert.equal(G.guardState([STEAM])[STEAM].ok, true, "a bind mismatch alone kicks nobody");
    ok("Match binding: a hall player's game port must belong to the PC with Guard; a mismatch is a find, not a kick");
  }
  // выход: Guard работает дальше, но без аккаунта
  const out = await signedBeat(id, d, { act: "logout" });
  assert.equal(out.status, "logged_out");
  assert.equal(out.account, null);
  const after = G.guardState([STEAM])[STEAM];
  assert.ok(!after.ok && after.reason === "logged_out", "after logout the server does not let the player in, and the site knows Guard asks for a login");
  ok("Login like the FACEIT client: a one-time code, «Continue as …» on the site, another Steam is refused, logout keeps Guard running");
}

// ── адрес из прокси в виде ::ffff:… — обычный IPv4
{
  const c = await signedBeat(id, d, { act: "login" });
  await G.confirmLogin(c.login!, me.id);
  await signedBeat(id, d, {}, "::ffff:5.6.7.8");
  assert.ok(G.guardState([STEAM])[STEAM].ips.includes("5.6.7.8"));
  ok("A proxy address like ::ffff:5.6.7.8 is stored as 5.6.7.8");
}

// ── журнал и пульт: общий ПК у двух аккаунтов, бан по железу сразу и для новой установки
{
  const kinds = await events(id);
  for (const k of ["register", "status", "login", "logout"]) assert.ok(kinds.includes(k), `journal has ${k}`);
  // второй аккаунт вошёл на этом же ПК
  const c = await signedBeat(id, d, { act: "logout" });
  void c;
  const c2 = await signedBeat(id, d, { act: "login" });
  await G.confirmLogin(c2.login!, twin.id);
  const ov = await A.guardOverview();
  const mine = ov.rows.find((r) => r.player.id === me.id)!;
  assert.ok(mine.marks.some((m) => m.text.startsWith("ПК общий")), "a PC shared by two accounts is suspicious");
  const page = await A.guardPlayer(me.id);
  assert.ok(page!.others.some((o) => o.id === twin.id), "the journal lists the other account of this PC");
  // бан ПК из пульта — следующая отметка уже banned, новая установка Guard на этом железе тоже в бане
  assert.equal(await A.banHardware("a".repeat(64), "чит", "Администратор"), 1);
  assert.equal((await signedBeat(id, d, {})).status, "banned");
  const again = await G.registerDevice(device().spki, "a".repeat(64), "1.0.0");
  assert.equal((await one<{ banned: boolean }>("select banned from guard_devices where id = $1", ["deviceId" in again ? again.deviceId : ""])).banned, true);
  await A.unbanHardware("a".repeat(64), "Администратор");
  assert.notEqual((await signedBeat(id, d, {})).status, "banned");
  assert.ok((await events(id)).includes("ban") && (await events(id)).includes("unban"));
  ok("Admin journal: a shared PC is flagged, a hardware ban works at once and survives a reinstall, unban restores");
}

// ── мышь против прицела: поворот без мыши и мышь, которую двигает программа (по 2D-потоку матча)
{
  const Aim = await import("../src/lib/guard-aim");
  Aim.aimReset();
  const S = "76561199000000777";
  const t0 = 1_000_000_000;
  // 10 с, 8 кадров в секунду: игрок поворачивается на 2° за кадр (160° за отметку)
  const turn = (from: number, deg: number, alive = true) => {
    for (let i = 0; i < 80; i++) Aim.aimFrame(S, 64 * 1000 + Math.floor((from - t0) / 1000) * 64 + i * 8, (i * deg) % 360, alive, from + i * 125);
  };
  turn(t0, 2);
  assert.ok((Aim.aimTurned(S, t0, t0 + 10_000) ?? 0) >= 150, "rotation is summed from the stream");
  assert.ok(Aim.inLiveMatch(S, t0 + 20_000) && !Aim.inLiveMatch(S, t0 + 200_000), "a player is «in a live match» while his frames come");
  assert.deepEqual(Aim.aimCheck(S, 5000, 0, t0, t0 + 10_000), [], "turning with the mouse is normal");
  // Guard ни разу не видел мыши (игра от администратора) — не измеряем
  const S2 = "76561199000000778";
  for (let i = 0; i < 80; i++) Aim.aimFrame(S2, 64000 + i * 8, (i * 2) % 360, true, t0 + i * 125);
  for (let k = 0; k < 5; k++) Aim.aimCheck(S2, 0, 0, t0 + k * 10_000, t0 + (k + 1) * 10_000);
  assert.deepEqual(Aim.aimCheck(S2, 0, 0, t0 + 50_000, t0 + 60_000), [], "no mouse seen at all is «cannot measure», not a find");
  for (let k = 1; k <= 3; k++) {
    turn(t0 + k * 10_000, 2);
    Aim.aimCheck(S, 0, 0, t0 + k * 10_000, t0 + (k + 1) * 10_000);
  }
  assert.ok(Aim.aimCheck(S, 0, 0, t0 + 40_000, t0 + 40_000).some((f) => f.startsWith("aim:")), "three turns without the mouse are a find");
  Aim.aimReset();
  turn(t0, 2, false);
  assert.equal(Aim.aimTurned(S, t0, t0 + 10_000), null, "a dead player's view is not counted");
  turn(t0, 2);
  Aim.aimCheck(S, 3000, 900, t0, t0 + 10_000);
  turn(t0 + 10_000, 2);
  assert.ok(Aim.aimCheck(S, 3000, 900, t0 + 10_000, t0 + 20_000).some((f) => f.startsWith("inject:")), "mouse moved by a program is a find");
  ok("Mouse vs aim: turns without the mouse and program-moved mouse are finds; dead players and normal play are not");
}

// ── файлы игры: сумма, которой нет ни у кого, когда у остальных одна и та же — подменённый файл
{
  const good = "a".repeat(64), bad = "b".repeat(64);
  const devs: string[] = [];
  for (let i = 0; i < 4; i++) {
    const dv = device();
    const r = await G.registerDevice(dv.spki, String(i).repeat(64), "1.2.0");
    const did = "deviceId" in r ? r.deviceId! : "";
    devs.push(did);
    // суммы принимаются только от устройств, вошедших в аккаунт
    const code = (await signedBeat(did, dv, { act: "login" })).login!;
    const pl = await one<{ id: string }>("insert into players(steam_id, nickname) values($1, $2) returning id", [`7656119900000${1000 + i}`, `gf${i}`]);
    await G.confirmLogin(code, pl.id);
    const out = await signedBeat(did, dv, { v: "1.3.1", steam: `7656119900000${1000 + i}`, gf: { b: "777", f: { "client.dll": i < 3 ? good : bad } } });
    if (i < 3) assert.ok(!(out as { status?: string }).status?.startsWith("x"));
  }
  const ev = await sql.query<{ detail: { flags: string[] } }>("select detail from guard_events where device_id = $1 and kind = 'flag'", [devs[3]]);
  assert.ok(ev.rows.some((r) => r.detail.flags.includes("gamefile:client.dll")), "the odd client.dll is flagged");
  const ev0 = await sql.query("select 1 from guard_events where device_id = $1 and kind = 'flag'", [devs[0]]);
  assert.equal(ev0.rows.length, 0, "the common file is not flagged");
  ok("Game files: a hash nobody else has (while 3+ share another) is flagged; the common one is not");
  // эталон сборки из нашей клиентской CS2: есть — сравниваем только с ним (большинство не важно); подпись Valve — отдельно
  const names = ["cs2.exe", "engine2.dll", "tier0.dll", "inputsystem.dll", "rendersystemdx11.dll", "materialsystem2.dll", "scenesystem.dll", "schemasystem.dll", "client.dll"];
  const ref = Object.fromEntries(names.map((n) => [n, n === "client.dll" ? bad : good]));
  assert.equal(await G.saveCs2Reference("888", { "client.dll": bad }), false, "a reference must have every known file");
  assert.equal(await G.saveCs2Reference("888", ref), true);
  const flagsOf = async (did: string) => (await sql.query<{ detail: { flags: string[] } }>("select detail from guard_events where device_id = $1 and kind = 'flag'", [did])).rows.flatMap((r) => r.detail.flags);
  const dv = device();
  const r = await G.registerDevice(dv.spki, "9".repeat(64), "1.3.7");
  const did = "deviceId" in r ? r.deviceId! : "";
  const code = (await signedBeat(did, dv, { act: "login" })).login!;
  const pl = await one<{ id: string }>("insert into players(steam_id, nickname) values($1, $2) returning id", ["76561199000009999", "gfref"]);
  await G.confirmLogin(code, pl.id);
  await signedBeat(did, dv, { v: "1.3.7", steam: "76561199000009999", gf: { b: "888", f: { "client.dll": bad, "engine2.dll": good } } });
  assert.deepEqual(await flagsOf(did), [], "a file equal to the reference is clean even if it is rare among players");
  const dv2 = device();
  const r2 = await G.registerDevice(dv2.spki, "8".repeat(64), "1.3.7");
  const did2 = "deviceId" in r2 ? r2.deviceId! : "";
  const code2 = (await signedBeat(did2, dv2, { act: "login" })).login!;
  const pl2 = await one<{ id: string }>("insert into players(steam_id, nickname) values($1, $2) returning id", ["76561199000008888", "gfref2"]);
  await G.confirmLogin(code2, pl2.id);
  await signedBeat(did2, dv2, { v: "1.3.7", steam: "76561199000008888", gf: { b: "888", f: { "client.dll": good }, u: ["tier0.dll"] } });
  const f2 = await flagsOf(did2);
  assert.ok(f2.includes("gamefile:client.dll — не как в эталоне сборки 888"), "a file different from the reference is a find");
  assert.ok(f2.includes("gamefile:tier0.dll — без действительной подписи Valve"), "a game file without Valve's signature is a find");
  ok("Game files: the reference of our client build wins over the majority; a broken Valve signature is a find");
}

// ── снимок окна игры: только по одноразовому токену и с подписью устройства; выключено — не просим
{
  const dv = device();
  const r = await G.registerDevice(dv.spki, "c".repeat(64), "1.2.0");
  const did = "deviceId" in r ? r.deviceId! : "";
  G.requestShot(did, "Администратор");
  assert.equal((await signedBeat(did, dv, { v: "1.3.1", cs2: true })).shot ?? null, null, "shots are off by default");
  await sql.query("insert into app_settings(key, value) values('GUARD_SHOTS', 'request') on conflict (key) do update set value = excluded.value");
  G.forgetGuardSettings();
  G.requestShot(did, "Администратор");
  const token = (await signedBeat(did, dv, { v: "1.3.1", cs2: true })).shot!;
  assert.ok(token, "an admin request gives Guard a one-time token");
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...new Array(200).fill(1)]);
  const sum = (await import("node:crypto")).createHash("sha256").update(png).digest("hex");
  assert.equal(await G.acceptShot({ device: did, token, sig: dv.signBeat(token, "x"), none: false, png }), "sig", "a wrong signature is refused");
  G.requestShot(did, "Администратор");
  const token2 = (await signedBeat(did, dv, { v: "1.3.1", cs2: true })).shot!;
  const res = await G.acceptShot({ device: did, token: token2, sig: dv.signBeat(token2, sum), none: false, png });
  // в тестовой базе нет хранилища — снимок доходит до записи файла
  assert.ok(res === null || res === "store", `a signed shot is accepted (${res})`);
  assert.equal(await G.acceptShot({ device: did, token: token2, sig: dv.signBeat(token2, sum), none: false, png }), "token", "a token works once");
  await sql.query("delete from app_settings where key = 'GUARD_SHOTS'");
  G.forgetGuardSettings();
  ok("Game window snapshots: off by default; a one-time token and the device signature are required");
}

// ── разбор: счёт, очередь и вердикт
{
  const marks = A.scoreOf({ events: [{ kind: "flag", detail: { flags: ["mem:loader.exe", "site:neverlose.cc"] }, created_at: "2026-12-10T10:00:00Z" }, { kind: "kick", detail: {}, created_at: "2026-12-10T10:00:00Z" }], sharedWith: 0, checkSigns: ["snapsNoMouse", "aim5"] });
  const score = marks.reduce((a, m) => a + m.pts, 0);
  assert.equal(score, 5 + 2 + 3 + 3 + 1, "strong find 5, weak 2, two demo signs 3 each, a kick 1");
  const single = A.scoreOf({ events: [], sharedWith: 0, checkSigns: ["hs"] });
  assert.equal(single.reduce((a, m) => a + m.pts, 0), 1, "a single demo sign weighs 1 — honest players have one too");
  assert.equal(A.scoreOf({ events: [], sharedWith: 0, checkSigns: ["hs", "aim5"], checkMaps: 2 }).length, 0, "signs from fewer than 3 maps are ignored");
  assert.equal(A.scoreOf({ events: [{ kind: "flag", detail: { flags: ["mem:x.exe"] }, created_at: "2026-12-10T10:00:00Z" }], sharedWith: 0, checkSigns: [], cleanAt: "2026-12-10T11:00:00Z" }).length, 0, "finds before a «clean» verdict do not count");
  // находка у игрока с Guard → в очереди; вердикт «чист» после неё — из очереди уходит
  const dv = device();
  const r = await G.registerDevice(dv.spki, "e".repeat(64), "1.2.0");
  const did = "deviceId" in r ? r.deviceId! : "";
  const code = (await signedBeat(did, dv, { v: "1.3.1", act: "login" })).login!;
  const sus = await one<{ id: string }>("insert into players(steam_id, nickname) values('76561190000000555', 'suspect') returning id");
  await G.confirmLogin(code, sus.id);
  await signedBeat(did, dv, { v: "1.3.1", steam: "76561190000000555", flags: ["mem:loader.exe"] });
  let row = (await A.guardOverview()).rows.find((x) => x.player.id === sus.id)!;
  assert.ok(row.queue && row.score >= A.QUEUE_SCORE, "a strong find puts the player in the review queue");
  await sql.query("insert into guard_reviews(player_id, verdict, note) values($1, 'clean', 'смотрел демку')", [sus.id]);
  row = (await A.guardOverview()).rows.find((x) => x.player.id === sus.id)!;
  assert.ok(!row.queue && row.review?.verdict === "clean", "a verdict after the find takes the player out of the queue");
  ok("Review: score adds up, a strong find queues the player, a verdict clears the queue");
}

// ── жалобы игроков и публичный список банов
{
  const victim = await one<{ id: string }>("insert into players(steam_id, nickname) values('76561190000000666', 'reported') returning id");
  for (const r of [me.id, twin.id]) await sql.query("insert into guard_reports(reporter_id, player_id, lobby_code, round) values($1, $2, 'ABCD', 7)", [r, victim.id]);
  const row = (await A.guardOverview()).rows.find((x) => x.player.id === victim.id)!;
  assert.ok(row && row.marks.some((m) => m.text === "жалобы игроков: 2"), "two different reporters count as 2");
  await sql.query("insert into guard_reviews(player_id, verdict, note) values($1, 'ban', 'aimlock на демке')", [victim.id]);
  await sql.query("update players set is_banned = true where id = $1", [victim.id]);
  const bans = await A.publicBans();
  assert.ok(bans.some((b) => b.id === victim.id && b.reason === "aimlock на демке"), "a ban verdict appears in the public list");
  await sql.query("update players set is_banned = false where id = $1", [victim.id]);
  assert.ok(!(await A.publicBans()).some((b) => b.id === victim.id), "an unbanned player leaves the list");
  const R = await import("../src/lib/guard-rules");
  assert.equal(R.normalizeRule("device", "USB\\VID_1A86&PID_7523"), "usb\\vid_1a86&pid_7523");
  assert.equal(R.normalizeRule("device", "something"), null);
  ok("Reports count by distinct players; the public ban list shows ban verdicts of still-banned accounts; device rules normalise");
}

// ── строгий античит (лобби или турнир): ещё и защита Windows; тестовая подпись ядра — находка
{
  const dv = device();
  const r = await G.registerDevice(dv.spki, "f".repeat(64), "1.3.1");
  const did = "deviceId" in r ? r.deviceId! : "";
  const pl = await one<{ id: string }>("insert into players(steam_id, nickname) values('76561190000000444', 'strict') returning id");
  await G.confirmLogin((await signedBeat(did, dv, { act: "login", steam: "76561190000000444" })).login!, pl.id);
  const base = { steam: "76561190000000444", sec: { sb: true, tpm: true, hvci: false, ts: false, dbg: false } };
  const out = await signedBeat(did, dv, base);
  assert.equal(out.status, "ok", "an ordinary lobby does not need Windows protection");
  assert.deepEqual(out.req, ["hvci"], "Guard is told what the strict level needs (memory integrity by default)");
  const S = "76561190000000444";
  assert.equal(G.guardState([S])[S].ok, true, "ordinary lobby: passes");
  assert.equal(G.guardState([S], { strict: true })[S].reason, "insecure", "strict lobby: memory integrity off → insecure");
  await signedBeat(did, dv, { ...base, sec: { ...base.sec, hvci: true } });
  assert.equal(G.guardState([S], { strict: true })[S].ok, true, "strict lobby: turned on → passes");
  await signedBeat(did, dv, { ...base, sec: { ...base.sec, hvci: true, ts: true } });
  const ev = await sql.query<{ detail: { flags: string[] } }>("select detail from guard_events where device_id = $1 and kind = 'flag'", [did]);
  assert.ok(ev.rows.some((e) => e.detail.flags.some((f) => f.startsWith("kernel:"))), "test signing of drivers is a find");
  ok("Strict level: Windows protection only where the host asked for it; test signing is a strong find");
}

// ── дыры, найденные проверкой: выбить чужого игрока, версия «из будущего», мусор в журнале
{
  // жертва: Guard вошёл, всё в порядке
  const vic = device();
  const rv = await G.registerDevice(vic.spki, "1".repeat(64), "1.3.1");
  const vid = "deviceId" in rv ? rv.deviceId! : "";
  const vp = await one<{ id: string }>("insert into players(steam_id, nickname) values('76561190000000999', 'victim') returning id");
  await G.confirmLogin((await signedBeat(vid, vic, { act: "login", steam: "76561190000000999" })).login!, vp.id);
  await signedBeat(vid, vic, { steam: "76561190000000999" });
  assert.equal(G.guardState(["76561190000000999"])["76561190000000999"].ok, true);
  // нападающий: пустой Guard без аккаунта шлёт Steam жертвы
  const att = device();
  const ra = await G.registerDevice(att.spki, "2".repeat(64), "1.3.1");
  const aid = "deviceId" in ra ? ra.deviceId! : "";
  await signedBeat(aid, att, { steam: "76561190000000999" });
  assert.equal(G.guardState(["76561190000000999"])["76561190000000999"].ok, true, "a not-logged-in Guard cannot knock another player out");
  // версия новее выпущенной — только у переделанного Guard
  assert.equal((await signedBeat(vid, vic, { steam: "76561190000000999", v: "9.9.9" })).status, "outdated", "a version newer than released is refused");
  // находки неизвестных видов не попадают в журнал
  await signedBeat(vid, vic, { steam: "76561190000000999", flags: ["junk:" + "x".repeat(500), "aim:fake from client"] });
  const junk = await sql.query("select 1 from guard_events where device_id = $1 and kind = 'flag'", [vid]);
  assert.equal(junk.rows.length, 0, "unknown and site-only finds from the client are dropped");
  ok("Holes closed: a bare Guard cannot knock a player out, fake future versions are refused, junk finds are dropped");
}

// ── старая версия Guard не пропускается
{
  assert.equal((await signedBeat(id, d, { v: "0.9.0" })).status, "outdated");
  ok("An outdated Guard is refused");
}

// ── списки поиска: Guard получает их, только когда его версия устарела; правки пульта доходят без новой версии Guard
{
  const R = await import("../src/lib/guard-rules");
  assert.equal(R.normalizeRule("domain", " https://www.Cheat-Shop.example/buy "), "cheat-shop.example");
  assert.equal(R.normalizeRule("domain", "not a site"), null);
  assert.equal(R.normalizeRule("file", "My Loader"), "myloader");
  assert.equal(R.normalizeRule("file", "ab"), null, "too short a name would match everything");
  assert.equal(R.normalizeRule("hash", "AB".repeat(32)), "ab".repeat(32));
  const first = await signedBeat(id, d, {});
  assert.ok(first.rules && first.rules.domains.includes("neverlose.cc") && first.rules.files.includes("neverlose"), "a Guard without lists gets the built-in ones");
  assert.ok(first.rules!.devices.includes("pci\\ven_10ee"), "built-in device list (DMA boards) is sent too");
  assert.equal((await signedBeat(id, d, { rv: first.rules!.v })).rules, null, "an up-to-date Guard gets nothing extra");
  await sql.query("insert into guard_rules(kind, value) values('domain', 'cheat-shop.example')");
  R.forgetRules();
  const next = await signedBeat(id, d, { rv: first.rules!.v });
  assert.ok(next.rules && next.rules.v !== first.rules!.v && next.rules.domains.includes("cheat-shop.example"), "a rule added in the panel reaches Guard");
  await signedBeat(id, d, { rv: next.rules!.v, flags: ["site:cheat-shop.example (loader.exe)", "file:Загрузки\\neverlose.exe"] });
  const flag = await one<{ detail: { flags: string[] } }>("select detail from guard_events where device_id = $1 and kind = 'flag' order by id desc limit 1", [id]);
  assert.deepEqual(flag.detail.flags, ["site:cheat-shop.example (loader.exe)", "file:Загрузки\\neverlose.exe"]);
  // Guard перезапустился: сначала без находок, потом те же снова — в журнале они не повторяются
  await signedBeat(id, d, { rv: next.rules!.v, flags: [] });
  await signedBeat(id, d, { rv: next.rules!.v, flags: ["file:Загрузки\\neverlose.exe"] });
  assert.equal((await events(id)).filter((k) => k === "flag").length, 1, "the same find is journaled once per PC");
  assert.equal(A.flagText("site:cheat-shop.example (loader.exe)"), "недавно заходил на cheat-shop.example (loader.exe)");
  ok("Search lists: sent only when outdated, panel additions reach Guard, network and folder finds land in the journal");
}

// ── настоящий клиент: подпись .NET (ECDSA P-256, IEEE P1363) проверяется кодом сайта
// ── апелляции: только с баном, одна открытая, отказ с ответом, новая — через 7 дней, «снять бан» снимает аккаунт и ПК
{
  const AP = await import("../src/lib/guard-appeals");
  const pl = await one<{ id: string }>("insert into players(steam_id, nickname, is_banned) values('76561199000007777', 'appealer', true) returning id");
  const clean = await one<{ id: string }>("insert into players(steam_id, nickname) values('76561199000007778', 'clean') returning id");
  const dv = device();
  const r = await G.registerDevice(dv.spki, "7".repeat(64), "1.3.7");
  const did = "deviceId" in r ? r.deviceId! : "";
  await sql.query("update guard_devices set player_id = $1, banned = true, ban_reason = 'чит' where id = $2", [pl.id, did]);
  assert.deepEqual(await AP.createAppeal(clean.id, "я ни в чём не виноват, честно играю"), { error: "У вас нет бана" });
  assert.ok("error" in (await AP.createAppeal(pl.id, "коротко")), "too short");
  const first = await AP.createAppeal(pl.id, "Играл в клубе на чужом ПК, никаких читов не запускал");
  assert.ok("id" in first);
  assert.deepEqual(await AP.createAppeal(pl.id, "ещё одна апелляция подряд, длинный текст"), { error: "Апелляция уже на рассмотрении" });
  const admin = { id: me.id, nickname: "ALTX_F4" };
  assert.ok("error" in (await AP.decideAppeal((first as { id: number }).id, admin, false, "")), "a refusal needs an answer");
  assert.ok("player" in (await AP.decideAppeal((first as { id: number }).id, admin, false, "По демкам видно наводку сквозь стены")));
  assert.ok("error" in (await AP.decideAppeal((first as { id: number }).id, admin, true, "")), "a decided appeal cannot be decided again");
  const again = await AP.createAppeal(pl.id, "Прошу пересмотреть, приложу запись с экрана");
  assert.ok("error" in again && again.error.startsWith("Новую апелляцию можно подать после"), "a new appeal waits 7 days after a refusal");
  await sql.query("update guard_appeals set decided_at = now() - interval '8 days' where player_id = $1", [pl.id]);
  const second = await AP.createAppeal(pl.id, "Прошу пересмотреть, приложу запись с экрана");
  assert.ok("id" in second, "after 7 days a new appeal is allowed");
  assert.ok("player" in (await AP.decideAppeal((second as { id: number }).id, admin, true, "Проверили запись — снимаем")));
  assert.equal((await one<{ is_banned: boolean }>("select is_banned from players where id = $1", [pl.id])).is_banned, false, "accept unbans the account");
  assert.equal((await one<{ banned: boolean }>("select banned from guard_devices where id = $1", [did])).banned, false, "accept unbans the player's PC");
  assert.equal(await AP.banInfo(pl.id), null);
  assert.equal((await one<{ verdict: string }>("select verdict from guard_reviews where player_id = $1 order by id desc limit 1", [pl.id])).verdict, "clean");
  ok("Appeals: only with a ban, one open at a time, a refusal needs an answer, 7 days to retry, accept lifts the account and PC ban");
}

// GUARD_EXE — сборка для стенда (dotnet publish -p:Lab=1): в обычной F16GUARD_URL/F16GUARD_HOME не работают
const exe = process.env.GUARD_EXE;
if (exe) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    const out = req.url === "/api/guard/register" ? await G.registerDevice(String(body.publicKey), String(body.fingerprint), String(body.version)) : req.url === "/api/guard/beat" ? await G.beat(body, "127.0.0.1") : { error: "nf" };
    res.writeHead((out as { error?: string }).error === "device" ? 404 : 200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(out));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const home = mkdtempSync(path.join(tmpdir(), "f16guard-"));
  const run = (args: string[], extra: Record<string, string> = {}) =>
    new Promise<number>((resolve) => {
      execFile(exe, args, { env: { ...process.env, F16GUARD_URL: `http://127.0.0.1:${port}`, F16GUARD_HOME: home, ...extra } }, (err) => resolve(err ? ((err as { code?: number }).code ?? 1) : 0));
    });
  // 1) Guard без TPM — обычный ключ; 2) тот же Guard с TPM — переносит ключ в TPM у того же устройства
  await run(["--selftest"], { F16GUARD_NOTPM: "1" });
  const log1 = readFileSync(path.join(home, "selftest.txt"), "utf8");
  const dev1 = JSON.parse(readFileSync(path.join(home, "device.json"), "utf8")) as { deviceId: string; tpm?: boolean };
  await run(["--selftest"]);
  const log2 = readFileSync(path.join(home, "selftest.txt"), "utf8");
  const dev2 = JSON.parse(readFileSync(path.join(home, "device.json"), "utf8")) as { deviceId: string; tpm?: boolean };
  await run(["--lab-tpm-delete"]);
  server.close();
  console.log(log1.trim().replace(/^/gm, "    "));
  console.log(log2.trim().replace(/^/gm, "    "));
  assert.match(log1, /beat 2: ok status=logged_out/, "the real client signs its beats and the site accepts them");
  ok("The real F16Guard.exe registers, signs its beats, and the site code accepts them");
  assert.match(log2, /beat 2: ok status=logged_out/, "after the move the TPM key signs beats");
  assert.equal(dev2.deviceId, dev1.deviceId, "the same device, the login is kept");
  if (dev2.tpm) {
    assert.ok((await events(dev1.deviceId)).includes("rekey"));
    ok("The real Guard moves its key into this PC's TPM: same device, beats keep working");
  } else console.log("    (TPM 2.0 на этом ПК нет или недоступен — ключ остался обычным, Guard работает)");
}

console.log(`\n${checks} guard checks passed`);
