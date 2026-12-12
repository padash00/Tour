// F16 Server Agent — работает на серверном ПК.
// Сам устанавливает исходящее HTTPS-соединение с сайтом (входящие из интернета не нужны):
// раз в 5 секунд отправляет состояние инстансов CS2 и получает команды.
//
// Три независимых цикла — медленный сервер или долгая команда не останавливают связь с сайтом:
//   - опрос инстансов: у каждого инстанса свой цикл (A2S, get5_status, удержание настроек, автостарт);
//   - синхронизация с сайтом: отчёт из последних результатов опроса, приём команд;
//   - обслуживание раз в минуту: версии, диск, UPnP, плагин F16Hud, брандмауэр.
// Команды сайта выполняются параллельно на разных инстансах и строго по очереди на одном (recovery.mjs
// тоже идёт через эту очередь). Команда, не уложившаяся в срок, отчитывается тайм-аутом, но следующая
// команда того же инстанса ждёт, пока она действительно закончится.
//
// Защита от сбоев:
//   - буфер событий (relay.mjs): MatchZy и HTTP-лог CS2 шлют события агенту, он хранит их на диске
//     и досылает на сайт — обрыв интернета не теряет счёт и статистику;
//   - автоподъём (recovery.mjs): если CS2 с назначенным матчем упал, агент запускает его, загружает матч заново
//     и восстанавливает последний раунд из бэкапа MatchZy, админам уходит уведомление;
//   - самообновление (bundle.mjs): проверка кода до установки, откат службой, не во время матча;
//   - версия CS2 и ожидающая перезагрузка Windows уходят на сайт для предупреждений в F16 Control.
//
// Конфиг: D:\cs2server\f16\agent.json  { "siteUrl": "...", "token": "...", "lanIp": "192.168.0.159", "relayPort": 27099,
//   "demoPort": 27100, "demoRateMbit": 40, "demoIdleRateMbit": 200 }  — "demos": false выключает раздачу демо
// Запуск:  node agent.mjs   (или D:\cs2server\F16-agent.bat)

import { createLiveRelay } from "./live.mjs";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAutostart } from "./autostart.mjs";
import { createRecorder } from "./recorder.mjs";
import { createDemos } from "./demos.mjs";
import { UPDATE_EXIT_CODE, applyBundle, localBundleVersion, rejectedBundleVersion } from "./bundle.mjs";
import { cs2Patch, rebootPending, selfCheck } from "./checks.mjs";
import { CommandJournal } from "./command-journal.mjs";
import { createEnforce } from "./enforce.mjs";
import { createHousekeeping } from "./housekeeping.mjs";
import { createHud, readMatchConfig } from "./hud.mjs";
import { a2sInfo, parseGet5, rcon } from "./lib.mjs";
import { cs2Build, prefetchMaps, readVersions, restartAll, updateCs2, updatePlugins } from "./maintenance.mjs";
import { createMatchLoader } from "./match-load.mjs";
import { createRecovery, latestBackup } from "./recovery.mjs";
import { createRelay } from "./relay.mjs";
import { createSkins } from "./skins.mjs";
import { createCs2Ref } from "./cs2ref.mjs";
import { createOwnMatchzy } from "./own-matchzy.mjs";
import { createSkinSync } from "./skin-sync.mjs";
import { createTechPause } from "./techpause.mjs";
import { createDropGuard } from "./dropguard.mjs";
import { createHangGuard } from "./hangguard.mjs";
import { captureHang } from "./hangdump.mjs";
import { createQuality } from "./quality.mjs";
import { createMoments } from "./moments.mjs";
import { ensureUpnp } from "./upnp.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const SERVER_DIR = process.env.F16_SERVER_DIR ?? "D:\\cs2server";
const F16_DIR = path.join(SERVER_DIR, "f16");
const readJson = (p) => JSON.parse(readFileSync(p, "utf8").replace(/^\uFEFF/, ""));

// для живых тестов: свой конфиг, отдельная папка состояния и подмножество инстансов (на ПК работает настоящий агент)
const config = readJson(process.env.F16_AGENT_CONFIG ?? path.join(F16_DIR, "agent.json"));
const STATE_DIR = process.env.F16_STATE_DIR ?? F16_DIR;
mkdirSync(STATE_DIR, { recursive: true });
const commandJournal = new CommandJournal(path.join(STATE_DIR, "command-journal.json"));
const flushCommandResults = () => commandJournal.flush((reply) => api("/api/agent/ack", reply));
const secrets = readJson(path.join(SERVER_DIR, "f16-secrets.json"));
const instancesCsv = existsSync(path.join(F16_DIR, "instances.csv"))
  ? path.join(F16_DIR, "instances.csv")
  : path.join(here, "..", "instances.csv");
const INSTANCES = readFileSync(instancesCsv, "utf8")
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((l) => {
    const [name, port, role] = l.split(",");
    return { name, port: Number(port), role };
  })
  .filter((i) => !process.env.F16_ONLY || process.env.F16_ONLY.split(",").includes(i.name));
const START_PS1 = path.join(F16_DIR, "start.ps1");
const STEAMCMD_DIR = config.steamcmdDir ?? "D:\\SteamCMD";

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const INTERVAL_MS = 5000;
const SNAPSHOT_FRESH_MS = 20_000; // старее — инстанс в отчёт не попадает, сайт увидит, что данных нет
const rc = (inst, command, opts) => rcon(inst.port, secrets.rcon, command, opts);

