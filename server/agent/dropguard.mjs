// Автопауза при вылете игрока — только в играх лобби («Микс», «Десятка»); у турниров свои правила (п. 5.8 регламента).
//
// Игрока выбило (пропала связь, завис ПК, сбой Steam) на идущей карте — агент сам ставит паузу админа
// (css_forcepause): MatchZy останавливает игру с ближайшей закупки. Пауза снимается:
//   - когда игрок вернулся на сервер (через 5 секунд после входа);
//   - когда его команда написала .unpause или .tech — «играем без него»;
//   - когда вышло время: на вылеты у команды 3 минуты на карту, отдельно от банка техпаузы (techpause.mjs).
// Время идёт только в закупке, как у техпаузы. Вышел сам или закрыл игру — паузы нет, только причина в чат.
// Если на сервере уже стоит другая пауза (тактическая, техническая, админа) — вторую не ставим.
// Всё видно по HTTP-логу CS2: строки «disconnected (reason …)», «entered the game», say, начало и конец закупки.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { clock } from "./techpause.mjs";

export const DROP_BANK_SECONDS = 180;
const BACK_GRACE_MS = 5000;
/** .unpause раньше чем через 2 с после вылета не считаем: это могла быть команда к другой паузе */
const LIFT_GUARD_MS = 2000;

const STAMP = /^L (\d\d)\/(\d\d)\/(\d{4}) - (\d\d):(\d\d):(\d\d): (.*)$/;
const DISC = /^"(.*)<\d+><\[U:1:(\d+)\]><[^>]*>" disconnected \(reason "([^"]*)"\)/;
const ENTER = /<\d+><\[U:1:(\d+)\]><[^>]*>" entered the game$/;
const SAY = /<\[U:1:(\d+)\]><[^>]*>" say(?:_team)? "\s*[.!](?:tech|unpause)\s*"$/i;
const steam64 = (accountId) => String(76561197960265728n + BigInt(accountId));

/**
 * Причина вылета словами. kind: "network" — выбило (автопауза), "self" — вышел сам, null — служебное отключение
 * (смена карты, кик после матча, остановка сервера) — о нём молчим.
 */
export function dropReason(code) {
  const c = String(code).replace(/^NETWORK_DISCONNECT_/, "");
  if (/^TIMEDOUT|^TIMED_OUT/.test(c)) return { kind: "network", text: "пропала связь или завис компьютер" };
  if (/STEAM/.test(c)) return { kind: "network", text: "сбой входа в Steam" };
  if (/^(OVERFLOW|LOST|RECONNECTION|CONNECTION_FAILURE|CONNECTION_LOST|NETCHAN)/.test(c)) return { kind: "network", text: "обрыв связи" };
  if (c === "DISCONNECT_BY_USER") return { kind: "self", text: "вышел сам" };
  if (c === "EXITING") return { kind: "self", text: "закрыл игру" };
  return { kind: null, text: c.toLowerCase() };
}

