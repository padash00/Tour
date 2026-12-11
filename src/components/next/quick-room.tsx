"use client";

import type { CSSProperties, ReactNode } from "react";
import * as A from "@/app/actions/lobby";
import { Button, cn } from "@/components/ds";
import { Countdown } from "@/components/lobby/countdown";
import type { Run } from "@/components/lobby/use-lobby-view";
import { useT } from "@/lib/i18n/client";
import type { GamePlayer } from "@/lib/lobby";
import type { LobbyView, ViewMember } from "@/lib/lobby-view";
import { mapLabel } from "@/lib/maps";

/*
 * Комната «Быстрой игры»: команды по краям — у каждого игрока F16 Points, рейтинг, K/D, ADR, HS;
 * посередине — бан карт столбиком (BO1, баны по очереди, банит сильнейший в команде), потом — карта игры.
 */

const TEAM = ["#ff6a13", "#2b6fe0"];
const team = (i: number) => ({ "--team": TEAM[i] }) as CSSProperties;

function Player({ p, m, cap, me }: { p: GamePlayer; m: ViewMember | undefined; cap: boolean; me: boolean }) {
  const mix = m?.mix;
  const fp = m?.fp;
  return (
    <li className={cn("nx-q-pl", me && "nx-me")}>
      {m?.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
        <img src={m.avatar_url.replace(/_medium\.jpg$/, "_full.jpg")} alt="" className="nx-q-ava" />
      ) : (
        <span className="nx-q-ava">{p.nickname.slice(0, 1).toUpperCase()}</span>
      )}
      <div className="nx-q-who">
        <strong>
          <a href={`/players/${p.steam_id}`}>{p.nickname}</a>
          {me && <i>вы</i>}
          {cap && <em>банит карты</em>}
        </strong>
        <dl>
          <div>
            <dd>{mix ? mix.rating.toFixed(2) : "—"}</dd>
            <dt>рейтинг</dt>
          </div>
          <div>
            <dd>{mix ? mix.kd.toFixed(2) : "—"}</dd>
            <dt>K/D</dt>
          </div>
          <div>
            <dd>{mix ? Math.round(mix.adr) : "—"}</dd>
            <dt>ADR</dt>
          </div>
          <div>
            <dd>{mix ? `${Math.round(mix.hsPct)}%` : "—"}</dd>
            <dt>HS</dt>
          </div>
        </dl>
      </div>
      <b>
        {fp?.fp ?? "?"}
        <small>{fp?.fp != null ? `FP · ${fp.tier}` : `калибр. ${fp?.games ?? 0}/10`}</small>
      </b>
    </li>
  );
}

function Lane({ i, view, veto }: { i: 0 | 1; view: LobbyView; veto: boolean }) {
  const game = view.game!;
  const t = i === 0 ? game.team1 : game.team2;
  const byId = new Map(view.members.map((m) => [m.id, m]));
  const fps = t.players.map((p) => byId.get(p.id)?.fp?.fp).filter((x): x is number => x != null);
  return (
    <section className="nx-lane" style={team(i)} aria-label={t.name}>
      <header>
        <h2>{t.name}</h2>
        <b>{fps.length ? Math.round(fps.reduce((s, x) => s + x, 0) / fps.length) : "—"}</b>
        <p>средний FP{fps.length < t.players.length && fps.length > 0 ? ` · без калибровки: ${t.players.length - fps.length}` : ""}</p>
      </header>
      <ul className="nx-q-list">
        {t.players.map((p, k) => (
          <Player key={p.id} p={p} m={byId.get(p.id)} cap={veto && k === 0} me={view.me?.id === p.id} />
        ))}
      </ul>
    </section>
  );
}

export function QuickRoom({ view, busy, run, code, after }: { view: LobbyView; busy: boolean; run: Run; code: string; /** под картой игры: подключение к серверу */ after: ReactNode }) {
  const t = useT();
  const game = view.game;
  if (!game) return null;
  const veto = game.status === "veto";
  const turn = game.veto_turn;
  const turnTeam = turn === 1 ? game.team1 : turn === 2 ? game.team2 : null;
  const myTurn = !!turnTeam && turnTeam.players[0]?.id === view.me?.id;
  const used = new Map(game.veto.map((v) => [v.map, v]));
  const pool = game.veto_pool.length ? game.veto_pool : game.maps.map((m) => m.map);
  const played = game.maps[0]?.map ?? null;

  return (
    <div className="nx-sides nx-q-sides">
      <Lane i={0} view={view} veto={veto} />
      <section className="nx-q-mid" aria-label={veto ? t("Бан карт") : t("Карта")}>
        {veto && turnTeam ? (
          <div className="nx-turn" style={team(turn === 1 ? 0 : 1)}>
            <div>
              <p>{turnTeam.name}</p>
              <h2>{myTurn ? t("Ваш ход: забаньте карту") : t("Банит {name}", { name: turnTeam.players[0]?.nickname ?? turnTeam.name })}</h2>
            </div>
            <b>
              <Countdown deadline={game.veto_deadline} />
              <small className="nx-q-sec">с</small>
            </b>
          </div>
        ) : null}
        {veto ? (
          <ol className="nx-q-maps">
            {pool.map((m) => {
              const v = used.get(m);
              const by = v?.action === "ban" ? v.team : null;
              return (
                <li key={m} className={cn(by && "nx-taken")} style={by ? team(by === 1 ? 0 : 1) : undefined}>
                  {view.mapImages[m] && (
                    // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                    <img src={view.mapImages[m]} alt="" />
                  )}
                  <strong>{mapLabel(m)}</strong>
                  {by ? (
                    <em>Бан · {by === 1 ? game.team1.name : game.team2.name}</em>
                  ) : myTurn ? (
                    <Button size="sm" disabled={busy} onClick={() => run(() => A.lobbyVeto(code, m))}>
                      {t("Забанить")}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ol>
        ) : played ? (
          <div className="nx-q-played">
            {view.mapImages[played] && (
              // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
              <img src={view.mapImages[played]} alt="" />
            )}
            <span>{t("Играем · BO1")}</span>
            <strong>{mapLabel(played)}</strong>
            <small>{game.status === "finished" ? `${game.team1_score}:${game.team2_score}` : t("стороны — ножевой раунд")}</small>
          </div>
        ) : null}
        {!veto && after}
      </section>
      <Lane i={1} view={view} veto={veto} />
    </div>
  );
}
