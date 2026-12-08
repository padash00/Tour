// Чистые части агента без CS2 и без сайта:
//   RCON: разбор пакетов, пустой пакет до авторизации, маркер конца длинного ответа, тайм-аут — ошибка;
//   подсчёт игроков состава по status_json / status;
//   журнал команд: одна неудачная доставка не держит остальные, отказ 4xx откладывается;
//   самообновление: проверка бандла до установки, prev/ и откат.
// Запуск: node scripts/test-agent-units.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createSkins } from "../server/agent/skins.mjs";
import { createOwnMatchzy } from "../server/agent/own-matchzy.mjs";
import { createMoments } from "../server/agent/moments.mjs";
import { createQuality, parseLoss } from "../server/agent/quality.mjs";
import { captureHang, staleDumps } from "../server/agent/hangdump.mjs";
import { createAutostart, matchRosterCount, onlineRosterCount, rosterIds } from "../server/agent/autostart.mjs";
import { installBundle, localBundleVersion, missingImports, rejectedBundleVersion, rollbackBundle } from "../server/agent/bundle.mjs";
import { createRecorder, demoFileName } from "../server/agent/recorder.mjs";
process.env.F16_STATE_POLL_MS = "5";
const { createRecovery, latestMatchBackup, seriesBackup } = await import("../server/agent/recovery.mjs");
import { CommandJournal } from "../server/agent/command-journal.mjs";
import { createEnforce } from "../server/agent/enforce.mjs";
import { createTechPause } from "../server/agent/techpause.mjs";
import { createDropGuard, dropReason } from "../server/agent/dropguard.mjs";
import { createHangGuard } from "../server/agent/hangguard.mjs";
import { encodePacket, parseGet5, rcon, rconSession, steamIdsFromStatus, takePackets } from "../server/agent/lib.mjs";

let checks = 0;
const test = async (name, work) => {
  await work();
  checks++;
  console.log(`✓ ${name}`);
};
const dir = mkdtempSync(path.join(os.tmpdir(), "f16-agent-units-"));

/**
 * Поддельный RCON-сервер. flavor "cs2" — как настоящий CS2 (проверено 10/2026): пустого пакета перед ответом
 * на авторизацию нет, ответы помечены id последнего прочитанного пакета (то есть id маркера), на маркер —
 * только 00 01 00 00. flavor "srcds" — по документации Valve: пустой пакет до авторизации, ответ с id команды,
 * на маркер — пустой пакет и 00 01 00 00. echo: false — сервер, не отвечающий на маркер.
 */
function fakeRcon({ password = "pw", flavor = "cs2", echo = true, reply = () => ["ok"], silent = false }) {
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    let lastId = 0;
    const pending = [];
    let busy = false;
    const pump = async () => {
      if (busy) return;
      busy = true;
      while (pending.length) {
        const p = pending.shift();
        const id = flavor === "cs2" ? lastId : p.id;
        if (p.type === 3) {
          if (flavor === "srcds") sock.write(encodePacket(p.id, 0, ""));
          sock.write(encodePacket(p.body === password ? p.id : -1, 2, ""));
        } else if (p.type === 2) {
          if (silent) continue;
          // ответ разбит на несколько пакетов и TCP-кусков, между ними пауза больше старого «окна тишины»
          for (const part of reply(p.body)) {
            const pkt = encodePacket(id, 0, part);
            sock.write(pkt.subarray(0, 5));
            await new Promise((r) => setTimeout(r, 20));
            sock.write(pkt.subarray(5));
            await new Promise((r) => setTimeout(r, 400));
          }
        } else if (p.type === 0 && echo) {
          if (flavor === "srcds") sock.write(encodePacket(id, 0, ""));
          sock.write(encodePacket(id, 0, "\u0000\u0001\u0000\u0000"));
        }
      }
      busy = false;
    };
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      const { packets, rest } = takePackets(buf);
      buf = rest;
      for (const p of packets) {
        lastId = p.id;
        pending.push(p);
      }
      pump();
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, port: server.address().port })));
}

