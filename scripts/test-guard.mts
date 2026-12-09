// F16 Guard: сайт принимает только подписанные отметки на свой одноразовый вызов; сервер видит Guard и его адреса.
// Изолированная база (PGlite), в сеть не ходит. С GUARD_EXE=путь — ещё и настоящий клиент F16Guard.exe против этого кода.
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
const realFetch = globalThis.fetch;
globalThis.fetch = createPgRest(sql) as typeof fetch;
const G = await import("../src/lib/guard");

let checks = 0;
const ok = (name: string) => (checks++, console.log(`✓ ${name}`));
const STEAM = "76561199550199666";

function device() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ format: "der", type: "spki" }).toString("base64");
  const signBeat = (nonce: string, payload: string) => sign("sha256", Buffer.from(`${nonce}.${payload}`), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64");
  return { spki, signBeat };
}

// ── регистрация и отметки
{
  const d = device();
  const reg = await G.registerDevice(d.spki, "hw-1", "1.0.0");
  assert.ok("deviceId" in reg && reg.deviceId);
  const id = reg.deviceId!;
  assert.deepEqual(await G.registerDevice(d.spki, "hw-1", "1.0.0"), { deviceId: id }, "the same key is the same device");
  assert.equal(G.guardState([STEAM])[STEAM].reason, "offline");

  const first = await G.beat({ deviceId: id }, null);
  assert.ok(first.nonce);
  const payload = JSON.stringify({ steam: STEAM, cs2: true, v: "1.0.0", lan: ["192.168.100.250"], flags: [] });
  const r = await G.beat({ deviceId: id, nonce: first.nonce, payload, sig: d.signBeat(first.nonce!, payload) }, "37.150.141.168");
  assert.equal(r.status, "ok");
  const st = G.guardState([STEAM])[STEAM];
  assert.ok(st.ok);
  assert.deepEqual(st.ips.sort(), ["192.168.100.250", "37.150.141.168"]);
  ok("A signed beat on a fresh challenge makes the player's Guard live, with its public and LAN addresses");

  // тот же вызов второй раз — нельзя
  const again = await G.beat({ deviceId: id, nonce: first.nonce, payload, sig: d.signBeat(first.nonce!, payload) }, null);
  assert.equal(again.error, "nonce");
  // чужой ключ — подпись не сходится
  const other = device();
  const forged = await G.beat({ deviceId: id, nonce: again.nonce, payload, sig: other.signBeat(again.nonce!, payload) }, null);
  assert.equal(forged.error, "sig");
  // подменили содержимое после подписи
  const n3 = (await G.beat({ deviceId: id }, null)).nonce!;
  const tampered = await G.beat({ deviceId: id, nonce: n3, payload: payload.replace("true", "false"), sig: d.signBeat(n3, payload) }, null);
  assert.equal(tampered.error, "sig");
  ok("A replayed challenge, another key and an edited payload are refused");

  // без Steam — не пускаем; старая версия — не пускаем
  const n4 = (await G.beat({ deviceId: id }, null)).nonce!;
  const noSteam = JSON.stringify({ cs2: false, v: "1.0.0", lan: [], flags: [] });
  assert.equal((await G.beat({ deviceId: id, nonce: n4, payload: noSteam, sig: d.signBeat(n4, noSteam) }, null)).status, "no_steam");
  const n5 = (await G.beat({ deviceId: id }, null)).nonce!;
  const old = JSON.stringify({ steam: STEAM, v: "0.9.0", lan: [], flags: [] });
  assert.equal((await G.beat({ deviceId: id, nonce: n5, payload: old, sig: d.signBeat(n5, old) }, null)).status, "outdated");
  assert.equal(G.guardState([STEAM])[STEAM].ok, false);
  ok("Without Steam or with an outdated Guard the server does not let the player in");

  // бан по железу переходит на новую установку с тем же железом
  await sql.query("update guard_devices set banned = true, ban_reason = 'чит' where id = $1", [id]);
  const fresh = device();
  const reg2 = await G.registerDevice(fresh.spki, "hw-1", "1.0.0");
  const row = (await sql.query<{ banned: boolean }>("select banned from guard_devices where id = $1", ["deviceId" in reg2 ? reg2.deviceId : ""])).rows[0];
  assert.equal(row.banned, true);
  ok("A hardware ban carries over to a reinstalled Guard on the same PC");
}

// ── настоящий клиент: подпись .NET (ECDSA P-256, IEEE P1363) проверяется кодом сайта
const exe = process.env.GUARD_EXE;
if (exe) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    const out = req.url === "/api/guard/register" ? await G.registerDevice(String(body.publicKey), String(body.fingerprint), String(body.version)) : req.url === "/api/guard/beat" ? await G.beat(body, "127.0.0.1") : { error: "nf" };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(out));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  const home = mkdtempSync(path.join(tmpdir(), "f16guard-"));
  globalThis.fetch = createPgRest(sql) as typeof fetch;
  const code = await new Promise<number>((resolve) => {
    execFile(exe, ["--selftest"], { env: { ...process.env, F16GUARD_URL: `http://127.0.0.1:${port}`, F16GUARD_HOME: home } }, (err) => resolve(err ? ((err as { code?: number }).code ?? 1) : 0));
  });
  const log = readFileSync(path.join(home, "selftest.txt"), "utf8");
  server.close();
  console.log(log.trim().replace(/^/gm, "    "));
  assert.equal(code, 0, "selftest exit code");
  assert.match(log, /beat 2: ok status=(ok|no_steam)/);
  ok("The real F16Guard.exe registers, signs its beats, and the site code accepts them");
}
void realFetch;

console.log(`\n${checks} guard checks passed`);