const chatSafe = (s) => String(s).replace(/["\\;\r\n]/g, " ").slice(0, 40);

/**
 * ctx: {
 *   stateDir, rc(inst, command), log,
 *   find(matchid, token) → инстанс с этим матчем (token === undefined — не сверять),
 *   enabled(inst) → автопауза на этом матче включена (игра лобби),
 *   teamOf(inst, steamId64) → "team1" | "team2" | null,
 *   now() — для проверок
 * }
 */
export function createDropGuard({ stateDir, rc, log, find, enabled = () => true, teamOf = () => null, now = Date.now, bankSeconds = DROP_BANK_SECONDS }) {
  const file = path.join(stateDir, "dropguard.json");
  /** { [instance]: { key: "matchid:map", left: { team1, team2 }, phase, paused, active: { team, steam, name, at, since, back } | null } } */
  let state = {};
  try {
    state = JSON.parse(readFileSync(file, "utf8"));
  } catch {}
  const save = () => {
    try {
      writeFileSync(file, JSON.stringify(state));
    } catch {}
  };
  const say = (inst, text) => rc(inst, `css_asay ${text}`).catch(() => {});
  const spent = (st) => (st.active?.since ? Math.max(0, Math.floor((now() - st.active.since) / 1000)) : 0);

  /** Автопауза закончилась: списываем время, которое она шла в закупке */
  function settle(inst, st) {
    const a = st.active;
    if (!a) return null;
    st.left[a.team] = Math.max(0, st.left[a.team] - spent(st));
    st.active = null;
    save();
    log(`автопауза ${inst.name}: снята, у ${a.team} осталось ${clock(st.left[a.team])}`);
    return a;
  }

  async function lift(inst, st, text) {
    const a = settle(inst, st);
    if (!a) return;
    st.paused = false;
    save();
    await rc(inst, "css_forceunpause").catch(() => {});
    await say(inst, `${text} На вылеты у команды осталось ${clock(st.left[a.team])} на эту карту`);
  }

  async function onMatchzyEvent(ev, token) {
    if (!ev || !["going_live", "game_paused", "game_unpaused", "map_result", "series_end"].includes(ev.event)) return;
    const inst = find(ev.matchid, token);
    if (!inst) return;
    if (ev.event === "map_result" || ev.event === "series_end") {
      delete state[inst.name];
      return save();
    }
    const key = `${Number(ev.matchid)}:${Number(ev.map_number) || 0}`;
    let st = state[inst.name];
    if (ev.event === "going_live") {
      if (!enabled(inst)) return;
      if (!st || st.key !== key) st = state[inst.name] = { key, left: { team1: bankSeconds, team2: bankSeconds }, phase: "freeze", paused: false, active: null };
      st.phase = "freeze";
      return save();
    }
    if (!st || st.key !== key) return;
    if (ev.event === "game_paused") st.paused = true;
    else {
      st.paused = false;
      settle(inst, st); // паузу снял админ или MatchZy — время автопаузы дальше не идёт
    }
    save();
  }

  async function onCs2Log(matchid, body) {
    const inst = find(matchid);
    const st = inst && state[inst.name];
    if (!st || !st.key.startsWith(`${Number(matchid)}:`)) return;
    for (const raw of String(body).split("\n")) {
      const m = STAMP.exec(raw.trim());
      if (!m) continue;
      const at = new Date(+m[3], +m[1] - 1, +m[2], +m[4], +m[5], +m[6]).getTime();
      const rest = m[7];
      if (rest.includes("Starting Freeze period")) {
        st.phase = "freeze";
        if (st.active && !st.active.since) st.active.since = now();
      } else if (rest.includes('World triggered "Round_Start"')) {
        st.phase = "live";
        if (st.active?.since) settle(inst, st); // раунд пошёл — паузу сняли без нас
      } else if (rest.endsWith(" entered the game")) {
        const e = ENTER.exec(rest);
        if (e && st.active && steam64(e[1]) === st.active.steam && !st.active.back) st.active.back = now();
      } else if (rest.includes('" disconnected (reason "')) {
        const d = DISC.exec(rest);
        if (d) await onDrop(inst, st, { name: d[1], steam: steam64(d[2]), code: d[3] });
      } else if (st.active && rest.includes('" say')) {
        const s = SAY.exec(rest);
        if (s && at >= Math.floor(st.active.at / 1000) * 1000 + LIFT_GUARD_MS && teamOf(inst, steam64(s[1])) === st.active.team) {
          await lift(inst, st, `Автопауза снята командой — игра продолжается без ${chatSafe(st.active.name)}.`);
        }
      }
    }
    save();
  }

  async function onDrop(inst, st, p) {
    const team = teamOf(inst, p.steam);
    const why = dropReason(p.code);
    if (!team || !why.kind) return; // зритель, смена карты, кик после матча
    const name = chatSafe(p.name);
    if (st.active?.steam === p.steam) {
      st.active.back = null; // вернулся и снова вылетел, пока пауза ещё стоит
      return;
    }
    if (why.kind === "self") return void (await say(inst, `${name} отключился: ${why.text}. Автопаузы нет — при необходимости возьмите .tech`));
    if (st.active || st.paused) return void (await say(inst, `${name} вылетел: ${why.text}. Пауза уже стоит`));
    const left = st.left[team];
    if (left <= 0) return void (await say(inst, `${name} вылетел: ${why.text}. Время автопаузы у команды на этой карте вышло — можно взять .tech`));
    const frozen = st.phase !== "live";
    st.active = { team, steam: p.steam, name: p.name, at: now(), since: frozen ? now() : null, back: null };
    st.paused = true;
    save();
    await rc(inst, "css_forcepause").catch(() => {});
    await say(inst, `${name} вылетел: ${why.text}. Автопауза до ${clock(left)}${frozen ? "" : " с начала следующего раунда"} — снимется сама, когда игрок вернётся. Играть без него: .unpause`);
    log(`автопауза ${inst.name}: ${team}, ${p.code}, в запасе ${clock(left)}${frozen ? "" : " (ждёт конца раунда)"}`);
  }

  /** Раз в секунду: снять паузу, когда игрок вернулся или время вышло */
  async function tick(instances) {
    for (const inst of instances) {
      const st = state[inst.name];
      const a = st?.active;
      if (!a) continue;
      if (a.back && now() - a.back >= BACK_GRACE_MS) {
        await lift(inst, st, `${chatSafe(a.name)} вернулся — игра продолжается.`);
        continue;
      }
      if (a.since && st.left[a.team] - spent(st) <= 0) await lift(inst, st, "Время автопаузы вышло — игра продолжается.");
    }
  }

  return { onMatchzyEvent, onCs2Log, tick, forget: (name) => { delete state[name]; save(); }, get state() { return state; } };
}
