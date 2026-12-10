// F16 Guard: сайт принимает только подписанные отметки на свой одноразовый вызов; вход аккаунтом как в клиент FACEIT;
// журнал для пульта; бан ПК по железу. Изолированная база (PGlite), в сеть не ходит.
// С GUARD_EXE=путь — ещё и настоящий клиент F16Guard.exe против этого кода.
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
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
  const payload = JSON.stringify({ steam: STEAM, cs2: true, v: "1.0.0", lan: ["192.168.100.250"], flags: [], ...body });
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
  const payload = JSON.stringify({ steam: STEAM, v: "1.0.0", lan: [], flags: [] });
  const r = await G.beat({ deviceId: id, nonce: first.nonce, payload, sig: d.signBeat(first.nonce!, payload) }, null);
  assert.equal(r.status, "logged_out", "a fresh Guard is not logged in");
  assert.equal((await G.beat({ deviceId: id, nonce: first.nonce, payload, sig: d.signBeat(first.nonce!, payload) }, null)).error, "nonce", "a challenge works once");
  const n2 = (await G.beat({ deviceId: id }, null)).nonce!;
  assert.equal((await G.beat({ deviceId: id, nonce: n2, payload, sig: device().signBeat(n2, payload) }, null)).error, "sig", "another key is refused");
  const n3 = (await G.beat({ deviceId: id }, null)).nonce!;
  assert.equal((await G.beat({ deviceId: id, nonce: n3, payload: payload.replace("1.0.0", "9.9.9"), sig: d.signBeat(n3, payload) }, null)).error, "sig", "an edited payload is refused");
  ok("Beats: only a signed answer to a fresh challenge counts; replay, another key and an edited payload are refused");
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
  assert.ok(mine.marks.some((m) => m.startsWith("ПК общий")), "a PC shared by two accounts is suspicious");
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
  const code = await new Promise<number>((resolve) => {
    execFile(exe, ["--selftest"], { env: { ...process.env, F16GUARD_URL: `http://127.0.0.1:${port}`, F16GUARD_HOME: home } }, (err) => resolve(err ? ((err as { code?: number }).code ?? 1) : 0));
  });
  const log = readFileSync(path.join(home, "selftest.txt"), "utf8");
  server.close();
  console.log(log.trim().replace(/^/gm, "    "));
  void code;
  assert.match(log, /beat 2: ok status=logged_out/, "the real client signs its beats and the site accepts them");
  ok("The real F16Guard.exe registers, signs its beats, and the site code accepts them");
}

console.log(`\n${checks} guard checks passed`);
