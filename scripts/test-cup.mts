// Лобби на 20–40 игроков целиком на PGlite: капитаны и змейка на несколько команд, сетка и круговая,
// комнаты матчей, продвижение победителей, отмена и перезапуск матча, остановка всех матчей.
// supabase-js сайта ходит в мини-PostgREST (scripts/lib/pg-rest.mjs). Не читает .env и не ходит в сеть.
import assert from "node:assert/strict";
import { createPgRest } from "./lib/pg-rest.mjs";
import { migratedDatabase } from "./lib/test-db.mjs";

const sql = await migratedDatabase();
globalThis.fetch = createPgRest(sql) as typeof fetch;

const L = await import("../src/lib/lobby");
const C = await import("../src/lib/cup");
const core = await import("../src/lib/cup-core");
const { normalizeSettings, DEFAULT_SETTINGS, POT_MAPS, potBank, playersNeeded } = await import("../src/lib/lobby-settings");

let checks = 0;
const ok = (name: string) => (checks++, console.log(`✓ ${name}`));
const one = async <T,>(query: string, params: unknown[] = []) => (await sql.query<T>(query, params)).rows[0];
type Cup = import("../src/lib/cup-core").Cup;

async function makePlayers(n: number, tag: string) {
  const out: { id: string; nick: string; elo: number }[] = [];
  for (let i = 0; i < n; i++) {
    const elo = 3200 - i * 25;
    const row = await one<{ id: string }>("insert into players(steam_id, nickname, faceit_elo, faceit_level) values($1, $2, $3, 10) returning id", [
      `7656119${tag}${String(i).padStart(8, "0")}`,
      `${tag}p${i}`,
      elo,
    ]);
    out.push({ id: row.id, nick: `${tag}p${i}`, elo });
  }
  return out;
}

async function makeLobby(code: string, players: { id: string }[], settings: unknown) {
  const row = await one<{ id: string }>(
    "insert into lobbies(code, host_id, visibility, invite_token, settings) values($1, $2, 'public', 'tok', $3::jsonb) returning id",
    [code, players[0].id, JSON.stringify(settings)],
  );
  for (const p of players) await sql.query("insert into lobby_members(lobby_id, player_id, slot) values($1, $2, 'wait')", [row.id, p.id]);
  return row.id;
}

/** Капитаны по ELO, первым выбирает слабейший; каждый ход — сильнейший из оставшихся */
async function draft(lobbyId: string, players: { id: string; nick: string; elo: number }[], teams: number) {
  const elo = Object.fromEntries(players.map((p) => [p.id, p.elo]));
  let lobby = (await L.getLobby(lobbyId))!;
  const caps = players.slice(0, teams).reverse();
  await L.startDraft(lobby, caps.map((c) => c.id), { snake: true, teamNames: caps.map((c) => `team_${c.nick}`) });
  const turns: number[] = [];
  for (let i = 0; i < players.length - teams; i++) {
    lobby = (await L.getLobby(lobbyId))!;
    assert.ok(lobby.draft, `draft runs at pick ${i + 1}`);
    turns.push(lobby.draft.turn);
    const pool = (await L.getMembers(lobbyId)).filter((m) => m.slot === "wait").sort((a, b) => elo[b.player_id] - elo[a.player_id]);
    assert.equal(await L.draftPick(lobby, pool[0].player_id, true), null);
  }
  return { turns, caps };
}

/** Доигрывает игру в комнате матча: бан-пик, счёт, итог */
async function play(roomCode: string, winner: 1 | 2, score: [number, number]) {
  const room = (await L.getLobbyByCode(roomCode))!;
  assert.equal(room.status, "playing", `room ${roomCode} is playing`);
  let game = (await L.getGame(room.current_game_id!))!;
  for (let i = 0; i < 12 && game.status === "veto"; i++) {
    assert.equal(await L.lobbyVetoAct(game, L.lobbyVetoState(game).remaining[0], false), null);
    game = (await L.getGame(game.id))!;
  }
  assert.equal(game.status, "waiting");
  await sql.query("update lobby_games set status = 'live', team1_score = $2, team2_score = $3, winner = $4 where id = $1", [game.id, score[0], score[1], winner]);
  await L.finishGame(game.id);
  return game;
}