let busy = null; // долгая команда обслуживания всего хоста (обновление CS2/плагинов, проверка)
const busyInstances = new Map(); // инстанс → чем занят вне очереди команд (прогрев карт)
let prefetching = false;

// ───────────────────────── очереди команд по инстансам

const lanes = new Map(); // инстанс → хвост очереди
const laneActive = new Map(); // инстанс → тип выполняемой команды

/** Выполнить fn в очереди инстанса: на одном инстансе — строго по одной, на разных — параллельно */
function inLane(name, fn) {
  const prev = lanes.get(name) ?? Promise.resolve();
  const next = prev.then(() => fn());
  const tail = next.catch(() => {});
  lanes.set(name, tail);
  tail.then(() => {
    if (lanes.get(name) === tail) lanes.delete(name);
  });
  return next;
}

// ───────────────────────── модули

const enforce = createEnforce({ stateDir: STATE_DIR, instances: INSTANCES, rc, log });
// F16 Guard: MatchZy раз в несколько секунд спрашивает про игроков сервера; одинаковые запросы разных серверов — из кэша
const guardCache = new Map();
async function guardCheck(ids, strict = false) {
  const key = [...ids].sort().join(",") + (strict ? "|strict" : "");
  const hit = guardCache.get(key);
  if (hit && Date.now() - hit.at < 3000) return hit.r;
  const res = await fetch(`${config.siteUrl}/api/agent/guard?steam=${[...ids].sort().join(",")}${strict ? "&strict=1" : ""}`, { headers: { Authorization: `Bearer ${config.token}` }, signal: AbortSignal.timeout(4000) });
  if (!res.ok) return null;
  const r = await res.json();
  guardCache.set(key, { at: Date.now(), r });
  if (guardCache.size > 200) guardCache.clear();
  return r;
}

const relay = createRelay({ port: Number(config.relayPort ?? 27099), dir: STATE_DIR, siteUrl: config.siteUrl, log, onGuard: guardCheck, agentToken: config.token, onMatchzyEvent: async (ev, token) => {
    await enforce.onMatchzyEvent(ev, token);
    await techPause.onMatchzyEvent(ev, token);
    await dropGuard.onMatchzyEvent(ev, token);
  },
  onCs2Log: async (matchid, body) => {
    await techPause.onCs2Log(matchid, body);
    await dropGuard.onCs2Log(matchid, body);
  },
});
const loader = createMatchLoader({ rc, relay, enforce, log });
const recovery = createRecovery({
  stateDir: STATE_DIR,
  serverDir: SERVER_DIR,
  rc,
  a2sInfo,
  log,
  runStart: runStartScript,
  loadMatch: loader.loadMatch,
  inLane,
});
const hud = createHud({ serverDir: SERVER_DIR, stateDir: STATE_DIR, siteUrl: config.siteUrl, instances: INSTANCES, rc, log });
const autostart = createAutostart({ stateDir: STATE_DIR, rc, log, hud });
const quality = createQuality({ stateDir: STATE_DIR, rc, log });
// банк техпаузы: 2 минуты на команду на карту (techpause.mjs)
const findByMatch = (matchid, token) => INSTANCES.find((i) => {
  const a = recovery.assignments[i.name];
  return !!a && a.matchid === Number(matchid) && (token === undefined || a.payload?.header_value === token);
});
const teamOf = (inst, steamId) => {
  const cfg = readMatchConfig(STATE_DIR, recovery.assignments[inst.name]?.match_id);
  return ["team1", "team2"].find((team) => cfg?.[team]?.players && steamId in cfg[team].players) ?? null;
};
const techPause = createTechPause({
  stateDir: STATE_DIR,
  rc,
  log,
  find: findByMatch,
  teamName: (inst, team) => readMatchConfig(STATE_DIR, recovery.assignments[inst.name]?.match_id)?.[team]?.name ?? null,
  teamOf,
});
// автопауза при вылете игрока — только игры лобби (dropguard.mjs)
const dropGuard = createDropGuard({ stateDir: STATE_DIR, rc, log, find: findByMatch, teamOf, enabled: (inst) => !!recovery.assignments[inst.name]?.payload?.lobby });
setInterval(() => techPause.tick(INSTANCES).catch((e) => log(`техпауза: ${e?.message ?? e}`)), 1000);
// эталон файлов CS2 для античита: клиентская сборка на этом ПК → сайт (cs2ref.mjs)
createCs2Ref({ stateDir: STATE_DIR, siteUrl: config.siteUrl, token: config.token, log }).start();
setInterval(() => dropGuard.tick(INSTANCES).catch((e) => log(`автопауза: ${e?.message ?? e}`)), 1000);
// запись демо карт ведёт агент: tv_record от MatchZy с полным путём CS2 не принимает (recorder.mjs)
const recorder = config.demos === false ? null : createRecorder({ rc, log });
const housekeeping = createHousekeeping({
  serverDir: SERVER_DIR,
  f16Dir: F16_DIR,
  stateDir: STATE_DIR,
  instances: INSTANCES,
  rc,
  log,
  activeMatchIds: () => new Set(Object.values(recovery.assignments).map((a) => String(a.matchid))),
  rconPassword: secrets.rcon,
});
// Демо карт: список для сайта и раздача игрокам по подписанным ссылкам (demos.mjs)
const DEMO_PORT = Number(config.demoPort ?? 27100);
const demos = config.demos === false ? null : createDemos({
  dir: path.join(SERVER_DIR, "game", "csgo", "MatchZy"),
  port: DEMO_PORT,
  token: config.token,
  rateMbit: config.demoRateMbit,
  idleRateMbit: config.demoIdleRateMbit,
  // идёт хоть один матч — раздача притормаживает, чтобы не мешать игре
  busy: () => Object.keys(recovery.assignments).length > 0,
  // карта ещё идёт на каком-то сервере — её запись не закончена
  isLive: (matchid, map) => Object.values(snapshots).some((s) => s.report.get5?.matchid === matchid && s.report.get5?.map_number === map),
  log,
});
let demosSent = { key: "", at: 0 };
try {
  housekeeping.ensureInstanceCfgs();
} catch (e) {
  log(`конфиги инстансов: ${e.message}`);
}

