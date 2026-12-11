"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { quickAccept, quickJoin, quickLeave } from "@/app/actions/quick";
import { Button, buttonClass, cn } from "@/components/ds";
import { REASON } from "@/components/lobby/guard-banner";
import type { QuickState } from "@/lib/quick";

/*
 * Страница «Быстрая игра»: калибровка, F16 Guard, кнопка поиска, таймер, окно «Принять».
 * Состояние спрашивает у сайта каждые 2 секунды (в окне «Принять» — каждую секунду): запустил Guard — кнопка оживает сама,
 * нашлась игра — окно появляется само, все приняли — переход в комнату матча.
 */

const STEPS = ["Поиск", "Принять", "Бан карт", "Сервер"];
const TIER_COLOR: Record<string, string> = { S: "#ff6a13", A: "#f3f3ef", B: "#a9adb6", C: "#5b616d" };

function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

function Poster({ photo, at, title, facts, children }: { photo: string | null; at: number; title: string; facts: string; children: ReactNode }) {
  return (
    <header className="nx-poster">
      {photo && (
        // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
        <img src={photo} alt="" />
      )}
      <div className="nx-poster-body">
        <div className="nx-poster-main">
          <div className="nx-poster-name">
            <h1>{title}</h1>
          </div>
          <p>{facts}</p>
          {children}
        </div>
      </div>
      <ol className="nx-steps">
        {STEPS.map((x, i) => (
          <li key={x} className={cn(i < at && "nx-past", i === at && "nx-now")} aria-current={i === at ? "step" : undefined}>
            {x}
          </li>
        ))}
      </ol>
    </header>
  );
}