const cupNow = async (id: string) => C.cupOf((await L.getLobby(id))!) as Cup;
const room = (cup: Cup, id: string) => cup.matches.find((m) => m.id === id)!;

try {
  // ── правила
  assert.equal(core.cupTeams(20), 4);
  assert.equal(core.cupTeams(40), 8);
  assert.equal(core.cupTeams(10), 0);
  assert.equal(core.cupTeams(25), 0);
  const s20 = normalizeSettings({ ...DEFAULT_SETTINGS, players: 20, cup_format: "round", mode: "2v2", team_size: 2, player_pick: "free", allow_join_team: true, rematch: true, map_choice: "veto", maps: POT_MAPS, best_of: 3 });
  assert.equal(s20.team_size, 5);
  assert.equal(s20.player_pick, "captains");
  assert.equal(s20.rematch, false);
  assert.equal(playersNeeded(s20), 20);
  assert.equal(normalizeSettings({ ...s20, players: 30 }).cup_format, "round", "round robin for any number of teams");
  assert.equal(s20.best_of, 1, "round robin is always BO1");
  assert.equal(normalizeSettings({ ...s20, cup_format: "bracket", best_of: 3 }).best_of, 3);
  assert.equal(core.buildCup("round", Array(6).fill("x"), []).matches.length, 15);
  for (const teams of [4, 6, 8]) {
    // круговая без ожидания туров: освободившиеся команды сразу играют друг с другом, если ещё не встречались
    let c = core.buildCup("round", Array(teams).fill("x"), []);
    const playing = () => c.matches.filter((m) => m.state === "playing");
    const launch = () => {
      const ready = core.readyMatches(c);
      c = { ...c, matches: c.matches.map((m) => (ready.some((r) => r.id === m.id) ? { ...m, state: "playing" as const, code: m.id } : m)) };
      const seen = playing().flatMap((m) => [m.a, m.b]);
      assert.equal(new Set(seen).size, seen.length, "a team never plays two matches at once");
      return ready.length;
    };
    assert.equal(launch(), teams / 2, "everyone plays from the start");
    let early = 0;
    for (let step = 0; c.state !== "done"; step++) {
      assert.ok(step < 100 && playing().length > 0, "the cup never stalls");
      // матчи заканчиваются по одному, каждый раз — самый давний
      const m = playing()[0];
      c = core.recordResult(c, m.id, 1, [1, 0], [13, 7]);
      if (c.state === "done") break;
      const before = playing().length;
      if (launch() > 0 && before > 0) early++;
    }
    assert.ok(c.matches.every((m) => m.state === "done"));
    if (teams > 4) assert.ok(early > 0, "new matches start while other matches are still going");
    assert.ok(core.standings(c).every((r) => r.played === teams - 1));
  }
  {
    // равные очки: решает разница раундов
    let c = core.buildCup("round", ["a", "b", "c"], [], new Date(), true);
    const win = (w: number, l: number, rw: number, rl: number) => {
      const m = c.matches.find((q) => (q.a === w && q.b === l) || (q.a === l && q.b === w))!;
      c = core.recordResult(c, m.id, m.a === w ? 1 : 2, m.a === w ? [1, 0] : [0, 1], m.a === w ? [rw, rl] : [rl, rw]);
    };
    win(0, 1, 13, 11);
    win(1, 2, 13, 2);
    win(2, 0, 13, 9);
    assert.deepEqual(core.standings(c).map((r) => r.team), [1, 0, 2], "one win each: +9, -2, -7 by rounds");
    // круг сыгран — чемпиона ещё нет: первое и второе место играют финал
    const final = c.matches.find((m) => m.final)!;
    assert.ok(c.state === "playing" && c.champion === null && final.state === "pending", "the final is opened after the round robin");
    assert.deepEqual([final.a, final.b], [1, 0], "the final: first place against second place");
    assert.equal(core.roundTitle(c, final.round), "Финал");
    assert.deepEqual(core.readyMatches(c).map((m) => m.id), [final.id]);
    c = core.recordResult(c, final.id, 2, [1, 2], [30, 34]);
    assert.ok(c.state === "done" && c.champion === 0, "the champion is the winner of the final");
    assert.deepEqual(core.placements(c).map((r) => r.team), [0, 1, 2], "the final decides first place");
    assert.deepEqual(core.standings(c).map((r) => [r.played, r.points]), [[2, 3], [2, 3], [2, 3]], "the final does not count in the table: a win is 3 points");
    // матч, который не сыграют: организатор снимает его — круг закрывается без него, первые двое играют финал
    c = core.buildCup("round", ["a", "b", "c", "d"], [], new Date(), true);
    win(0, 1, 13, 5);
    win(0, 2, 13, 5);
    win(0, 3, 13, 5);
    win(1, 2, 13, 5);
    win(1, 3, 13, 5);
    const idle = c.matches.find((q) => q.state !== "done")!;
    assert.ok(c.state === "playing" && !c.matches.some((q) => q.final), "an unplayed match holds the final");
    c = core.markCancelled({ ...c, matches: c.matches.map((q) => (q.id === idle.id ? { ...q, state: "playing" as const, code: "X" } : q)) }, idle.id);
    assert.ok(!c.matches.some((q) => q.final), "a cancelled match still waits for the organiser: it can be restarted");
    c = core.skipMatch(c, idle.id);
    const f2 = c.matches.find((q) => q.final)!;
    assert.deepEqual([f2.a, f2.b], [0, 1], "skipping the last unplayed match opens the final");
    assert.deepEqual(core.standings(c).map((r) => r.played), [3, 3, 2, 2], "a skipped match is not in the table");
    c = core.recordResult(c, f2.id, 1, [2, 0], [26, 10]);
    assert.ok(c.state === "done" && c.champion === 0, "the cup ends after the final even with a skipped match");
    // равны и очки, и разница раундов у двух команд — выше победитель личной встречи
    c = core.buildCup("round", ["a", "b", "c", "d"], []);
    win(1, 0, 13, 10);
    win(0, 2, 13, 10);
    win(0, 3, 13, 10);
    win(1, 2, 13, 10);
    win(3, 1, 13, 10);
    win(2, 3, 13, 10);
    assert.deepEqual(core.standings(c).slice(0, 2).map((r) => r.team), [1, 0], "a and b: two wins, +3 each; b beat a");
    // лига без финала (по умолчанию): круг сыгран — чемпион сразу первый в таблице, второй не может его обойти
    c = core.buildCup("round", ["a", "b", "c"], []);
    win(0, 1, 13, 11);
    win(1, 2, 13, 2);
    win(2, 0, 13, 9);
    assert.ok(c.state === "done" && c.champion === 1 && !c.matches.some((m) => m.final), "league: the table leader is the champion, no final");
    assert.deepEqual(core.placements(c).map((r) => r.team), [1, 0, 2]);
    // по турам: следующий тур ждёт, пока доигран весь текущий; вразброс — освободившиеся играют сразу
    for (const byRounds of [true, false]) {
      let r = core.buildCup("round", ["a", "b", "c", "d"], [], new Date(), false, byRounds);
      const first = core.readyMatches(r);
      assert.equal(first.length, 2, "two matches at the start");
      assert.ok(first.every((m) => m.round === 1));
      r = { ...r, matches: r.matches.map((m) => (first.some((f) => f.id === m.id) ? { ...m, state: "playing" as const, code: "X" } : m)) };
      r = core.recordResult(r, first[0].id, 1, [1, 0], [13, 5]);
      const next = core.readyMatches(r);
      if (byRounds) assert.equal(next.length, 0, "by rounds: round 2 waits for the last match of round 1");
      r = core.recordResult(r, first[1].id, 1, [1, 0], [13, 5]);
      const after = core.readyMatches(r);
      assert.ok(after.length === 2 && after.every((m) => m.round === 2), `${byRounds ? "by rounds" : "free"}: round 2 opens when round 1 is done`);
    }
  }
  assert.equal(normalizeSettings({ ...s20, players: 15 }).players, 0);
  assert.equal(potBank(normalizeSettings({ ...s20, pot: true, pot_fee: 5000 })), 100000);
  assert.equal([0, 1, 2, 3, 4, 5, 6, 7].map((n) => core.snakeTurnN(n, 4)).join(""), "12344321");
  assert.equal(core.buildCup("bracket", Array(6).fill("x"), []).matches.length, 5, "six teams: two first-round matches, two semis, final");
  assert.equal(core.buildCup("bracket", Array(8).fill("x"), []).matches.length, 7);
  assert.equal(core.buildCup("round", Array(4).fill("x"), []).matches.length, 6);
  ok("Rules: 20/30/40 players make 4/6/8 teams of five, captains pick, bank counts every player, round robin is BO1 for any number of teams");

  // ── 20 игроков, сетка
  const p20 = await makePlayers(20, "a");
  const bracketId = await makeLobby("CUP020", p20, normalizeSettings({ ...s20, cup_format: "bracket", best_of: 3 }));
  let lobby = (await L.getLobby(bracketId))!;
  assert.match(C.cupStartProblem(lobby, await L.getMembers(bracketId)) ?? "", /Не все команды собраны/);
  assert.match(L.startProblem(lobby, await L.getMembers(bracketId)) ?? "", /несколько команд/);
  const d = await draft(bracketId, p20, 4);
  assert.equal(d.turns.slice(0, 8).join(""), "12344321");
  lobby = (await L.getLobby(bracketId))!;
  assert.equal(lobby.draft, null);
  const members = await L.getMembers(bracketId);
  const sums = ["team1", "team2", "team3", "team4"].map((slot) => members.filter((m) => m.slot === slot).reduce((a, m) => a + p20.find((p) => p.id === m.player_id)!.elo, 0));
  assert.ok(members.filter((m) => m.slot === "wait").length === 0 && sums.every((x) => x > 0));
  assert.ok(Math.max(...sums) - Math.min(...sums) <= 150, `teams are balanced: ${sums.join(" / ")}`);
  assert.deepEqual(L.captainsOf(lobby, members), d.caps.map((c) => c.id));
  assert.equal(C.cupStartProblem(lobby, members), null);
  ok(`Pick for four teams: snake 1-2-3-4-4-3-2-1, every team gets five, ELO sums ${sums.join(" / ")}`);

  assert.equal(await C.startCup(lobby), null);
  assert.equal(await C.startCup((await L.getLobby(bracketId))!), "Матчи уже идут");
  let cup = await cupNow(bracketId);
  assert.equal(cup.matches.length, 3);
  assert.equal(cup.names[0], `team_${d.caps[0].nick}`);
  assert.deepEqual(cup.rosters.map((r) => r[0]), d.caps.map((c) => c.id), "captain goes first in the roster");
  const semi1 = room(cup, "r1m1");
  const semi2 = room(cup, "r1m2");
  assert.ok(semi1.code && semi2.code && semi1.state === "playing");
  assert.equal(room(cup, "r2m1").code, null, "final waits for both semifinals");
  const r1 = (await L.getLobbyByCode(semi1.code!))!;
  assert.equal(r1.visibility, "private");
  assert.deepEqual(r1.settings.cup_of, { code: "CUP020", match: "r1m1" });
  assert.equal(r1.settings.players, 0);
  assert.equal(r1.team1_name, cup.names[semi1.a!]);
  const g1 = (await L.getGame(r1.current_game_id!))!;
  assert.equal(g1.team1.players.length + g1.team2.players.length, 10);
  assert.equal(g1.team1.players[0].id, cup.rosters[semi1.a!][0], "captain leads the veto in the match room");
  assert.equal(g1.best_of, 3);
  assert.equal((await L.getLobby(bracketId))!.status, "playing");
  assert.equal(C.myCupRoom(cup, cup.rosters[semi1.a!][2]), semi1.code);
  assert.equal((await L.playerLobby(cup.rosters[semi1.a!][2]))?.code, semi1.code, "a player is led to the room of the match he plays now");
  ok("Start: two semifinal rooms open as private two-team lobbies with fixed rosters; the final waits");

  // ── полуфиналы → финал → чемпион
  await play(semi1.code!, 1, [2, 0]);
  cup = await cupNow(bracketId);
  assert.equal(room(cup, "r1m1").state, "done");
  assert.equal(room(cup, "r1m1").winner, semi1.a);
  assert.equal((await L.getLobbyByCode(semi1.code!))!.status, "closed", "match room closes after the game");
  assert.equal(room(cup, "r2m1").code, null);
  await play(semi2.code!, 2, [1, 2]);
  cup = await cupNow(bracketId);
  const final = room(cup, "r2m1");
  assert.deepEqual([final.a, final.b], [semi1.a, semi2.b]);
  assert.ok(final.code && final.state === "playing", "final room opens when both semifinals are done");
  await play(final.code!, 2, [0, 2]);
  cup = await cupNow(bracketId);
  assert.equal(cup.state, "done");
  assert.equal(cup.champion, semi2.b);
  lobby = (await L.getLobby(bracketId))!;
  assert.equal(lobby.status, "waiting", "the lobby gathers again after the final");
  const last = await one<{ body: string }>("select body from lobby_messages where lobby_id = $1 order by id desc limit 1", [bracketId]);
  assert.match(last.body, new RegExp(`Победитель — ${cup.names[semi2.b!]}`));
  ok("Bracket: winners advance, the final opens after both semifinals, the champion is announced, the lobby is open again");

  // ── отмена матча и перезапуск; остановка всех матчей
  assert.equal(await C.startCup(lobby), null, "same rosters can start again");
  cup = await cupNow(bracketId);
  assert.equal(cup.names[0], `team_${d.caps[0].nick}`, "team names survive a restart");
  const again = room(cup, "r1m1");
  const againRoom = (await L.getLobbyByCode(again.code!))!;
  await L.cancelGame((await L.getGame(againRoom.current_game_id!))!, "сервер не поднялся");
  cup = await cupNow(bracketId);
  assert.equal(room(cup, "r1m1").state, "cancelled");
  assert.equal((await L.getLobbyByCode(again.code!))!.status, "closed");
  assert.equal(await C.restartCupMatch((await L.getLobby(bracketId))!, "r1m2"), "Этот матч не отменён");
  assert.equal(await C.restartCupMatch((await L.getLobby(bracketId))!, "r1m1"), null);
  cup = await cupNow(bracketId);
  assert.ok(room(cup, "r1m1").state === "playing" && room(cup, "r1m1").code !== again.code, "a new room for the restarted match");
  const openRooms = cup.matches.filter((m) => m.code).map((m) => m.code!);
  assert.equal(await C.cancelCup((await L.getLobby(bracketId))!, "организатор"), null);
  lobby = (await L.getLobby(bracketId))!;
  assert.equal(lobby.status, "waiting");
  for (const code of openRooms) assert.equal((await L.getLobbyByCode(code))!.status, "closed");
  const active = await one<{ n: number }>("select count(*)::int as n from lobby_games where status in ('veto', 'waiting', 'live')");
  assert.equal(active.n, 0, "no game is left running");
  assert.equal((await L.getMembers(bracketId)).filter((m) => m.slot === "team1").length, 5, "rosters stay after a stop");
  ok("A cancelled match is restarted in a new room; stopping closes every room, cancels games and keeps the rosters");

  // ── капитаны назначены, игроки заходят к ним сами
  {
    const pf = await makePlayers(20, "f");
    const freeId = await makeLobby("CUPFRE", pf, normalizeSettings({ ...s20, cup_format: "bracket", best_of: 1 }));
    const caps = pf.slice(0, 4);
    await L.startDraft((await L.getLobby(freeId))!, caps.map((c) => c.id), { snake: true, free: true, teamNames: caps.map((c) => `team_${c.nick}`) });
    let lob = (await L.getLobby(freeId))!;
    assert.ok(lob.draft?.free && lob.draft.turn === 0, "nobody has a turn");
    assert.equal(await L.draftPick(lob, pf[10].id), "Драфт не идёт", "captains do not pick");
    // срок хода не действует: сайт никого не расставляет
    await sql.query("update lobbies set draft = jsonb_set(draft, '{deadline}', '\"2020-01-01T00:00:00.000Z\"') where id = $1", [freeId]);
    lob = (await L.getLobby(freeId))!;
    assert.equal(L.lobbyHasDue(lob, null), false);
    await L.lobbyTimeouts(lob);
    assert.equal((await L.getMembers(freeId)).filter((m) => m.slot === "wait").length, 16, "nobody is seated by the timer");
    // слабые и сильные вперемешку: капитан остаётся капитаном, даже если в команде есть игрок с большим ELO
    for (const [i, p] of pf.slice(4).entries()) {
      assert.match(C.cupStartProblem((await L.getLobby(freeId))!, await L.getMembers(freeId)) ?? "", /Не все команды собраны/);
      const slot = `team${(i % 4) + 1}` as import("../src/lib/lobby").TeamSlot;
      assert.equal(L.slotProblem(lob, await L.getMembers(freeId), slot, p.id), null);
      await L.setSlot(freeId, p.id, slot);
    }
    assert.equal(L.slotProblem(lob, await L.getMembers(freeId), "team1", pf[5].id), "В команде нет мест");
    lob = (await L.getLobby(freeId))!;
    assert.ok(lob.draft?.free, "teams stay open until the host starts");
    assert.equal(C.cupStartProblem(lob, await L.getMembers(freeId)), null);
    assert.equal(await C.startCup(lob), null);
    lob = (await L.getLobby(freeId))!;
    assert.ok(lob.status === "playing" && lob.draft === null, "the start closes the choice");
    assert.deepEqual((await cupNow(freeId)).rosters.map((r) => r[0]), caps.map((c) => c.id), "appointed captains lead their teams");
    assert.equal(await C.cancelCup(lob, "организатор"), null);

    const pt = await makePlayers(10, "g");
    const twoId = await makeLobby("CUPTWO", pt, normalizeSettings({ ...DEFAULT_SETTINGS, pot: true, pot_fee: 1000, maps: POT_MAPS, best_of: 1, map_choice: "veto" }));
    // капитаны — самые слабые по ELO
    await L.startDraft((await L.getLobby(twoId))!, [pt[8].id, pt[9].id], { snake: true, free: true, teamNames: ["A", "B"] });
    assert.notEqual(L.startProblem((await L.getLobby(twoId))!, await L.getMembers(twoId)), null, "teams are not full yet");
    for (let i = 0; i < 8; i++) await L.setSlot(twoId, pt[i].id, i % 2 ? "team1" : "team2");
    const two = (await L.getLobby(twoId))!;
    assert.equal(L.startProblem(two, await L.getMembers(twoId)), null);
    await L.createGame(two);
    const started = (await L.getLobby(twoId))!;
    const g = (await L.getGame(started.current_game_id!))!;
    assert.deepEqual([g.team1.players[0].id, g.team2.players[0].id], [pt[8].id, pt[9].id], "appointed captains run the veto");
    assert.equal(started.draft, null);
    await L.cancelGame(g, "тест");
    ok("Free choice: captains are appointed, players join them on their own, the host starts when the teams are full");
  }

  // ── 20 игроков, круговая
  const p20r = await makePlayers(20, "b");
  const roundId = await makeLobby("CUP02R", p20r, normalizeSettings({ ...s20, cup_final: true }));
  await draft(roundId, p20r, 4);
  assert.equal(await C.startCup((await L.getLobby(roundId))!), null);
  cup = await cupNow(roundId);
  assert.equal(cup.matches.length, 6);
  assert.equal(cup.matches.filter((m) => m.code).length, 2, "two matches at the start: a team plays one match at a time");
  // побеждает команда с меньшим номером: 3, 2, 1 и 0 побед
  for (let round = 1; round <= 3; round++) {
    cup = await cupNow(roundId);
    const open = cup.matches.filter((m) => m.round === round);
    assert.ok(open.every((m) => m.code && m.state === "playing"), `round ${round} is open`);
    for (const m of open) {
      const side = m.a === 0 ? 1 : m.b === 0 ? 2 : m.a! < m.b! ? 2 : 1;
      await play(m.code!, side, side === 1 ? [2, 1] : [1, 2]);
    }
  }
  cup = await cupNow(roundId);
  // круг сыгран: первое и второе место (3 и 2 победы) играют финал BO3 в своей комнате
  const rrFinal = cup.matches.find((m) => m.final)!;
  assert.ok(cup.state === "playing" && rrFinal.state === "playing" && rrFinal.code, "the final room is open");
  assert.deepEqual([rrFinal.a, rrFinal.b], [0, 3], "first place (3 wins) against second place (2 wins)");
  assert.equal((await L.getLobbyByCode(rrFinal.code!))!.settings.best_of, 3, "the final is BO3");
  await play(rrFinal.code!, 1, [2, 1]);
  cup = await cupNow(roundId);
  assert.equal(cup.state, "done");
  assert.equal(cup.champion, 0);
  const table = core.standings(cup);
  assert.deepEqual(table.map((r) => r.wins), [3, 2, 1, 0]);
  assert.ok(table.every((r) => r.played === 3));
  ok("Round robin: three rounds of two matches, the table counts wins and maps, the team with three wins is the champion");

  // ── рычаги организатора: смена капитана, отмена пика, заново, переименование, замена, итог вручную
  {
    const po = await makePlayers(20, "o");
    const orgId = await makeLobby("CUPORG", po, s20);
    let lobby = (await L.getLobby(orgId))!;
    const caps = po.slice(0, 4).reverse();
    await L.startDraft(lobby, caps.map((c) => c.id), { snake: true, teamNames: caps.map((c) => `team_${c.nick}`) });
    // смена капитана: третий капитан → игрок из ожидания, старый — в ожидание, название команды — по новому
    lobby = (await L.getLobby(orgId))!;
    const fresh = (await L.getMembers(orgId)).find((m) => m.slot === "wait")!;
    assert.equal(await L.replaceCaptain(lobby, caps[2].id, fresh.player_id, "Организатор X"), null);
    lobby = (await L.getLobby(orgId))!;
    assert.equal(lobby.draft!.captains[2], fresh.player_id);
    assert.equal((lobby.bracket as { names: string[] }).names[2], `team_${fresh.player.nickname}`);
    const slots = new Map((await L.getMembers(orgId)).map((m) => [m.player_id, m.slot]));
    assert.equal(slots.get(caps[2].id), "wait");
    assert.equal(slots.get(fresh.player_id), "team3");
    // пик и его отмена: игрок снова в ожидании, ход — снова у той же команды
    const turnBefore = lobby.draft!.turn;
    const pickMe = (await L.getMembers(orgId)).find((m) => m.slot === "wait")!;
    assert.equal(await L.draftPick(lobby, pickMe.player_id, true), null);
    lobby = (await L.getLobby(orgId))!;
    assert.notEqual(lobby.draft!.turn, turnBefore);
    assert.equal(await L.undoLastPick(lobby, "Организатор X"), null);
    lobby = (await L.getLobby(orgId))!;
    assert.equal(lobby.draft!.turn, turnBefore, "undo gives the turn back");
    assert.equal((await L.getMembers(orgId)).find((m) => m.player_id === pickMe.player_id)!.slot, "wait");
    assert.equal(lobby.draft!.picks?.length ?? 0, 0);
    // заново: все, кроме капитанов, в ожидании, капитаны и названия те же
    await L.draftPick(lobby, pickMe.player_id, true);
    lobby = (await L.getLobby(orgId))!;
    assert.equal(await L.restartDraft(lobby, "Организатор X"), null);
    lobby = (await L.getLobby(orgId))!;
    assert.equal((await L.getMembers(orgId)).filter((m) => m.slot !== "wait").length, 4, "restart: only captains are in teams");
    assert.equal((lobby.bracket as { names: string[] }).names[2], `team_${fresh.player.nickname}`, "restart keeps team names");
    // доразбираем и начинаем матчи
    for (;;) {
      lobby = (await L.getLobby(orgId))!;
      if (!lobby.draft) break;
      const pool = (await L.getMembers(orgId)).filter((m) => m.slot === "wait");
      await L.draftPick(lobby, pool[0].player_id, true);
    }
    assert.equal(await C.startCup((await L.getLobby(orgId))!), null);
    // переименование
    assert.equal(await C.renameCupTeam((await L.getLobby(orgId))!, 0, "Барсы", "Администратор Y"), null);
    assert.equal((await cupNow(orgId)).names[0], "Барсы");
    // итог вручную: идущий матч засчитан, комната закрыта, в таблице раунды
    let c = await cupNow(orgId);
    const live = c.matches.find((m) => m.state === "playing")!;
    assert.equal(await C.forceCupResult((await L.getLobby(orgId))!, live.id, 1, [1, 0], [13, 0], "Администратор Y"), null);
    c = await cupNow(orgId);
    const done = c.matches.find((m) => m.id === live.id)!;
    assert.ok(done.state === "done" && done.winner === live.a && done.rounds?.[0] === 13, "forced result is in the table");
    assert.equal((await L.getLobbyByCode(live.code!))!.status, "closed", "the room of the forced match is closed");
    assert.notEqual(await C.forceCupResult((await L.getLobby(orgId))!, live.id, 2, [0, 1], null, "X"), null, "a played match cannot be forced again");
    // замена: игрок команды, которая сейчас не играет, меняется на игрока из ожидания
    const idleTeam = [0, 1, 2, 3].find((team) => !c.matches.some((m) => m.state === "playing" && (m.a === team || m.b === team)))!;
    // запасной: новый игрок в ожидании
    const extra = (await makePlayers(1, "x"))[0];
    await sql.query("insert into lobby_members(lobby_id, player_id, slot) values($1, $2, 'wait')", [orgId, extra.id]);
    const out = c.rosters[idleTeam][1];
    assert.equal(await C.substituteCupPlayer((await L.getLobby(orgId))!, idleTeam, out, extra.id, "Организатор X"), null);
    c = await cupNow(orgId);
    assert.ok(c.rosters[idleTeam].includes(extra.id) && !c.rosters[idleTeam].includes(out), "substitute is in the roster");
    ok("Organizer tools: replace captain, undo a pick, restart the draft, rename a team, force a result, substitute a player");
  }

  // ── 30 игроков: две сильнейшие команды проходят первый круг без игры
  const p30 = await makePlayers(30, "c");
  const sixId = await makeLobby("CUP030", p30, normalizeSettings({ ...s20, players: 30, cup_format: "bracket" }));
  const d6 = await draft(sixId, p30, 6);
  assert.equal(d6.turns.slice(0, 12).join(""), "123456654321");
  assert.equal(await C.startCup((await L.getLobby(sixId))!), null);
  cup = await cupNow(sixId);
  assert.equal(cup.matches.length, 5);
  assert.deepEqual(cup.matches.filter((m) => m.code).map((m) => m.id), ["r1m1", "r1m2"]);
  assert.deepEqual([room(cup, "r2m1").a, room(cup, "r2m2").a], [0, 1], "teams 1 and 2 wait in the semifinals");
  await play(room(cup, "r1m1").code!, 1, [2, 0]);
  cup = await cupNow(sixId);
  assert.ok(room(cup, "r2m1").code, "semifinal opens as soon as its opponent is known");
  assert.equal(room(cup, "r2m2").code, null);
  ok("Six teams: two first-round matches, two teams wait in the semifinals, each semifinal opens when its pair is known");

  // ── выбывшая команда: лобби её больше не держит, остальных держит
  const lost = room(cup, "r1m1").b!;
  const loser = cup.rosters[lost][1];
  assert.equal(core.teamOut(cup, lost), true);
  assert.equal(core.teamOut(cup, room(cup, "r1m1").a!), false, "the winner plays on");
  assert.equal(core.teamOut(cup, room(cup, "r1m2").a!), false, "a team that has not played yet is not out");
  assert.equal(core.teamOut(cup, 0), false, "a team waiting in the semifinal is not out");
  const held = await L.playerLobby(loser);
  assert.deepEqual([held?.code, held?.released], ["CUP030", true], "a knocked-out player is still shown his lobby, but is free to open another");
  assert.equal((await L.playerLobby(cup.rosters[room(cup, "r1m2").a!][1]))?.released, false, "a player of a live match is held");
  assert.equal((await L.playerLobby(cup.rosters[1][1]))?.released, false, "a player waiting for the semifinal is held");
  await L.leaveReleased(sixId, { id: loser, nickname: "loser" });
  assert.equal(await L.playerLobby(loser), null);
  const after = await cupNow(sixId);
  assert.deepEqual(after.rosters, cup.rosters, "the bracket keeps the roster of the team that left");
  assert.equal((await L.getLobby(sixId))!.status, "playing");
  await play(room(after, "r1m2").code!, 2, [0, 2]);
  assert.ok(room(await cupNow(sixId), "r2m2").code, "the cup goes on after a knocked-out player left");
  // круговая: до конца никто не выбывает
  assert.equal(core.teamOut({ ...cup, format: "round" }, lost), false);
  ok("Knocked-out team: its players may leave or open another lobby, everyone else is held, the cup goes on");

  console.log(`\n${checks} cup checks passed`);
} finally {
  await sql.close();
}