// ───────────────────────── процессы CS2

/** Список cs2.exe. null — получить не удалось (тайм-аут PowerShell): это «неизвестно», а не «все упали» */
function listCs2Processes() {
  return new Promise((resolve) => {
    execFile(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        "Get-CimInstance Win32_Process -Filter \"Name='cs2.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress",
      ],
      { windowsHide: true, timeout: 10000 },
      (err, stdout) => {
        if (err) return resolve(null);
        if (!stdout.trim()) return resolve([]); // процессов нет
        try {
          const v = JSON.parse(stdout);
          resolve(Array.isArray(v) ? v : [v]);
        } catch {
          resolve(null);
        }
      },
    );
  });
}

// один запрос списка процессов на все циклы инстансов (PowerShell запускается не чаще раза в 4 с)
let procsCache = { at: 0, value: null, pending: null };
function cs2Processes() {
  if (Date.now() - procsCache.at < 4000) return Promise.resolve(procsCache.value);
  procsCache.pending ??= listCs2Processes().then((value) => {
    procsCache = { at: Date.now(), value, pending: null };
    return value;
  });
  return procsCache.pending;
}

const isRunning = (procs, inst) => procs.some((p) => new RegExp(`-port ${inst.port}(\\s|$)`).test(p.CommandLine ?? ""));

// ───────────────────────── опрос инстансов

const snapshots = {}; // { [instance]: { at, report } }
// Вход на серверы для всех (настройка сайта «Пускать на серверы всех»). Применяем при изменении,
// после перезапуска сервера и раз в 5 минут (MatchZy может вернуть значения из своего конфига)
let openJoin = true;
// скины F16 (тумблер «Скины на серверах»): null — сайт ещё не ответил
let skinsWanted = null;
let skinParts = null;
let skinsMenu = "text"; // меню скинов: «text» или «panorama» (окна F16)
let uiAddon = ""; // номер аддона окон F16 в Workshop // какие виды скинов разрешены (скины, ножи, перчатки, агенты, музыка, значки)
const openJoinApplied = new Map(); // инстанс → { value, at, uptime }
async function applyOpenJoin(inst) {
  const prev = openJoinApplied.get(inst.name);
  if (prev && prev.value === openJoin && Date.now() - prev.at < 5 * 60_000) return;
  await rc(inst, `matchzy_kick_when_no_match_loaded ${openJoin ? "false" : "true"};mp_allowspectators 1`);
  openJoinApplied.set(inst.name, { value: openJoin, at: Date.now() });
  if (prev?.value !== undefined && prev.value !== openJoin) log(`вход на ${inst.name}: ${openJoin ? "для всех" : "только матч"}`);
}

async function probeInstance(inst) {
  const procs = await cs2Processes();
  let running = procs ? isRunning(procs, inst) : null;
  if (running === false) {
    hangGuard.observe(inst.name, { running: false });
    openJoinApplied.delete(inst.name);
    recorder?.forget(inst.name); // процесса нет — запись оборвалась; после подъёма карта пишется новой частью
    // идёт обслуживание хоста (обновление CS2/плагинов, перезапуск) — серверы остановлены нарочно, это не падение:
    // автоподъём посреди обновления запускает cs2.exe и блокирует файлы SteamCMD и install.ps1
    if (!busy) recovery.track(inst, false, null);
    snapshots[inst.name] = { at: Date.now(), report: { name: inst.name, running: false } };
    return;
  }
  const [info, status] = await Promise.all([
    a2sInfo(inst.port),
    rc(inst, "get5_status").catch(() => null),
  ]);
  if (running === null) {
    // списка процессов нет — судим по ответам самого сервера; молчит — состояние неизвестно, в отчёт не идёт
    if (!info && status == null) return;
    running = true;
  }
  const get5 = parseGet5(status);
  const maintenance = busyInstances.get(inst.name);
  hangGuard.observe(inst.name, {
    running: true,
    answered: status != null,
    skip: !!busy || !!maintenance || laneActive.has(inst.name) || recovery.recovering.has(inst.name),
  });
  // get5_status не ответил, идёт команда сайта или подъём — лишних RCON-запросов не шлём
  const quiet = status == null || laneActive.has(inst.name) || recovery.recovering.has(inst.name) || !!maintenance;
  if (!quiet) await enforce.apply(inst, get5).catch(() => {});
  if (!quiet) await applyOpenJoin(inst).catch(() => {});
  // обслуживание хоста: серверы только что запущены без матча — назначение не снимаем, матч вернёт reloadAssigned
  const restarting = RESTARTING_COMMANDS.includes(busy);
  if (!restarting) recovery.track(inst, true, get5);
  // матч возвращается на сервер (подъём после падения или обслуживания): для сайта он не «пропал с сервера»
  const held = recovery.holding(inst.name) ?? (restarting ? (recovery.assignments[inst.name]?.matchid ?? null) : null);
  if (!quiet) await autostart.tick(inst, recovery.assignments[inst.name], info, get5).catch((e) => log(`автостарт ${inst.name}: ${e.message}`));
  if (!quiet) await quality.tick(inst, recovery.assignments[inst.name], get5).catch(() => {});
  if (!quiet && recorder) await recorder.tick(inst, recovery.assignments[inst.name], get5, info).catch((e) => log(`демо ${inst.name}: ${e.message}`));
  snapshots[inst.name] = {
    at: Date.now(),
    report: {
      name: inst.name,
      running: true,
      map: info?.map ?? null,
      players: info?.players ?? null,
      // сервер занят прогревом карт: для сайта он не свободен, матч на него не назначат
      get5: maintenance
        ? { gamestate: "maintenance", matchid: null, map_number: null }
        : held != null
        ? { gamestate: "maintenance", matchid: held, map_number: null }
        : get5 && { gamestate: get5.gamestate, matchid: get5.matchid, map_number: get5.map_number },
    },
  };
}