export function QuickSearch({ photo, foundPhoto, voice, login }: { photo: string | null; foundPhoto: string | null; voice: ReactNode; login: boolean }) {
  const router = useRouter();
  const [s, setS] = useState<QuickState | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/quick", { cache: "no-store" }).catch(() => null);
    if (!r?.ok) return;
    const data = await r.json();
    if (!data.anon) setS(data);
  }, []);

  useEffect(() => {
    if (!login) return;
    const first = setTimeout(load, 0);
    const fast = s?.phase === "accept" || s?.phase === "searching";
    const id = setInterval(load, fast ? 1000 : 2000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [login, load, s?.phase]);

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, []);

  // все приняли — в комнату матча
  useEffect(() => {
    if (s?.match) router.push(`/lobby/${s.match.code}`);
  }, [s?.match, router]);

  const act = async (fn: () => Promise<{ error?: string }>) => {
    setBusy(true);
    setError(null);
    const r = await fn();
    if (r.error) setError(r.error);
    await load();
    setBusy(false);
  };

  if (!login)
    return (
      <Poster photo={photo} at={-1} title="Войдите, чтобы играть" facts="Соло · 5 на 5 · BO1 · команды собираются автоматически по F16 Points">
        <div className="nx-poster-act">
          <Link href="/login?next=/quick" className={buttonClass("primary", "lg", "nx-q-accept")}>
            Войти через Steam
          </Link>
        </div>
      </Poster>
    );
  if (!s) return <div className="nx-poster nx-q-loading" aria-busy />;

  const r = s.rating;
  const left = 10 - r.games;
  const guardOk = s.guard.ok;
  const canSearch = guardOk && !s.busy && s.phase === "idle";

  return (
    <>
      {r.calibrated ? (
        <section className="nx-q-calib" aria-label="F16 Points">
          <div className="nx-q-gauge" style={{ "--p": Math.min(1, Math.max(0.04, (r.fp - 600) / 1500)) } as CSSProperties}>
            <b style={{ color: TIER_COLOR[r.tier ?? "C"] }}>{r.tier}</b>
          </div>
          <div className="nx-q-calib-body">
            <p>F16 Points · тир {r.tier}</p>
            <h2>
              {r.fp} <span className="nx-q-unit">FP</span>
            </h2>
            <small>
              <b>{r.wins}</b> побед · <b>{r.losses}</b> поражений{r.leaves > 0 && ` · ушёл из ${r.leaves}`} · {r.games} игр
            </small>
          </div>
        </section>
      ) : (
        <section className="nx-q-calib" aria-label="Калибровка">
          <div className="nx-q-gauge" style={{ "--p": r.games / 10 } as CSSProperties}>
            <b>?</b>
          </div>
          <div className="nx-q-calib-body">
            <p>Калибровка</p>
            <h2>Нет F16 Points</h2>
            <ol>
              {Array.from({ length: 10 }, (_, k) => {
                const x = s.calib[k];
                return <li key={k} className={cn(x === "W" && "nx-win", (x === "L" || x === "X") && "nx-loss")} title={x === "W" ? "победа" : x ? "поражение" : "впереди"} />;
              })}
            </ol>
            <small>
              <b>
                {left} {left === 1 ? "матч остался" : left < 5 ? "матча осталось" : "матчей осталось"}
              </b>
              , чтобы узнать ваши F16 Points · сыграно {r.games} из 10
            </small>
          </div>
        </section>
      )}

      <div className="nx-turn" style={{ "--team": guardOk ? "#12905a" : "#d92b4b" } as CSSProperties} role={guardOk ? undefined : "alert"}>
        <div>
          <p>F16 Guard</p>
          <h2>{guardOk ? "Античит работает — можно искать игру" : "Античит не запущен — поиск недоступен"}</h2>
          <p>{guardOk ? "Guard проверяет игру всё время, пока вы в поиске и в матче." : `${REASON[s.guard.reason] ?? "F16 Guard не запущен"}. Как только он включится, кнопка поиска станет активной сама.`}</p>
        </div>
        {!guardOk && (
          <a href="/guard" className={buttonClass("secondary", "md")}>
            Скачать F16 Guard
          </a>
        )}
      </div>

      {s.phase === "accept" && s.accept ? (
        <Poster photo={foundPhoto} at={1} title="Игра найдена" facts="Соло · 5 на 5 · BO1">
          <div className="nx-poster-count">
            <b>{s.accept.accepted}</b>
            <span>
              из {s.accept.total} приняли
              <small>
                осталось {clock((new Date(s.accept.deadline).getTime() - now) / 1000)} · не принял — поиск закрыт на 5 минут
              </small>
            </span>
          </div>
          <div className="nx-poster-act nx-q-act">
            {s.accept.mine ? (
              <Button size="lg" className="nx-q-accept" disabled>
                Вы приняли — ждём остальных
              </Button>
            ) : (
              <>
                <Button size="lg" className="nx-q-accept" disabled={busy || !guardOk} onClick={() => act(() => quickAccept(s.accept!.id, true))}>
                  Принять игру
                </Button>
                <Button variant="ghost" size="lg" disabled={busy} onClick={() => act(() => quickAccept(s.accept!.id, false))}>
                  Отказаться
                </Button>
              </>
            )}
          </div>
        </Poster>
      ) : s.phase === "searching" && s.search ? (
        <Poster photo={photo} at={0} title="Ищем игру" facts="Соло · 5 на 5 · BO1 · команды собираются автоматически по F16 Points">
          <div className="nx-poster-count">
            <b className="nx-q-clock">{clock((now - new Date(s.search.since).getTime()) / 1000)}</b>
            <span>
              в поиске
              <small>нашлось 10 — окно «Принять», затем команды собираются сами</small>
            </span>
          </div>
          <div className="nx-poster-act">
            <Button variant="secondary" size="lg" disabled={busy} onClick={() => act(quickLeave)}>
              Отменить поиск
            </Button>
          </div>
        </Poster>
      ) : s.phase === "match" && s.match ? (
        <Poster photo={foundPhoto} at={2} title="Игра собрана" facts="Переходим в комнату матча…">
          <div className="nx-poster-act">
            <Link href={`/lobby/${s.match.code}`} className={buttonClass("primary", "lg", "nx-q-accept")}>
              В комнату матча
            </Link>
          </div>
        </Poster>
      ) : (
        <Poster
          photo={photo}
          at={-1}
          title={s.phase === "banned" ? "Поиск временно закрыт" : guardOk ? "Готовы к игре" : "Сначала включите античит"}
          facts="Соло · 5 на 5 · BO1 · команды собираются автоматически по F16 Points"
        >
          <div className="nx-poster-count">
            <b>{r.calibrated ? r.fp : `${r.games}/10`}</b>
            <span>
              {r.calibrated ? `F16 Points · тир ${r.tier}` : "калибровка"}
              <small>
                {s.phase === "banned" && s.ban
                  ? `${s.ban.reason} — поиск откроется через ${clock((new Date(s.ban.until).getTime() - now) / 1000)}`
                  : s.busy
                    ? "вы в другом лобби — выйдите из него, чтобы искать игру"
                    : guardOk
                      ? "нажмите — и поиск начнётся"
                      : "кнопка включится, когда запустится Guard"}
              </small>
            </span>
          </div>
          <div className="nx-poster-act nx-q-act">
            <Button size="lg" className="nx-q-accept" disabled={!canSearch || busy} onClick={() => act(quickJoin)}>
              Начать поиск матча
            </Button>
            {s.busy && (
              <Link href={`/lobby/${s.busy.code}`} className={buttonClass("secondary", "lg")}>
                Открыть моё лобби
              </Link>
            )}
          </div>
        </Poster>
      )}
      {error && (
        <p className="nx-q-error" role="alert">
          {error}
        </p>
      )}
      {voice}
    </>
  );
}
