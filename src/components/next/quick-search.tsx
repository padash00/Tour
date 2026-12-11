"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { quickAccept, quickJoin, quickLeave } from "@/app/actions/quick";
import { cn } from "@/components/ds";
import { REASON } from "@/components/lobby/guard-banner";
import { plural } from "@/lib/format";
import type { QuickState } from "@/lib/quick";

/*
 * Страница «Быстрая игра»: косые пластины и панель под ними. Пластины и есть состояние: в покое это 7 карт,
 * в поиске по ним бежит свет, нашлась игра — их 10, и каждая загорается, когда кто-то принял.
 * В панели очки, одна строка статуса и кнопка. Состояние спрашивает у сайта каждые 2 секунды (в поиске и в окне
 * «Принять» — каждую): запустил Guard — кнопка оживает сама, все приняли — переход в комнату матча.
 */

type MapCard = { id: string; label: string; img: string | null };

function clock(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function QuickSearch({ login, maps }: { login: boolean; maps: MapCard[] }) {
  const router = useRouter();
  const [s, setS] = useState<QuickState | null>(null);
  const [searching, setSearching] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/quick", { cache: "no-store" }).catch(() => null);
    if (!r?.ok) return;
    const data = await r.json();
    setSearching(data.searching ?? null);
    if (!data.anon) setS(data);
  }, []);

  useEffect(() => {
    const first = setTimeout(load, 0);
    const fast = s?.phase === "accept" || s?.phase === "searching";
    const id = setInterval(load, fast ? 1000 : login ? 2000 : 10_000);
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

  const r = s?.rating;
  const guardOk = !!s?.guard.ok;
  const phase = s?.phase ?? "idle";

  const accept = phase === "accept" ? s?.accept : null;
  const search = phase === "searching" ? s?.search : null;
  const since = (iso: string) => (now - new Date(iso).getTime()) / 1000;

  // ── одна строка статуса: самое важное сейчас ──
  let status: ReactNode = "Одиночный поиск · 5 на 5 · одна карта";
  let warn = false;
  if (error) [status, warn] = [error, true];
  else if (s && phase === "banned" && s.ban) [status, warn] = [`${s.ban.reason}. Поиск откроется через ${clock(-since(s.ban.until))}`, true];
  else if (s && !guardOk)
    [status, warn] = [
      <>
        {REASON[s.guard.reason] ?? "F16 Guard не запущен"}. <Link href="/guard">Скачать F16 Guard</Link>
      </>,
      true,
    ];
  else if (s?.busy)
    [status, warn] = [
      <>
        Вы в другом лобби. <Link href={`/lobby/${s.busy.code}`}>Открыть его</Link>
      </>,
      true,
    ];
  else if (accept) status = accept.mine ? "Вы приняли, ждём остальных" : "Не примете — поиск закроется на 5 минут";
  else if (s) status = "F16 Guard работает";

  let action: ReactNode = null;
  if (!login)
    action = (
      <Link href="/login?next=/quick" className="nx-q-go">
        Войти через Steam
      </Link>
    );
  else if (accept)
    action = (
      <>
        {!accept.mine && (
          <button type="button" className="nx-q-quiet" disabled={busy} onClick={() => act(() => quickAccept(accept.id, false))}>
            Отказаться
          </button>
        )}
        <button type="button" className="nx-q-go" disabled={busy || accept.mine || !guardOk} onClick={() => act(() => quickAccept(accept.id, true))}>
          {accept.mine ? "Принято" : "Принять"}
        </button>
      </>
    );
  else if (search)
    action = (
      <button type="button" className="nx-q-go nx-q-stop" disabled={busy} onClick={() => act(quickLeave)}>
        Отменить
      </button>
    );
  else if (s?.match)
    action = (
      <Link href={`/lobby/${s.match.code}`} className="nx-q-go">
        В комнату матча
      </Link>
    );
  else
    action = (
      <button type="button" className="nx-q-go" disabled={!s || !guardOk || !!s.busy || phase !== "idle" || busy} onClick={() => act(quickJoin)}>
        Начать поиск матча
      </button>
    );

  return (
    <section className={cn("nx-q-stage", search && "nx-q-seek", accept && "nx-q-hit")}>
      <div className="nx-q-view">
        {accept ? (
          <ol className="nx-q-slats" aria-label={`Приняли ${accept.accepted} из ${accept.total}`}>
            {Array.from({ length: accept.total }, (_, k) => (
              <li key={k} className={cn(k < accept.accepted && "nx-on")} />
            ))}
          </ol>
        ) : (
          <ol className="nx-q-slats" aria-label="Карты">
            {maps.map((m, k) => (
              <li key={m.id} style={{ animationDelay: `${k * 0.22}s` }}>
                {m.img && (
                  // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                  <img src={m.img} alt="" />
                )}
                <span>{m.label}</span>
              </li>
            ))}
          </ol>
        )}
        <div className="nx-q-say">
          <h1>{accept ? "Игра найдена" : search ? "Ищем игру" : s?.match ? "Игра собрана" : "Быстрая игра"}</h1>
          <div className="nx-q-side">
            {accept ? <b>{clock(-since(accept.deadline))}</b> : search ? <b>{clock(since(search.since))}</b> : null}
            {!accept && !s?.match && searching != null && (
              <p className={cn("nx-q-count", searching > 0 && "nx-on")}>
                {searching > 0 ? (
                  <>
                    В поиске <strong>{searching}</strong> {plural(searching, "игрок", "игрока", "игроков")}
                  </>
                ) : (
                  "В поиске пока никого"
                )}
              </p>
            )}
          </div>
        </div>
      </div>

      <div className="nx-q-dock">
        {r && (
          <div className="nx-q-points">
            <p>
              {r.calibrated ? (
                <>
                  <b>{r.fp}</b> F16 Points, тир {r.tier}
                </>
              ) : (
                <>
                  <b>{r.games}/10</b> калибровка
                </>
              )}
            </p>
            {!r.calibrated && (
              <ol>
                {Array.from({ length: 10 }, (_, k) => {
                  const x = s!.calib[k];
                  return <li key={k} className={cn(x === "W" && "nx-win", (x === "L" || x === "X") && "nx-loss")} />;
                })}
              </ol>
            )}
          </div>
        )}
        <p className={cn("nx-q-status", warn && "nx-warn", !warn && !accept && guardOk && "nx-ok")} role={warn ? "alert" : undefined}>
          {status}
        </p>
        <div className="nx-q-do">{action}</div>
      </div>
    </section>
  );
}