// зависший сервер (процесс жив, на команды не отвечает) — перезапуск; с назначенным матчем матч возвращается на место
const hangGuard = createHangGuard({
  log,
  onHang: (name) =>
    inLane(name, async () => {
      const inst = INSTANCES.find((i) => i.name === name);
      if (!inst || busy) return;
      await captureHang({ stateDir: STATE_DIR, inst, log });
      if (recovery.assignments[name]) return recovery.recoverNow(inst, { reason: "hang" });
      openJoinApplied.delete(name);
      autostart.forget(name);
      recorder?.forget(name);
      hud.forget(name);
      await runStartScript(name, true);
      await sleep(3000);
      return runStartScript(name, false);
    }),
});

async function probeLoop(inst) {
  for (;;) {
    const started = Date.now();
    try {
      await probeInstance(inst);
    } catch (e) {
      log(`опрос ${inst.name}: ${e?.message ?? e}`);
    }
    await sleep(Math.max(1000, INTERVAL_MS - (Date.now() - started)));
  }
}

// ───────────────────────── состояние хоста

let hostInfo = {};
let hostCpu = null;
let hostInfoAt = 0;
let hostRefreshing = null;
const rtts = [];
const siteRtt = () => (rtts.length ? Math.round(rtts.reduce((a, b) => a + b, 0) / rtts.length) : null);
let updateState = null; // самообновление отложено/отклонено — видно на сайте

function diskFreeGb() {
  return new Promise((resolve) => {
    execFile(
      "powershell",
      ["-NoProfile", "-Command", `(Get-PSDrive ${SERVER_DIR[0]}).Free`],
      { windowsHide: true, timeout: 10000 },
      (err, out) => resolve(err ? null : Math.round(Number(out.trim()) / 1e9)),
    );
  });
}

/** Медленная часть (PowerShell, реестр) — раз в минуту в фоне; синхронизация её не ждёт */
function refreshHostInfo(force = false) {
  if (!force && Date.now() - hostInfoAt < 60_000) return hostRefreshing ?? Promise.resolve();
  hostRefreshing ??= (async () => {
    const cpus = os.cpus();
    const idle = cpus.reduce((a, c) => a + c.times.idle, 0);
    const total = cpus.reduce((a, c) => a + Object.values(c.times).reduce((x, y) => x + y, 0), 0);
    const cpuLoad = hostCpu ? Math.round(100 * (1 - (idle - hostCpu.idle) / (total - hostCpu.total))) : null;
    hostCpu = { idle, total };
    hostInfo = {
      cpu_load: cpuLoad ?? (os.loadavg()[0] || null),
      ram_total_gb: Math.round(os.totalmem() / 1e9),
      ram_used_gb: Math.round((os.totalmem() - os.freemem()) / 1e9),
      disk_free_gb: await diskFreeGb(),
      cs2_build: cs2Build(SERVER_DIR),
      cs2_patch: cs2Patch(SERVER_DIR),
      reboot_pending: await rebootPending().catch(() => null),
      hostname: os.hostname(),
      agent_version: localBundleVersion(F16_DIR),
      versions: readVersions(F16_DIR),
    };
    hostInfoAt = Date.now();
  })().finally(() => {
    hostRefreshing = null;
  });
  return hostRefreshing;
}

function hostReport() {
  // меняется часто — свежие на каждой синхронизации
  return {
    ...hostInfo,
    busy,
    busy_instances: Object.fromEntries(busyInstances),
    commands_running: Object.fromEntries(laneActive),
    relay: relay.stats(),
    site_rtt_ms: siteRtt(),
    recovering: [...recovery.recovering],
    update: updateState,
    firewall: housekeeping.firewall,
  };
}

// ───────────────────────── команды

function runStartScript(name, stop) {
  // Без перехвата вывода: cs2.exe, запущенный через Start-Process, унаследовал бы наши pipe'ы
  // и держал их открытыми, и агент ждал бы вечно. Ждём только код выхода PowerShell.
  return new Promise((resolve) => {
    const args = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", START_PS1, "-Name", name];
    if (stop) args.push("-Stop");
    // cs2.exe start.ps1 создаёт через WMI — вне задания (job) агента, поэтому detached здесь не нужен
    const p = spawn("powershell", args, { windowsHide: true, stdio: "ignore" });
    p.on("error", (e) => resolve({ ok: false, result: e.message }));
    p.on("exit", (code) => resolve({ ok: code === 0, result: `${stop ? "stop" : "start"} ${name}: exit ${code}` }));
  });
}