try {
  await test("RCON packets: split chunks are reassembled, garbage length is rejected", async () => {
    const a = encodePacket(7, 0, "hello");
    const b = encodePacket(8, 0, "world");
    const all = Buffer.concat([a, b]);
    const first = takePackets(all.subarray(0, a.length + 3));
    assert.deepEqual(first.packets.map((p) => p.body), ["hello"]);
    const second = takePackets(Buffer.concat([first.rest, all.subarray(a.length + 3)]));
    assert.deepEqual(second.packets.map((p) => [p.id, p.body]), [[8, "world"]]);
    assert.equal(second.rest.length, 0);
    const bad = Buffer.alloc(12);
    bad.writeInt32LE(3, 0);
    assert.throws(() => takePackets(bad), /битый пакет/);
  });

  await test("RCON session ignores the pre-auth empty packet and ends on the marker reply, whatever its id", async () => {
    const s = rconSession("pw", "status", { auth: 1, cmd: 2, end: 3 });
    assert.equal(s.feed({ id: 1, type: 0, body: "" }), null); // пустой пакет до ответа на авторизацию
    const sent = s.feed({ id: 1, type: 2, body: "" });
    const packets = takePackets(sent.send).packets;
    assert.deepEqual(packets.map((p) => [p.id, p.type, p.body]), [[2, 2, "status"], [3, 0, ""]]);
    assert.equal(s.feed({ id: 3, type: 0, body: "part1 " }), null); // CS2: вывод команды приходит с id маркера
    assert.equal(s.feed({ id: 2, type: 0, body: "part2" }), null);
    assert.equal(s.feed({ id: 3, type: 0, body: "" }), null); // SRCDS: пустое эхо маркера
    assert.deepEqual(s.feed({ id: 3, type: 0, body: "\u0000\u0001\u0000\u0000" }), { done: "part1 part2" });
    assert.match(rconSession("bad", "x").feed({ id: -1, type: 2, body: "" }).error.message, /auth failed/);
  });

  await test("RCON over TCP: multi-packet reply is complete; no reply → error instead of empty string", async () => {
    for (const flavor of ["cs2", "srcds"]) {
      const long = await fakeRcon({ flavor, reply: () => ["{\"gamestate\":", "\"live\",", "\"matchid\":7}"] });
      const out = await rcon(long.port, "pw", "get5_status", { timeoutMs: 5000 });
      assert.equal(out, '{"gamestate":"live","matchid":7}', flavor);
      assert.equal(parseGet5(`L 00:00 junk ${out}`).matchid, 7);
      long.server.close();
      // команда без вывода — пустая строка (сервер ответил), а не ошибка
      const empty = await fakeRcon({ flavor, reply: () => [] });
      assert.equal(await rcon(empty.port, "pw", "sv_alltalk 0", { timeoutMs: 2000 }), "");
      empty.server.close();
    }

    const silent = await fakeRcon({ silent: true, echo: false });
    await assert.rejects(rcon(silent.port, "pw", "status", { timeoutMs: 600 }), /timeout/);
    silent.server.close();

    const wrong = await fakeRcon({ password: "other" });
    await assert.rejects(rcon(wrong.port, "pw", "status", { timeoutMs: 2000 }), /auth failed/);
    wrong.server.close();

    // сервер без эха маркера: ответ всё равно забираем после тишины, а не теряем
    const noEcho = await fakeRcon({ echo: false, reply: () => ["a", "b"] });
    assert.equal(await rcon(noEcho.port, "pw", "x", { timeoutMs: 5000, idleMs: 600 }), "ab");
    noEcho.server.close();
  });

  await test("Roster count uses SteamIDs of the match roster, not A2S (GOTV, spectating admins)", async () => {
    const cfg = {
      team1: { players: { "76561198000000001": "a", "76561198000000002": "b" } },
      team2: { players: { "76561198000000003": "c", "76561198000000004": "d" } },
    };
    assert.equal(rosterIds(cfg).length, 4);
    // форма ответа status_json настоящего CS2: клиенты в server.clients, у GOTV и самого сервера SteamID другого типа
    const statusJson = JSON.stringify({
      frametime_ms: 16.09,
      server: {
        clients_bot: 1,
        clients_human: 3,
        clients: [
          { steamid64: "90071996842377216", steamid: "[A:1:0:1]", bot: true, name: "SourceTV" },
          { steamid64: "76561198000000001", steamid: "[U:1:39734273]", bot: false, name: "a" },
          { steamid64: "76561198000000003", steamid: "[U:1:39734275]", bot: false, name: "c" },
          { steamid64: "76561198099999999", steamid: "[U:1:139734271]", bot: false, name: "admin spectator" },
        ],
        steamid64: "90294252221455363",
        steamid: "[A:1:3706412035:51748]",
      },
    }, null, "\t");
    assert.deepEqual(onlineRosterCount({ cfg, statusJson, status: null, a2sPlayers: 4 }), { count: 2, source: "status_json" });
    // status_json без игроков — ему верим (0), а не A2S, где GOTV и зрители
    const nobody = JSON.stringify({ server: { clients: [{ steamid64: "90071996842377216", bot: true, name: "SourceTV" }] } });
    assert.deepEqual(onlineRosterCount({ cfg, statusJson: nobody, status: null, a2sPlayers: 3 }), { count: 0, source: "status_json" });
    // классический status: SteamID3 и STEAM_X
    const status = [
      "---------players--------",
      "  id     time ping loss      state   rate adr name",
      "     2 00:12  20  0 active 786432 10.0.0.2:27005 'b' [U:1:39734274]",
      "# 3 \"d\" STEAM_1:0:19867138 01:00 20 0 active",
    ].join("\n");
    assert.ok(steamIdsFromStatus(status).has("76561198000000002"));
    assert.ok(steamIdsFromStatus(status).has("76561198000000004"));
    assert.deepEqual(onlineRosterCount({ cfg, statusJson: null, status, a2sPlayers: 9 }), { count: 2, source: "status" });
    // ни в одном ответе нет SteamID (неизвестный формат) — как раньше, A2S минус GOTV
    assert.deepEqual(onlineRosterCount({ cfg, statusJson: null, status: "Unknown command", a2sPlayers: 5 }), { count: 4, source: "a2s" });
  });

  await test("Автостарт: игрока нет в status_json, но матч видит весь состав — карта стартует; вышел — ждём", async () => {
    const stateDir = path.join(dir, "autostart-blank");
    mkdirSync(path.join(stateDir, "match-configs"), { recursive: true });
    const ids = (from) => Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`7656119800000000${from + i}`, "p"]));
    const cfg = { players_per_team: 5, num_maps: 3, maplist: ["de_dust2", "de_mirage"], team1: { players: ids(0) }, team2: { players: ids(5) } };
    writeFileSync(path.join(stateDir, "match-configs", "m1.json"), JSON.stringify(cfg));
    assert.equal(matchRosterCount(cfg, { team1: { connected_clients: 4 }, team2: { connected_clients: 6 } }), 9);
    assert.equal(matchRosterCount(cfg, null), 0);
    const clients = [...rosterIds(cfg).slice(0, 9).map((steamid64) => ({ steamid64, bot: false })), { steamid64: "0", bot: false, name: "" }];
    const run = async (n1, n2) => {
      const sent = [];
      const auto = createAutostart({ stateDir, log: () => {}, hud: { warmup: async () => {}, clear: async () => {} }, rc: async (_i, c) => (sent.push(c), c === "status_json" ? JSON.stringify({ server: { clients } }) : "") });
      const get5 = { matchid: 7, map_number: 1, gamestate: "warmup", team1: { connected_clients: n1 }, team2: { connected_clients: n2 } };
      const real = Date.now;
      try {
        for (const at of [0, 16_000]) {
          Date.now = () => 1_000_000 + at;
          await auto.tick({ name: "CS2-01" }, { matchid: 7, match_id: "m1", payload: { lobby: true } }, { players: 11 }, get5);
        }
      } finally {
        Date.now = real;
      }
      return sent.includes("css_start");
    };
    assert.equal(await run(5, 5), true);
    assert.equal(await run(5, 4), false);
  });

  await test("Качество игры: строка в минуту с тиками, пингом и потерями; обычный MatchZy не мешает", async () => {
    const status = "   0      BOT    0    0     active      0 'SourceTV'\n65535 [NoChan]    0    0 challenging      0unknown ''\n65282       36   14     active 786432 1.1.1.1:24955 'x'\n   5    01:12   33    6     active 786432 1.2.3.4:5 'a b'";
    assert.deepEqual(parseLoss(status), [{ name: "a b", ping: 33, loss: 6 }]);
    let t = 1_000_000;
    const asked = [];
    const stateDir = path.join(dir, "quality-test");
    let reply = JSON.stringify({ f16: "quality", map: "de_mirage", tps: 64, worst_ms: 20, slow: 0, paused: false, players: [{ id: "76561198000000001", name: "a b", ping: 30 }] });
    const q = createQuality({ stateDir, log: () => {}, now: () => t, rc: async (_i, c) => (asked.push(c), c === "status" ? status : reply) });
    const inst = { name: "CS2-01" };
    const live = { matchid: 9, map_number: 0, gamestate: "live" };
    await q.tick(inst, { matchid: 9 }, { ...live, gamestate: "warmup" });
    assert.equal(asked.length, 0);
    for (let i = 0; i <= 12; i++, t += 5000) await q.tick(inst, { matchid: 9 }, live);
    const rows = readFileSync(path.join(stateDir, "quality", "9.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0].players, [{ id: "76561198000000001", name: "a b", ping: 30, loss: 6, loss_max: 6 }]);
    assert.ok(asked.filter((c) => c === "status").length <= 5);
    reply = "Unknown command 'f16_quality'!";
    for (let i = 0; i <= 13; i++, t += 5000) await q.tick(inst, { matchid: 9 }, live);
    const n = asked.length;
    await q.tick(inst, { matchid: 9 }, live);
    assert.equal(asked.length, n);
  });

  await test("Свой MatchZy: ставится без матчей вместо отдельных плагинов, слушает тумблеры, убрали сборку — всё как было", async () => {
    const serverDir = path.join(dir, "own-srv");
    const f16Dir = path.join(serverDir, "f16");
    const csgo = path.join(serverDir, "game", "csgo");
    const css = path.join(csgo, "addons", "counterstrikesharp");
    const put = (file, text = "x") => (mkdirSync(path.dirname(file), { recursive: true }), writeFileSync(file, text));
    const read = (file) => readFileSync(file, "utf8");
    const plugin = path.join(css, "plugins", "MatchZy");
    put(path.join(plugin, "MatchZy.dll"), "official");
    put(path.join(plugin, "matchzy.db"), "stats");
    for (const d of ["F16Hud", "WeaponPaints", "PMM_WeaponPaints"]) put(path.join(css, "plugins", d, `${d}.dll`));
    put(path.join(css, "plugins", "MenuManagerCore", "menumanager.db"), "choices");
    put(path.join(css, "configs", "core.json"), '{ "FollowCS2ServerGuidelines": false }');
    put(path.join(css, "configs", "plugins", "WeaponPaints", "WeaponPaints.json"), JSON.stringify({ Additional: { SkinEnabled: true } }));
    put(path.join(css, "configs", "plugins", "MenuManagerCore", "MenuManagerCore.json"), JSON.stringify({ DefaultMenu: "PanoramaMenu" }));
    put(path.join(csgo, "addons", "metamod", "multiaddonmanager.vdf"));
    put(path.join(f16Dir, "skins-panorama", "addons", "metamod", "multiaddonmanager.vdf"));
    put(path.join(csgo, "cfg", "multiaddonmanager", "multiaddonmanager.cfg"), 'mm_client_extra_addons "55"');
    const pack = path.join(f16Dir, "matchzy-f16");
    const packPlugin = path.join(pack, "addons", "counterstrikesharp", "plugins", "MatchZy");
    let busy = false;
    const acts = [];
    const ctx = { f16Dir, serverDir, instances: [{ name: "A" }], isRunning: () => true, restart: async (_i, how) => acts.push(how), hasMatches: () => busy, log: () => {} };
    const own = createOwnMatchzy({ ...ctx, tools: createSkins(ctx).tools });
    const go = (on, menu = "panorama") => own.ensure(on, { skin: true }, menu, "55");
    assert.equal(await go(true), false, "no build: the old logic stays in charge");
    put(path.join(packPlugin, "MatchZy.dll"), "f16");
    put(path.join(packPlugin, "parts", "MenuManagerCore", "lang", "ru.json"), "{}");
    put(path.join(packPlugin, "f16.json"), JSON.stringify({ build: "b1", parts: ["hud"], on: [] }));
    busy = true;
    assert.equal(await go(true), true);
    assert.equal(read(path.join(plugin, "MatchZy.dll")), "official", "a match is on: nothing is touched");
    busy = false;
    await go(true);
    assert.deepEqual(acts, ["stop", "start"]);
    assert.equal(read(path.join(plugin, "MatchZy.dll")), "f16");
    assert.equal(read(path.join(plugin, "matchzy.db")), "stats");
    assert.equal(read(path.join(plugin, "parts", "MenuManagerCore", "menumanager.db")), "choices");
    assert.ok(!existsSync(path.join(css, "plugins", "WeaponPaints")) && !existsSync(path.join(css, "plugins", "F16Hud")));
    assert.deepEqual(JSON.parse(read(path.join(plugin, "f16.json"))).on, ["menu", "skins", "window"]);
    await go(true);
    assert.equal(acts.length, 2, "nothing changed: no restart");
    await go(true, "text");
    assert.deepEqual(JSON.parse(read(path.join(plugin, "f16.json"))).on, ["menu", "skins"]);
    assert.ok(!existsSync(path.join(csgo, "addons", "metamod", "multiaddonmanager.vdf")));
    await go(false);
    assert.deepEqual(JSON.parse(read(path.join(plugin, "f16.json"))).on, []);
    assert.match(read(path.join(css, "configs", "core.json")), /: true/);
    await go(true);
    assert.ok(existsSync(path.join(csgo, "addons", "metamod", "multiaddonmanager.vdf")));
    const before = acts.length;
    await go(true);
    assert.equal(acts.length, before);
    rmSync(pack, { recursive: true });
    await go(true);
    assert.equal(read(path.join(plugin, "MatchZy.dll")), "official");
    assert.equal(read(path.join(plugin, "matchzy.db")), "stats");
    assert.equal(await go(true), false, "the old logic takes over again");
  });

  await test("Момент: запасной сервер поднимается, помечен занятым, гаснет, когда игрок ушёл; ошибка его не оставляет", async () => {
    const serverDir = path.join(dir, "moment-srv");
    const marks = new Set();
    const asked = [];
    let running = false, humans = 0, t = 5_000_000, phase = "Off", broken = false;
    const inst = { name: "CS2-04" };
    const m = createMoments({
      serverDir, log: () => {}, now: () => t, sleep: async (ms) => void (t += ms),
      fetchMoment: async (p) => (p.round === 9 ? null : { map: "de_mirage", foes: [{}] }),
      isRunning: () => running, start: async () => void (running = true), stop: async () => void (running = false),
      mark: (n, on) => (on ? marks.add(n) : marks.delete(n)),
      rc: async (_i, c) => {
        asked.push(c);
        if (c === "f16_parts") return asked.filter((x) => x === c).length < 3 ? "" : "F16 MatchZy 1: menu"; // плагин грузится не сразу
        if (c === "status") return `players  : ${humans} humans, 3 bots`;
        if (c === "f16_moment") return `{"f16":"moment","phase":"${phase}"}`;
        if (c.startsWith("f16_moment ")) return broken ? "момент не найден" : ((phase = "Live"), "moment de_mirage r5");
        return "";
      },
    });
    const wish = { analysis: "11111111-1111-4111-8111-111111111111", round: 5, steam_id: "76561198000000001", password: "12 34;quit" };
    assert.equal((await m.run(inst, { ...wish, round: 9 })).ok, false);
    assert.equal(running, false);
    assert.equal((await m.run(inst, wish)).ok, true);
    assert.ok(running && marks.has("CS2-04"));
    assert.ok(asked.includes('sv_password "1234"'), "only digits reach the console");
    humans = 1;
    await m.watch(inst);
    humans = 0;
    await m.watch(inst);
    assert.ok(running);
    t += 4 * 60_000;
    await m.watch(inst);
    assert.ok(!running && !marks.has("CS2-04"));
    broken = true;
    assert.equal((await m.run(inst, wish)).ok, false);
    assert.ok(!running && !marks.size);
  });

  await test("Снимок зависшего сервера: хранятся последние три, ошибка снимка не мешает перезапуску", async () => {
    assert.deepEqual(staleDumps([{ name: "a", at: 1 }, { name: "c", at: 3 }, { name: "b", at: 2 }]), ["a"]);
    const said = [];
    const ctx = { stateDir: path.join(dir, "hang"), inst: { name: "CS2-02", port: 27115 }, log: (s) => said.push(s) };
    assert.match(await captureHang({ ...ctx, run: async () => '{"cpu":0,"threads":90,"mb":12}' }), /CS2-02_.*\.dmp$/);
    assert.equal(await captureHang({ ...ctx, run: async () => { throw new Error("нет"); } }), null);
    assert.match(said[1], /не сделан: нет/);
  });

  await test("Command journal delivers every result past a failure and parks permanent 4xx rejections", async () => {
    const journal = new CommandJournal(path.join(dir, "journal.json"));
    journal.accept([{ id: "a" }, { id: "b" }, { id: "c" }]);
    for (const id of ["a", "b", "c"]) {
      journal.begin(id);
      journal.complete(id, { ok: true, result: id });
    }
    assert.equal(journal.inFlight, 0);
    const sent = [];
    await assert.rejects(
      journal.flush(async (r) => {
        if (r.id === "a") throw Object.assign(new Error("offline"), { status: 503 });
        if (r.id === "b") throw Object.assign(new Error("command not sent"), { status: 409 });
        sent.push(r.id);
      }),
      /offline/,
    );
    assert.deepEqual(sent, ["c"]); // a (временная ошибка) не задержала c
    assert.equal(journal.pendingResults, 1); // b отложен навсегда, a ждёт повтора
    const again = await journal.flush(async (r) => sent.push(r.id));
    assert.deepEqual(again, { sent: 1, parked: 0, failed: 0 });
    assert.equal(journal.pendingResults, 0);
    journal.accept([{ id: "d" }]);
    assert.equal(journal.inFlight, 1);
  });

  await test("Bundle: syntax or missing module rejects the version; good bundle keeps prev/; rollback restores it", async () => {
    const f16 = path.join(dir, "f16");
    const serverDir = path.join(dir, "srv");
    mkdirSync(path.join(f16, "agent"), { recursive: true });
    writeFileSync(path.join(f16, "agent", "agent.mjs"), "// v1\n");
    writeFileSync(path.join(f16, "start.ps1"), "v1");
    writeFileSync(path.join(f16, "bundle-version.txt"), "v1");
    const files = (agentSrc) => [
      { path: "agent/agent.mjs", content: agentSrc },
      { path: "agent/lib.mjs", content: "export const x = 1;\n" },
      { path: "start.ps1", content: "v2" },
      { path: "cfg/f16/instance.cfg", content: "sv_cheats 0" },
    ];
    assert.deepEqual(missingImports('import { x } from "./lib.mjs";\nimport y from "./gone.mjs";', "agent/agent.mjs", new Set(["agent/lib.mjs"])), ["./gone.mjs"]);

    const broken = await installBundle({ f16Dir: f16, serverDir, version: "v2bad", files: files("import { x } from './lib.mjs';\nconst = 1;\n") });
    assert.ok(broken.rejected?.some((p) => p.startsWith("agent/agent.mjs")));
    assert.equal(rejectedBundleVersion(f16).version, "v2bad");
    assert.equal(readFileSync(path.join(f16, "agent", "agent.mjs"), "utf8"), "// v1\n"); // ничего не тронуто
    const missing = await installBundle({ f16Dir: f16, serverDir, version: "v2miss", files: files("import { z } from './nope.mjs';\n") });
    assert.ok(missing.rejected?.some((p) => /nope\.mjs/.test(p)));

    const good = await installBundle({ f16Dir: f16, serverDir, version: "v2", files: files("import { x } from './lib.mjs';\nconsole.log(x);\n") });
    assert.equal(good.version, "v2");
    assert.equal(localBundleVersion(f16), "v2");
    assert.match(readFileSync(path.join(f16, "agent", "agent.mjs"), "utf8"), /lib\.mjs/);
    assert.equal(readFileSync(path.join(f16, "prev", "agent", "agent.mjs"), "utf8"), "// v1\n");
    assert.equal(readFileSync(path.join(serverDir, "game", "csgo", "cfg", "f16", "instance.cfg"), "utf8"), "sv_cheats 0");
    assert.equal(existsSync(path.join(f16, "bundle-staging")), false);

    const back = await rollbackBundle({ f16Dir: f16, serverDir, reason: "test" });
    assert.deepEqual(back, { from: "v2", to: "v1" });
    assert.equal(readFileSync(path.join(f16, "agent", "agent.mjs"), "utf8"), "// v1\n");
    assert.equal(readFileSync(path.join(f16, "start.ps1"), "utf8"), "v1");
    assert.equal(localBundleVersion(f16), "v1");
    assert.equal(rejectedBundleVersion(f16).version, "v2"); // агент не скачает её снова
    assert.equal(await rollbackBundle({ f16Dir: f16, serverDir }), null); // второй откат не нужен
  });
  await test("техпауза: свою паузу команда снимает сразу повторным .tech, соперник снять не может", async () => {
    const stateDir = path.join(dir, "techpause-toggle");
    mkdirSync(stateDir, { recursive: true });
    const inst = { name: "CS2-02", port: 2 };
    const sent = [];
    let t = new Date(2026, 10, 27, 21, 0, 0).getTime();
    const tp = createTechPause({
      stateDir,
      rc: async (_i, c) => (sent.push(c), ""),
      log: () => {},
      now: () => t,
      find: (m) => (Number(m) === 7 ? inst : null),
      teamOf: (_i, id) => (id === "76561197960265739" ? "team1" : id === "76561197960265750" ? "team2" : null),
    });
    const ev = (event, extra = {}) => tp.onMatchzyEvent({ event, matchid: 7, map_number: 0, ...extra }, undefined);
    const stamp = () => { const d = new Date(t); const p = (n) => String(n).padStart(2, "0"); return `L ${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()} - ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}:`; };
    const chat = (n, text, team = false) => tp.onCs2Log("7", `${stamp()} "игрок<3><[U:1:${n}]><CT>" ${team ? "say_team" : "say"} "${text}"\n`);
    await ev("going_live");
    await ev("game_paused", { team: "team1", pause_type: "technical" });
    sent.length = 0;
    await chat(11, ".tech"); // та самая команда, которой пауза взята, дошла по логу позже события
    assert.ok(!sent.includes("css_forceunpause"));
    t += 30_000;
    await chat(22, ".tech"); // соперник
    await chat(22, ".unpause");
    await chat(99, ".tech"); // зритель
    await chat(11, "tech не работает");
    assert.ok(!sent.includes("css_forceunpause"));
    await chat(11, ".tech");
    assert.ok(sent.includes("css_forceunpause"));
    assert.equal(tp.state["CS2-02"].active, null);
    assert.equal(tp.state["CS2-02"].left.team1, 90);
    await ev("game_unpaused", { team: "none", pause_type: "technical" }); // событие от снятия — второй раз не списывает
    assert.equal(tp.state["CS2-02"].left.team1, 90);
    // .unpause своей команды работает так же, в том числе в командном чате; пауза посреди раунда банк не тратит
    await tp.onCs2Log("7", `${stamp()} World triggered "Round_Start"\n`);
    await ev("game_paused", { team: "team2", pause_type: "technical" });
    t += 20_000;
    sent.length = 0;
    await chat(22, "!unpause", true);
    assert.ok(sent.includes("css_forceunpause"));
    assert.equal(tp.state["CS2-02"].left.team2, 120);
    // чужую тактическую паузу .tech не снимает
    await ev("game_paused", { team: "team1", pause_type: "tactical" });
    t += 10_000;
    sent.length = 0;
    await chat(11, ".tech");
    assert.ok(!sent.includes("css_forceunpause"));
  });
  await test("автопауза при вылете: ставится на сбой связи, снимается по возвращении, по .unpause своей команды и по времени", async () => {
    const stateDir = path.join(dir, "dropguard");
    mkdirSync(stateDir, { recursive: true });
    const inst = { name: "CS2-03", port: 3 };
    const sent = [];
    let t = new Date(2026, 10, 27, 21, 0, 0).getTime();
    let lobby = true;
    const make = () => createDropGuard({
      stateDir,
      rc: async (_i, c) => (sent.push(c), ""),
      log: () => {},
      now: () => t,
      find: (m) => (Number(m) === 9 ? inst : null),
      enabled: () => lobby,
      teamOf: (_i, id) => (id === "76561197960265739" || id === "76561197960265740" ? "team1" : id === "76561197960265750" ? "team2" : null),
    });
    let dg = make();
    const ev = (event, extra = {}) => dg.onMatchzyEvent({ event, matchid: 9, map_number: 0, ...extra }, undefined);
    const stamp = () => { const d = new Date(t); const p = (n) => String(n).padStart(2, "0"); return `L ${p(d.getMonth() + 1)}/${p(d.getDate())}/${d.getFullYear()} - ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}:`; };
    const line = (rest) => dg.onCs2Log("9", `${stamp()} ${rest}\n`);
    const who = (n, side = "CT") => `"игрок${n}<3><[U:1:${n}]><${side}>"`;
    const drop = (n, code) => line(`${who(n)} disconnected (reason "NETWORK_DISCONNECT_${code}")`);
    const said = () => sent.filter((c) => c.startsWith("css_asay")).join(" | ");
    const paused = () => sent.includes("css_forcepause");
    const resumed = () => sent.includes("css_forceunpause");
    assert.equal(dropReason("NETWORK_DISCONNECT_TIMEDOUT").kind, "network");
    assert.equal(dropReason("NETWORK_DISCONNECT_DISCONNECT_BY_USER").kind, "self");
    assert.equal(dropReason("NETWORK_DISCONNECT_LOOPSHUTDOWN").kind, null);
    // турнирный матч — автопаузы нет вовсе
    lobby = false;
    await ev("going_live");
    await drop(11, "TIMEDOUT");
    assert.ok(!paused());
    lobby = true;
    await ev("going_live");
    // вышел сам, смена карты, зритель — паузы нет
    await drop(11, "DISCONNECT_BY_USER");
    assert.match(said(), /вышел сам/);
    await drop(11, "LOOPSHUTDOWN");
    await drop(99, "TIMEDOUT");
    assert.ok(!paused());
    // выбило посреди раунда: пауза ставится сразу, время идёт с закупки
    await line(`World triggered "Round_Start"`);
    sent.length = 0;
    await drop(11, "TIMEDOUT");
    assert.ok(paused());
    assert.match(said(), /игрок11 вылетел: пропала связь.*3:00 с начала следующего раунда/);
    await ev("game_paused", { team: "none", pause_type: "admin" });
    t += 40_000;
    await dg.tick([inst]);
    await line("Starting Freeze period");
    t += 30_000;
    dg = make(); // агент перезапустился — пауза и счёт времени на месте
    await dg.tick([inst]);
    assert.ok(!resumed());
    // второй вылет при стоящей паузе — новой паузы нет
    sent.length = 0;
    await drop(12, "STEAM_LOGON");
    assert.ok(!paused());
    assert.match(said(), /Пауза уже стоит/);
    // игрок вернулся — через 5 секунд игра продолжается, списано 35 секунд закупки
    sent.length = 0;
    await line(`${who(11, "")} entered the game`);
    await dg.tick([inst]);
    assert.ok(!resumed());
    t += 5_000;
    await dg.tick([inst]);
    assert.ok(resumed());
    assert.match(said(), /игрок11 вернулся.*2:25/);
    assert.equal(dg.state["CS2-03"].left.team1, 145);
    await ev("game_unpaused", { team: "none", pause_type: "admin" });
    assert.equal(dg.state["CS2-03"].left.team1, 145);
    // своя команда пишет .unpause — играют без него; соперник снять не может
    sent.length = 0;
    await drop(11, "TIMEDOUT");
    await ev("game_paused", { team: "none", pause_type: "admin" });
    t += 20_000;
    await line(`${who(50, "TERRORIST")} say ".unpause"`);
    assert.ok(!resumed());
    await line(`${who(12)} say_team ".unpause"`);
    assert.ok(resumed());
    assert.equal(dg.state["CS2-03"].left.team1, 125);
    await ev("game_unpaused", { team: "none", pause_type: "admin" });
    // при чужой паузе (тактической) автопаузу не ставим
    await ev("game_paused", { team: "team2", pause_type: "tactical" });
    sent.length = 0;
    await drop(12, "TIMEDOUT");
    assert.ok(!paused());
    await ev("game_unpaused", { team: "team2", pause_type: "tactical" });
    // время вышло — пауза снимается сама, дальше у команды автопаузы на этой карте нет
    sent.length = 0;
    await drop(12, "TIMEDOUT");
    assert.ok(paused());
    t += 125_000;
    await dg.tick([inst]);
    assert.ok(resumed());
    assert.match(said(), /Время автопаузы вышло/);
    await ev("game_unpaused", { team: "none", pause_type: "admin" });
    sent.length = 0;
    await drop(11, "TIMEDOUT");
    assert.ok(!paused());
    assert.match(said(), /вышло — можно взять \.tech/);
    // у соперника свой запас; новая карта — запас новый
    assert.equal(dg.state["CS2-03"].left.team2, 180);
    await dg.onMatchzyEvent({ event: "map_result", matchid: 9, map_number: 0 }, undefined);
    await dg.onMatchzyEvent({ event: "going_live", matchid: 9, map_number: 1 }, undefined);
    assert.equal(dg.state["CS2-03"].left.team1, 180);
  });
  await test("техпауза: банк 2 минуты на команду на карту, остаток переносится, по нулю пауза снимается", async () => {
    const stateDir = path.join(dir, "techpause");
    mkdirSync(stateDir, { recursive: true });
    const inst = { name: "CS2-01", port: 1 };
    const sent = [];
    let t = 1_000_000;
    const make = () => createTechPause({ stateDir, rc: async (_i, c) => (sent.push(c), ""), log: () => {}, now: () => t, find: (m, token) => (Number(m) === 5 && (token === undefined || token === "tok") ? inst : null), teamName: (_i, team) => (team === "team1" ? "Альфа" : "Бета") });
    let tp = make();
    const ev = (event, extra = {}) => tp.onMatchzyEvent({ event, matchid: 5, map_number: 0, ...extra }, "tok");
    const said = () => sent.filter((c) => c.startsWith("css_asay")).join(" | ");
    await ev("going_live");
    assert.ok(sent.some((c) => /matchzy_max_tech_pauses 0/.test(c)));
    // чужой токен — событие не наше
    await tp.onMatchzyEvent({ event: "game_paused", matchid: 5, map_number: 0, team: "team1", pause_type: "technical" }, "чужой");
    assert.equal(tp.state["CS2-01"].active, null);
    // пауза посреди раунда: время идёт только с закупки
    await tp.onCs2Log("5", 'L 11/26/2026 - 20:00:00: World triggered "Round_Start"\n');
    sent.length = 0;
    await ev("game_paused", { team: "team1", pause_type: "technical" });
    assert.ok(sent.includes("matchzy_tech_pause_time 120"));
    assert.match(said(), /Альфа.*2:00.*следующего раунда/);
    t += 40_000; // раунд доигрывают — банк не тратится
    await tp.tick([inst]);
    await tp.onCs2Log("5", "L 11/26/2026 - 20:00:40: Starting Freeze period\n");
    t += 35_000;
    await tp.tick([inst]);
    sent.length = 0;
    await ev("game_unpaused", { team: "team1", pause_type: "technical" });
    assert.equal(tp.state["CS2-01"].left.team1, 85);
    assert.match(said(), /Альфа.*1:25/);
    // тактический перерыв и пауза админа в банк не идут
    await ev("game_paused", { team: "team1", pause_type: "tactical" });
    t += 30_000;
    await ev("game_unpaused", { team: "team1", pause_type: "tactical" });
    assert.equal(tp.state["CS2-01"].left.team1, 85);
    // вторая пауза той же команды — в закупке, агент за это время перезапустился
    sent.length = 0;
    await ev("game_paused", { team: "team1", pause_type: "technical" });
    assert.ok(sent.includes("matchzy_tech_pause_time 85"));
    tp = make();
    t += 26_000;
    await tp.tick([inst]);
    assert.match(said(), /осталось 0:59/);
    t += 30_000;
    await tp.tick([inst]);
    assert.match(said(), /осталось 0:29/);
    t += 29_000;
    sent.length = 0;
    await tp.tick([inst]);
    assert.ok(sent.includes("css_forceunpause"));
    assert.equal(tp.state["CS2-01"].left.team1, 0);
    await ev("game_unpaused", { team: "none", pause_type: "technical" }); // событие от снятия — списывать нечего
    // банк пуст — .tech снимается сразу; у соперника свой банк цел
    sent.length = 0;
    await ev("game_paused", { team: "team1", pause_type: "technical" });
    assert.ok(sent.includes("css_forceunpause"));
    assert.match(said(), /израсходовано/);
    assert.equal(tp.state["CS2-01"].left.team2, 120);
    // следующая карта — банк новый
    await tp.onMatchzyEvent({ event: "going_live", matchid: 5, map_number: 1 }, "tok");
    assert.deepEqual(tp.state["CS2-01"].left, { team1: 120, team2: 120 });
  });
  await test("enforce: в ножевом раунде деньги и закупку не возвращает, в игре — возвращает", async () => {
    const stateDir = path.join(dir, "enforce");
    mkdirSync(stateDir, { recursive: true });
    const inst = { name: "CS2-01" };
    // сервер в ноже: knife.cfg поставил потолок денег 0 и фризтайм 10, голос сбит
    const server = { mp_maxmoney: 0, mp_freezetime: 10, sv_alltalk: 0 };
    const sent = [];
    const rc = async (_i, cmd) => {
      if (/ \d/.test(cmd)) { sent.push(cmd); return ""; }
      return cmd.split(";").map((n) => `${n} = ${server[n]}`).join("\n");
    };
    const enforce = createEnforce({ stateDir, instances: [inst], rc, log: () => {} });
    enforce.set(inst, { matchid: 7, cvars: { mp_maxmoney: 16000, mp_freezetime: 20, sv_alltalk: 1 } }, "t");
    await enforce.apply(inst, { matchid: 7, gamestate: "knife", map_number: 0 });
    assert.deepEqual(sent, ["sv_alltalk 1"]);
    sent.length = 0;
    await enforce.apply(inst, { matchid: 7, gamestate: "waiting_for_knife_decision", map_number: 0 });
    assert.deepEqual(sent, ["sv_alltalk 1"]);
    sent.length = 0;
    await enforce.apply(inst, { matchid: 7, gamestate: "live", map_number: 0 });
    assert.deepEqual(sent, ["mp_maxmoney 16000;mp_freezetime 20;sv_alltalk 1"]);
  });

  await test("запись демо: агент даёт tv_record с путём от game/csgo на начале карты и tv_stoprecord в конце", async () => {
    const sent = [];
    const recorder = createRecorder({ rc: async (_inst, command) => (sent.push(command), command === "tv_stoprecord" ? 'Completed SourceTV demo "x"' : ""), log: () => {} });
    const inst = { name: "CS2-01" };
    const a = { matchid: 1000057 };
    const info = { map: "de_mirage" };
    assert.match(demoFileName(1000057, 0, "de_mirage", new Date(2026, 10, 22, 18, 27, 53)), /^2026-11-22_18-27-53_1000057_map0_de_mirage\.dem$/);
    await recorder.tick(inst, a, { matchid: 1000057, gamestate: "warmup", map_number: 0 }, info);
    assert.deepEqual(sent, []);
    await recorder.tick(inst, a, { matchid: 1000057, gamestate: "knife", map_number: 0 }, info);
    assert.equal(sent.length, 1);
    assert.match(sent[0], /^tv_record MatchZy\/\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_1000057_map0_de_mirage\.dem$/);
    // та же карта — второй tv_record не шлём (он оборвал бы запись); сервер молчит — запись не трогаем
    await recorder.tick(inst, a, { matchid: 1000057, gamestate: "live", map_number: 0 }, info);
    await recorder.tick(inst, a, null, info);
    assert.equal(sent.length, 1);
    // следующая карта: разминка — стоп, игра — новый файл с её номером
    await recorder.tick(inst, a, { matchid: 1000057, gamestate: "warmup", map_number: 1 }, { map: "de_nuke" });
    assert.equal(sent[1], "tv_stoprecord");
    await recorder.tick(inst, a, { matchid: 1000057, gamestate: "live", map_number: 1 }, { map: "de_nuke" });
    assert.match(sent[2], /_1000057_map1_de_nuke\.dem$/);
    await recorder.tick(inst, a, { matchid: null, gamestate: "none", map_number: null }, info);
    assert.equal(sent[3], "tv_stoprecord");
    // чужой матч на сервере (без назначения) не пишем
    await recorder.tick(inst, undefined, { matchid: 5, gamestate: "live", map_number: 0 }, info);
    assert.equal(sent.length, 4);
  });
  await test("подъём между картами серии: матч возвращается на свою карту со счётом серии, а не на первую при 0:0", async () => {
    const root = path.join(dir, "recovery");
    const stateDir = path.join(root, "state");
    const backups = path.join(root, "server", "game", "csgo", "MatchZyDataBackup");
    mkdirSync(path.join(stateDir, "match-configs"), { recursive: true });
    mkdirSync(backups, { recursive: true });
    writeFileSync(path.join(stateDir, "match-configs", "game-1.json"), JSON.stringify({ num_maps: 5, maplist: ["de_mirage", "de_dust2", "de_ancient", "de_anubis", "de_nuke"] }));
    const team = (name, score) => JSON.stringify({ teamName: name, teamPlayers: { 1: "a" }, seriesScore: score });
    const backup = (map, round) => ({
      matchid: "77", map_name: "de_ancient", mapnumber: String(map), round, team1: team("A", 1), team2: team("B", 1),
      team1_score: "12", team2_score: "5", team1_series_score: "1", team2_series_score: "1", bomb_stats: '{"1":[3,2]}',
      match_loaded: "True", match_config: JSON.stringify({ MatchId: 77, NumMaps: 5, CurrentMapNumber: map }), valve_backup: "",
    });
    writeFileSync(path.join(backups, "matchzy_77_1_round20.json"), JSON.stringify(backup(1, "20")));
    writeFileSync(path.join(backups, "matchzy_77_2_round17.json"), JSON.stringify(backup(2, "17")));
    writeFileSync(path.join(backups, "matchzy_78_4_round03.json"), JSON.stringify(backup(4, "03")));
    assert.equal(latestMatchBackup(backups, 77), "matchzy_77_2_round17.json");

    const made = seriesBackup(backup(2, "17"), { mapNumber: 3, mapName: "de_anubis", s1: 2, s2: 1 });
    assert.equal(made.mapnumber, "3");
    assert.equal(made.map_name, "de_anubis");
    assert.equal(JSON.parse(made.team1).seriesScore, 2);
    assert.equal(JSON.parse(made.team2).seriesScore, 1);
    assert.equal(JSON.parse(made.match_config).CurrentMapNumber, 3);
    assert.equal(made.team1_score, "0");
    assert.match(made.valve_backup, /\{\s*\}\s*$/);

    // поддельный сервер: после загрузки матча — первая карта 0:0; бэкап серии переводит его на карту из файла
    let server = { gamestate: "none", matchid: null, map_number: null, team1: { series_score: 0 }, team2: { series_score: 0 } };
    const sent = [];
    let seenFile = null;
    const rc = async (_inst, command) => {
      sent.push(command);
      if (command === "get5_status") return JSON.stringify(server);
      const m = /^matchzy_loadbackup (\S+)$/.exec(command);
      if (m) {
        const b = JSON.parse(readFileSync(path.join(backups, path.basename(m[1])), "utf8"));
        seenFile = path.basename(m[1]);
        if (!b.valve_backup) return "нет данных раунда"; // как настоящий MatchZy: без данных раунда бэкап не берёт
        server = { gamestate: "pending_restore", matchid: 77, map_number: Number(b.mapnumber), team1: { series_score: Number(b.team1_series_score) }, team2: { series_score: Number(b.team2_series_score) } };
        return "";
      }
      return "";
    };
    const events = [];
    const recovery = createRecovery({
      stateDir, serverDir: path.join(root, "server"), rc, a2sInfo: async () => null, log: () => {},
      runStart: async () => {}, inLane: (_n, fn) => fn(),
      loadMatch: async () => ((server = { gamestate: "warmup", matchid: 77, map_number: 0, team1: { series_score: 0 }, team2: { series_score: 0 } }), { ok: true, result: "" }),
    });
    const inst = { name: "CS2-01", port: 27015 };
    recovery.assign(inst, { matchzy_id: 77, match_id: "game-1" });
    // третья карта сыграна, сервер стоит в разминке четвёртой при 2:1
    recovery.track(inst, true, { gamestate: "live", matchid: 77, map_number: 2, team1: { series_score: 1 }, team2: { series_score: 1 } });
    recovery.track(inst, true, { gamestate: "warmup", matchid: 77, map_number: 3, team1: { series_score: 2 }, team2: { series_score: 1 } });
    assert.deepEqual(recovery.assignments["CS2-01"].pos, { map: 3, s1: 2, s2: 1 });
    assert.equal(recovery.holding("CS2-01"), null);

    const r = await recovery.recoverNow(inst, { reason: "maintenance" });
    assert.equal(r.ok, true, r.result);
    assert.match(r.result, /обслуживанием.*серия продолжается: карта 4, счёт серии 2:1/);
    assert.equal(seenFile, "f16_series_77_3.json");
    assert.deepEqual([server.gamestate, server.map_number, server.team1.series_score, server.team2.series_score], ["pending_restore", 3, 2, 1]);
    assert.equal(existsSync(path.join(backups, "f16_series_77_3.json")), false, "файл серии должен быть удалён до старта карты");
    assert.equal(sent.some((c) => /matchzy_loadbackup .*round17/.test(c)), false, "раунд сыгранной карты восстанавливать нельзя");
    void events;

    // падение посреди карты, а данных раунда нет: серия всё равно встаёт на свою карту
    recovery.track(inst, true, { gamestate: "live", matchid: 77, map_number: 2, team1: { series_score: 1 }, team2: { series_score: 1 } });
    sent.length = 0;
    const r2 = await recovery.recoverNow(inst, { reason: "crash" });
    assert.equal(r2.ok, true, r2.result);
    assert.match(r2.result, /карта 3, счёт серии 1:1.*Раунд восстановить не удалось/);
    assert.equal(server.map_number, 2);
  });
  await test("Hung server: restarted after 75 s of silence, but not while starting up, busy with a command, or stopped", async () => {
    let t = 0;
    const hung = [];
    const guard = createHangGuard({ onHang: (n) => hung.push(n), now: () => t });
    const tick = (name, o, ms = 5000) => ((t += ms), guard.observe(name, { running: true, ...o }));
    // только что запущен и ещё ни разу не ответил — ждём шесть минут, а не 75 секунд
    for (let i = 0; i < 60; i++) tick("A", { answered: false });
    await Promise.resolve();
    assert.deepEqual(hung, []);
    tick("A", { answered: true });
    // молчит во время команды сайта — время не идёт
    for (let i = 0; i < 60; i++) tick("A", { answered: false, skip: true });
    for (let i = 0; i < 14; i++) tick("A", { answered: false });
    await Promise.resolve();
    assert.deepEqual(hung, [], "70 s of silence is not enough");
    tick("A", { answered: true });
    for (let i = 0; i < 16; i++) tick("A", { answered: false });
    await Promise.resolve();
    assert.deepEqual(hung, ["A"]);
    // после перезапуска счёт — с первого ответа нового процесса, второй раз подряд не стреляет
    for (let i = 0; i < 60; i++) tick("A", { answered: false });
    await Promise.resolve();
    assert.deepEqual(hung, ["A"]);
    // остановленный сервер забыт
    tick("B", { answered: true });
    guard.observe("B", { running: false });
    for (let i = 0; i < 60; i++) tick("B", { answered: false });
    await Promise.resolve();
    assert.deepEqual(hung, ["A"]);
    // агент запустился рядом с уже зависшим сервером: ответа не было ни разу — перезапуск через шесть минут
    for (let i = 0; i < 74; i++) tick("C", { answered: false });
    await Promise.resolve();
    assert.deepEqual(hung, ["A", "C"]);
  });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(`\nВСЕ ПРОВЕРКИ ПРОЙДЕНЫ (${checks})`);