const maintenanceCtx = () => ({
  f16Dir: F16_DIR,
  serverDir: SERVER_DIR,
  steamcmdDir: STEAMCMD_DIR,
  instances: INSTANCES,
  startPs1: START_PS1,
  rcon,
  a2sInfo,
  rconPassword: secrets.rcon,
  // для «Проверки перед турниром»
  log,
  listRunning: async () => {
    const procs = await listCs2Processes();
    // список не получен — считаем запущенными все, чтобы проверка не приняла сбой PowerShell за падение CS2
    return new Set(INSTANCES.filter((i) => !procs || isRunning(procs, i)).map((i) => i.name));
  },
  runStart: runStartScript,
  hostSnapshot: async () => {
    await refreshHostInfo(true);
    return hostReport();
  },
  relayStats: () => relay.stats(),
  siteRtt,
  // прогрев карт: только свободный от матчей инстанс, занят только он
  isAssigned: (name) => !!recovery.assignments[name] || laneActive.has(name),
  markBusy: (name, on) => (on ? busyInstances.set(name, "prefetch_maps") : busyInstances.delete(name)),
});
const HOST_COMMANDS = {
  update_cs2: updateCs2,
  update_plugins: updatePlugins,
  restart_all: restartAll,
  prefetch_maps: prefetchMaps,
  self_check: selfCheck,
};

const completeCommand = async (cmd, r) => {
  log(r.ok ? "  ok" : "  fail", cmd.type, cmd.instance ?? "", String(r.result).slice(0, 200));
  commandJournal.complete(cmd.id, r);
  await flushCommandResults().catch((e) => log("ack failed; сохранён для повтора", e.message));
};

const RESTARTING_COMMANDS = ["update_cs2", "update_plugins", "restart_all"];

/** После обслуживания, которое перезапускает серверы: вернуть на них назначенные матчи (карта и счёт серии — как были) */
async function reloadAssigned() {
  await Promise.all(Object.keys(recovery.assignments).map(async (name) => {
    const inst = INSTANCES.find((i) => i.name === name);
    if (!inst) return;
    await inLane(name, () => recovery.recoverNow(inst, { reason: "maintenance" })).catch((e) => log(`автоподъём ${name}: ${e?.message ?? e}`));
  }));
}

/** Долгие команды обслуживания выполняются в фоне, агент продолжает отчитываться сайту */
function runHostCommand(cmd) {
  // прогрев занимает один инстанс, остальное обслуживание — весь хост
  const exclusive = cmd.type !== "prefetch_maps";
  const conflict = busy ?? (prefetching ? "prefetch_maps" : null);
  if (conflict) {
    completeCommand(cmd, { ok: false, result: `агент занят: ${conflict}` }).catch((e) => log("command journal failed", e.message));
    return;
  }
  if (exclusive) busy = cmd.type;
  else prefetching = true;
  hostInfoAt = 0;
  log("maintenance start", cmd.type);
  HOST_COMMANDS[cmd.type](maintenanceCtx(), cmd.payload)
    .then((result) => ({ ok: true, result }))
    .catch((e) => ({ ok: false, result: String(e?.message ?? e) }))
    .then(async (r) => {
      // серверы перезапущены — назначенные матчи загружаем заново, пока хост ещё «занят» (сайт их не закроет)
      if (RESTARTING_COMMANDS.includes(cmd.type)) await reloadAssigned();
      if (exclusive) busy = null;
      else prefetching = false;
      hostInfoAt = 0;
      await completeCommand(cmd, r);
    }).catch((e) => log("command journal failed", e.message));
}

const COMMAND_TIMEOUT_MS = { restart: 170_000, moment: 110_000 }; // перезапуск с матчем — подъём и загрузка бэкапа
const TIMED_OUT = Symbol("timeout");

/** Команда инстанса — в его очередь. Тайм-аут отчитывается сразу, но очередь ждёт настоящего конца команды */
function runInstanceCommand(cmd) {
  inLane(cmd.instance ?? "-", async () => {
    laneActive.set(cmd.instance ?? "-", cmd.type);
    try {
      const work = execute(cmd).catch((e) => ({ ok: false, result: String(e?.message ?? e) }));
      const limit = COMMAND_TIMEOUT_MS[cmd.type] ?? 60_000;
      const r = await Promise.race([work, sleep(limit).then(() => TIMED_OUT)]);
      if (r !== TIMED_OUT) return completeCommand(cmd, r);
      await completeCommand(cmd, { ok: false, result: `timeout ${Math.round(limit / 1000)}s — команда ещё выполнялась, следующие команды ${cmd.instance} ждали её конца` });
      // не начинаем следующую команду этого сервера поверх незаконченной (но не вечно)
      await Promise.race([work, sleep(10 * 60_000)]);
    } finally {
      laneActive.delete(cmd.instance ?? "-");
    }
  }).catch((e) => log("command failed", e?.message ?? e));
}

async function execute(cmd) {
  if (cmd.type === "replay_failed_events") {
    const moved = relay.replayFailed();
    return { ok: true, result: moved ? `в очередь возвращено событий: ${moved}` : "отложенных событий нет" };
  }
  const inst = INSTANCES.find((i) => i.name === cmd.instance);
  if (!inst) return { ok: false, result: `unknown instance ${cmd.instance}` };
  const forget = () => {
    recovery.forget(inst);
    autostart.forget(inst.name);
    recorder?.forget(inst.name);
    hud.forget(inst.name);
  };

  switch (cmd.type) {
    case "start":
      return runStartScript(inst.name, false);
    case "stop":
      forget(); // остановлен по команде — это не падение
      return runStartScript(inst.name, true);
    case "restart": {
      // посреди матча: матч остаётся за сервером — тот же путь, что автоподъём (загрузка заново + бэкап раунда)
      if (cmd.payload?.keep_match && recovery.assignments[inst.name]) return recovery.recoverNow(inst, { reason: "restart" });
      forget();
      await runStartScript(inst.name, true);
      await sleep(3000);
      return runStartScript(inst.name, false);
    }
    case "load_match": {
      const payload = await loader.viaRelay(cmd.payload);
      const r = await loader.loadMatch(inst, payload);
      if (r.ok && payload.matchzy_id != null) recovery.assign(inst, payload);
      return r;
    }
    case "end_match": {
      forget();
      await rc(inst, "logaddress_delall_http").catch(() => {});
      const result = (await rc(inst, "get5_endmatch")).trim() || "ended";
      await enforce.clear(inst);
      // матч снят — игроков на сервере не оставляем: сообщение в чат и через 5 с выход (боты и SourceTV остаются)
      await rc(inst, 'say "F16 Arena: матч окончен, сервер освобождается. Спасибо за игру!"').catch(() => {});
      await sleep(5000);
      const status = await rc(inst, "status").catch(() => "");
      const humans = [...status.matchAll(/^\s*(\d+)\s+\d+:\d+\s+\d+\s+\d+\s+\w+\s+\d+\s+\d+\.\d+\.\d+\.\d+:\d+/gm)].map((m) => m[1]);
      for (const id of humans) await rc(inst, `kickid ${id} "Матч окончен — спасибо за игру! F16 Arena"`).catch(() => {});
      return { ok: true, result: humans.length ? `${result} · выпущено игроков: ${humans.length}` : result };
    }
    case "moment":
      if (recovery.assignments[inst.name] || (laneActive.get(inst.name) !== "moment" && laneActive.has(inst.name))) return { ok: false, result: "сервер занят" };
      return moments.run(inst, cmd.payload);
    case "rcon":
      return { ok: true, result: (await rc(inst, String(cmd.payload.command))).trim() };
    case "restore_round": {
      // переигровка текущего раунда (вылет игрока до первого урона, п. 5.8.1): последняя копия MatchZy = начало раунда
      const a = recovery.assignments[inst.name];
      if (!a) return { ok: false, result: "на сервере нет матча" };
      const dir = path.join(SERVER_DIR, "game", "csgo", "MatchZyDataBackup");
      const b = latestBackup(dir, a.matchid, a.map_number ?? 0);
      if (!b) return { ok: false, result: "копия раунда не найдена" };
      let out = "";
      for (const arg of [b.file, path.join(dir, b.file)]) {
        out = String(await rc(inst, `matchzy_loadbackup ${arg}`).catch((e) => e.message));
        if (!/does not exist|error|invalid|usage|not found|failed/i.test(out)) return { ok: true, result: `раунд ${b.round} восстановлен (${cmd.payload?.reason ?? ""})` };
      }
      return { ok: false, result: `не удалось: ${out.trim().slice(0, 160)}` };
    }
    default:
      return { ok: false, result: `unknown command ${cmd.type}` };
  }
}

function dispatch(commands) {
  for (const cmd of commands) {
    if (!commandJournal.begin(cmd.id)) continue; // уже выполнялась (повторная доставка)
    log("cmd", cmd.type, cmd.instance ?? "");
    if (cmd.type in HOST_COMMANDS) runHostCommand(cmd);
    else runInstanceCommand(cmd);
  }
}

// ───────────────────────── связь с сайтом

async function api(pathname, body, timeoutMs = 15_000) {
  const res = await fetch(`${config.siteUrl}${pathname}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw Object.assign(new Error(`${pathname} → HTTP ${res.status}`), { status: res.status });
  return res.json();
}

// Отдельные запросы не задерживают приём команд: быстрые игровые таймеры идут чаще обслуживания.
const siteJobs = {
  dispatch: { interval: 5_000, last: 0, inFlight: false },
  maintenance: { interval: 60_000, last: 0, inFlight: false },
};
function scheduleSiteJobs() {
  for (const [lane, state] of Object.entries(siteJobs)) {
    if (state.inFlight || Date.now() - state.last < state.interval) continue;
    state.inFlight = true;
    state.last = Date.now();
    api("/api/agent/jobs", { lane }, 65_000)
      .catch((e) => log(`фоновые задачи ${lane}: ${e.message}`))
      .finally(() => { state.inFlight = false; });
  }
}

// UPnP: игровые ПК могут быть в другой подсети (сервер за своим роутером) — пробрасываем UDP-порты
// инстансов на роутере и сообщаем сайту его внешний адрес. Выключается в agent.json: "upnp": false
let upnpState = null;
let upnpAt = 0;
async function refreshUpnp() {
  if (config.upnp === false || !config.lanIp) return;
  if (Date.now() - upnpAt < 10 * 60_000 && upnpState) return;
  upnpAt = Date.now();
  const prev = upnpState?.ip;
  // игровые порты и GOTV (порт + 5): зрители и ПК трансляции из сети игроков смотрят матч через GOTV
  // и TCP-порт раздачи демо — игроки скачивают их прямо с этого ПК
  upnpState = await ensureUpnp(config.lanIp, INSTANCES.flatMap((i) => [i.port, i.port + 5]), demos ? [DEMO_PORT] : []);
  if (upnpState.error) log(`UPnP: ${upnpState.error}`);
  else if (upnpState.ip !== prev) log(`UPnP: роутер ${upnpState.model ?? ""} внешний адрес ${upnpState.ip}, проброшены UDP ${upnpState.mapped.join(", ")}${upnpState.mapped_tcp?.length ? `, TCP ${upnpState.mapped_tcp.join(", ")}` : ""}`);
}

/**
 * Самообновление. Не во время обслуживания, подъёма, команд и не пока на сервере идёт матч (разминка или игра):
 * между сериями и в простое — можно. Отклонённую версию (не прошла проверку / откачена службой) не ставим.
 */
async function maybeUpdate(siteVersion) {
  const local = localBundleVersion(F16_DIR);
  if (!siteVersion || siteVersion === local) {
    updateState = null;
    return;
  }
  const rejected = rejectedBundleVersion(F16_DIR);
  if (rejected?.version === siteVersion) {
    updateState = { version: siteVersion, rejected: rejected.reason, at: rejected.at };
    return;
  }
  const live = recovery.liveAssignments();
  const reason = busy ? `обслуживание: ${busy}`
    : prefetching ? "прогрев карт"
    : recovery.recovering.size ? "автоподъём сервера"
    : laneActive.size || commandJournal.inFlight ? "выполняются команды"
    : Object.values(siteJobs).some((s) => s.inFlight) ? "фоновые задачи сайта"
    : live.length ? `идёт матч: ${live.join(", ")}`
    : null;
  if (reason) {
    if (updateState?.deferred !== reason) log(`обновление агента ${siteVersion} отложено: ${reason}`);
    updateState = { version: siteVersion, deferred: reason };
    return;
  }
  const r = await applyBundle({ siteUrl: config.siteUrl, token: config.token, f16Dir: F16_DIR, serverDir: SERVER_DIR });
  if (r.rejected) {
    log(`обновление агента ${siteVersion} отклонено: ${r.rejected.join(" · ").slice(0, 500)}`);
    updateState = { version: siteVersion, rejected: r.rejected.join(" · ").slice(0, 500) };
    return;
  }
  log(`обновление агента ${local} → ${r.version}: ${r.count} файлов, перезапуск`);
  await flushCommandResults().catch(() => {});
  process.exit(UPDATE_EXIT_CODE);
}

let failures = 0;

async function syncOnce() {
  await flushCommandResults().catch((e) => log("ack retry failed", e.message));
  refreshHostInfo().catch((e) => log(`состояние хоста: ${e.message}`));
  const now = Date.now();
  const instances = INSTANCES.map((i) => snapshots[i.name]).filter((s) => s && now - s.at < SNAPSHOT_FRESH_MS).map((s) => s.report);
  const publicInfo = { ...hostReport(), upnp: upnpState, pending_results: commandJournal.pendingResults, protocol: 3 };
  const events = recovery.pendingEvents;
  // список демо — только когда изменился (и раз в 10 минут на случай, если сайт его не сохранил)
  const demoFiles = demos?.list() ?? null;
  const demoKey = demoFiles ? demoFiles.map((d) => `${d.file}:${d.size}`).join("|") : "";
  const sendDemos = demoFiles && (demoKey !== demosSent.key || now - demosSent.at > 10 * 60_000);
  const t0 = Date.now();
  const res = await api("/api/agent/sync", {
    protocol: 3,
    lan_ip: config.lanIp,
    info: publicInfo,
    instances,
    events,
    ...(sendDemos ? { demos: { port: DEMO_PORT, files: demoFiles } } : {}),
  });
  if (sendDemos) demosSent = { key: demoKey, at: now };
  rtts.push(Date.now() - t0);
  if (rtts.length > 10) rtts.shift();
  commandJournal.accept(res.commands ?? []);
  // сайт уже пометил эти команды «отправлено» — запускаем сразу, не дожидаясь их конца
  dispatch(res.commands ?? []);
  // события удаляем только те, что сайт подтвердил (старый сайт без processed_events — все отправленные)
  recovery.ackEvents(Array.isArray(res.processed_events) ? res.processed_events : events.map((e) => e.id));
  await housekeeping.syncMatchzyAdmins(res.admins).catch((e) => log(`MatchZy admins: ${e.message}`));
  if (typeof res.open_join === "boolean") openJoin = res.open_join;
  if (typeof res.skins === "boolean") skinsWanted = res.skins;
  if (res.skin_parts && typeof res.skin_parts === "object") skinParts = res.skin_parts;
  if (res.skins_menu === "text" || res.skins_menu === "panorama") skinsMenu = res.skins_menu;
  if (typeof res.ui_addon === "string") uiAddon = res.ui_addon;
  try {
    housekeeping.cleanupBackups(Number(res.backup_days ?? 1), Number(res.demo_days ?? res.backup_days ?? 1));
  } catch (e) {
    log(`очистка: ${e.message}`);
  }
  // до запуска фоновых задач: пока их запрос идёт, агент не обновляется
  await maybeUpdate(res.bundle_version).catch((e) => log(`обновление агента: ${e.message}`));
  scheduleSiteJobs();
}

async function syncLoop() {
  for (;;) {
    const started = Date.now();
    try {
      await syncOnce();
      if (failures) log("связь восстановлена");
      failures = 0;
    } catch (e) {
      failures++;
      if (failures === 1 || failures % 12 === 0) log("ошибка связи:", e.message);
    }
    await sleep(Math.max(500, INTERVAL_MS - (Date.now() - started)));
  }
}

/**
 * Команды без ожидания: держим открытым запрос /api/agent/wait — сайт отвечает, как только поставит команду в очередь
 * (раньше команда ждала следующего обмена 2,5–5 с). Нагрузки нет: одно спящее соединение, к базе сайт идёт только за командой.
 * Сайт старый (404) или связь пропала — ждём и пробуем снова; команды тем временем приходят обычным обменом раз в 5 с.
 */
async function wakeLoop() {
  let after = -1;
  for (;;) {
    try {
      const res = await fetch(`${config.siteUrl}/api/agent/wait?after=${after}`, {
        headers: { Authorization: `Bearer ${config.token}` },
        signal: AbortSignal.timeout(40_000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      after = Number.isInteger(body.n) ? body.n : -1;
      const commands = Array.isArray(body.commands) ? body.commands : [];
      if (commands.length) {
        commandJournal.accept(commands);
        dispatch(commands);
      }
    } catch {
      after = -1;
      await sleep(10_000);
    }
  }
}

/** Обслуживание ПК раз в минуту: не на пути отчёта сайту */
async function housekeepingLoop() {
  for (;;) {
    try {
      housekeeping.ensureServerLanguage();
      housekeeping.ensureMatchzyRu();
    } catch (e) {
      log(`язык сервера: ${e.message}`);
    }
    await hud.ensurePlugin(Object.keys(recovery.assignments).length > 0).catch((e) => log(`F16Hud: ${e.message}`));
    // есть своя сборка MatchZy — скины внутри неё; нет — прежние отдельные плагины
    const own = await ownMatchzy.ensure(skinsWanted, skinParts, skinsMenu, uiAddon).catch((e) => (log(`MatchZy F16: ${e.message}`), true));
    if (!own) await skins.ensure(skinsWanted, skinParts, skinsMenu, uiAddon).catch((e) => log(`скины: ${e.message}`));
    await refreshUpnp().catch(() => {});
    await housekeeping.ensureFirewall(demos ? DEMO_PORT : null).catch((e) => log(`брандмауэр: ${e.message}`));
    await housekeeping.ensureHiddenTasks().catch((e) => log(`планировщик: ${e.message}`));
    await housekeeping.ensureTuning().catch((e) => log(`настройка Windows: ${e.message}`));
    await refreshHostInfo().catch(() => {});
    await sleep(60_000);
  }
}

const pluginCtx = {
  f16Dir: F16_DIR,
  serverDir: SERVER_DIR,
  instances: INSTANCES,
  isRunning: (inst) => snapshots[inst.name]?.report?.running === true,
  restart: (inst, how) => runStartScript(inst.name, how === "stop"),
  // матч на сервере или идёт обслуживание (обновление, прогрев) — плагины не трогаем
  hasMatches: () => Object.keys(recovery.assignments).length > 0 || laneActive.size > 0,
  log,
};
const skins = createSkins(pluginCtx);
const ownMatchzy = createOwnMatchzy({ ...pluginCtx, tools: skins.tools });

// «Переиграй свой момент» — на запасных серверах
const moments = createMoments({
  serverDir: SERVER_DIR,
  fetchMoment: async (p) => {
    const q = p.train ? new URLSearchParams({ train: String(p.train), steam: String(p.steam_id) }) : p.warmup ? new URLSearchParams({ warmup: String(p.warmup), steam: String(p.steam_id) }) : new URLSearchParams({ id: String(p.analysis), round: String(p.round), steam: String(p.steam_id), ...(p.fork === true && { fork: "1" }) });
    const res = await fetch(`${config.siteUrl}/api/agent/analysis/moments?${q}`, { headers: { Authorization: `Bearer ${config.token}` }, signal: AbortSignal.timeout(20_000) });
    return res.ok ? res.json() : null;
  },
  rc,
  start: (name) => runStartScript(name, false),
  stop: (name) => runStartScript(name, true),
  isRunning: (inst) => snapshots[inst.name]?.report?.running === true,
  mark: (name, on) => (on ? busyInstances.set(name, "moment") : busyInstances.delete(name)),
  log,
});
async function momentsLoop() {
  for (;;) {
    for (const inst of INSTANCES.filter((i) => i.role === "reserve")) if (!laneActive.has(inst.name) && !busy) await moments.watch(inst).catch((e) => log(`момент ${inst.name}: ${e?.message ?? e}`));
    await sleep(15_000);
  }
}

// Скины игроков: сайт ↔ база плагина. Отдельный цикл — не задерживает приём команд.
const skinSync = createSkinSync({ serverDir: SERVER_DIR, f16Dir: F16_DIR, api, log });
async function skinSyncLoop() {
  if (!skinSync.available()) return log("скины игроков: базы плагина на этом ПК нет — обмен с сайтом выключен");
  let failed = false;
  for (;;) {
    let again = false;
    try {
      again = await skinSync.tick();
      failed = false;
    } catch (e) {
      // старый сайт без /api/agent/skins или обрыв связи — пишем один раз
      if (!failed) log(`скины игроков: ${e.message}`);
      failed = true;
    }
    await sleep(again && !failed ? 500 : 10_000);
  }
}

await relay.start();
demos?.start();
log(`F16 Server Agent → ${config.siteUrl} · инстансов: ${INSTANCES.length} · LAN ${config.lanIp}`);
await refreshHostInfo(true).catch(() => {});
for (const inst of INSTANCES) probeLoop(inst);
housekeepingLoop();
momentsLoop();
skinSyncLoop();
wakeLoop();
createLiveRelay({ siteUrl: config.siteUrl, token: config.token, log });
await syncLoop();
