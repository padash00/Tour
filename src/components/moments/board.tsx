"use client";

import { useEffect, useState, useTransition } from "react";
import { Bomb, Crosshair, GitFork, Loader2, Play, RotateCcw } from "lucide-react";
import { myMomentSession, playMoment } from "@/app/actions/moments";
import { useToast } from "@/components/toast";
import { CopyConnect } from "@/components/copy-connect";
import { useT } from "@/lib/i18n/client";
import type { MomentSession, MomentWish } from "@/lib/moments";

export type MomentView = {
  key: string;
  analysis: string;
  round: number;
  map: string;
  mapTitle: string;
  photo: string | null;
  vs: number;
  won: boolean;
  kills: number;
  left: number;
  planted: boolean;
  place: string | null;
  hp: number;
  gun: string;
  side: "T" | "CT";
  when: string;
  foes: string[];
  radar: { src: string; x: number; y: number; zoom: number; me: [number, number] | null; mates: [number, number][]; foes: [number, number][] } | null;
};

/** Кусок радара вокруг момента: игрок и соперники на своих местах */
function Radar({ r }: { r: NonNullable<MomentView["radar"]> }) {
  const at = ([x, y]: [number, number]) => ({ left: `${(x - r.x) * r.zoom + 50}%`, top: `${(y - r.y) * r.zoom + 50}%` });
  return (
    <span className="nx-mom-radar" aria-hidden>
      {/* eslint-disable-next-line @next/next/no-img-element -- радар карты */}
      <img src={r.src} alt="" loading="lazy" style={{ width: `${r.zoom * 100}%`, left: `${50 - r.x * r.zoom}%`, top: `${50 - r.y * r.zoom}%` }} />
      {r.foes.map((f, i) => (
        <i key={i} style={at(f)} />
      ))}
      {[...(r.me ? [r.me] : []), ...r.mates].map((p, i) => (
        <b key={i} data-small={!r.me || undefined} style={at(p)} />
      ))}
    </span>
  );
}

export type WarmupView = { map: string; title: string; photo: string | null; n: number };

export type TrainView = { map: string; title: string; photo: string | null; n: number };

export type ForkView = { key: string; analysis: string; round: number; mapTitle: string; photo: string | null; mine: number; theirs: number; left: number; planted: boolean; won: boolean; when: string; radar: MomentView["radar"] };

export function MomentsBoard({ moments, warmups, forks, trainings, initial }: { moments: MomentView[]; warmups: WarmupView[]; forks: ForkView[]; trainings: TrainView[]; initial: MomentSession | null }) {
  const t = useT();
  const toast = useToast();
  const [session, setSession] = useState(initial);
  const [only, setOnly] = useState<"lost" | "all" | "fork">(moments.some((m) => !m.won) ? "lost" : moments.length ? "all" : "fork");
  const [pending, start] = useTransition();
  const active = session && !session.fork && session.state !== "error" ? moments.find((m) => m.analysis === session.analysis && m.round === session.round) : undefined;

  // сервер поднимается — спрашиваем каждые 3 секунды, готов — изредка: вдруг игрок ушёл и сервер погас
  const state = session?.state;
  useEffect(() => {
    if (state !== "starting" && state !== "ready") return;
    const id = setInterval(() => void myMomentSession().then(setSession).catch(() => {}), state === "starting" ? 3000 : 30_000);
    return () => clearInterval(id);
  }, [state]);

  const fork = session?.fork ? forks.find((f) => f.analysis === session.analysis && f.round === session.round) : undefined;
  const warm = session?.warmup ? warmups.find((w) => w.map === session.warmup) : undefined;
  const train = session?.train ? trainings.find((w) => w.map === session.train) : undefined;
  const play = (wish: MomentWish) =>
    start(async () => {
      const r = await playMoment(wish);
      if (r.error) return toast.error(r.error);
      setSession({ state: "starting", analysis: null, round: null, warmup: null, train: null, fork: false, ...wish, address: null, password: null, error: null });
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

  const shown = only === "fork" ? [] : moments.filter((m) => only === "all" || !m.won);
  return (
    <>
      {session && (
        <section className="nx-part nx-mom-go" data-state={session.state} aria-live="polite">
          {(active?.photo ?? warm?.photo ?? train?.photo ?? fork?.photo) && (
            // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
            <img src={active?.photo ?? warm?.photo ?? train?.photo ?? fork?.photo ?? ""} alt="" />
          )}
          <div>
            <small>{active ? `${active.mapTitle} · ${t("раунд {n}", { n: active.round })}` : warm ? t("Разминка · {map}", { map: warm.title }) : train ? t("Тренировка · {map}", { map: train.title }) : fork ? t("Развилка · {map}, раунд {n}", { map: fork.mapTitle, n: fork.round }) : t("Твой момент")}</small>
            <strong>
              {session.state === "starting" ? (warm ? t("Готовим разминку…") : train ? t("Готовим тренировку…") : t("Возвращаем тебя в раунд…")) : session.state === "ready" ? t("Сервер ждёт тебя") : t("Не получилось запустить сервер")}
            </strong>
            <p>
              {session.state === "starting"
                ? t("Поднимаем отдельный сервер, это до минуты. Страницу можно не обновлять.")
                : session.state === "ready"
                  ? session.fork ? t("Скинь адрес остальным из той игры: каждый окажется на своём месте. За тех, кто не зашёл, сыграют боты. Начать — .go в чат.") : train ? t("Меню — пинг (колёсико мыши) или .menu в чат. Выбери раскидку: сервер поставит в точку броска профи, после броска скажет, куда легла граната. .next — следующая, .again — встать снова.") : warm ? t("Десять дуэлей подряд. Каждый соперник уже убил тебя в этом месте.") : t("В игре: .retry — заново, .watch — посмотреть, как было, .bots — сложность соперников.")
                  : t("Попробуй ещё раз через минуту.")}
            </p>
          </div>
          {session.state === "starting" && <Loader2 className="size-9 animate-spin" aria-hidden />}
          {session.state === "ready" && session.address && <CopyConnect address={session.address} password={session.password} />}
        </section>
      )}

      {warmups.length > 0 && (
        <section className="nx-part nx-mom-warm">
          <div>
            <h2>{t("Разминка на твоих смертях")}</h2>
            <p>{t("Десять дуэлей, в которых тебя убили: то же место, то же оружие, тот же соперник. Отыграйся перед игрой.")}</p>
          </div>
          <ul>
            {warmups.map((w) => (
              <li key={w.map}>
                <button type="button" disabled={pending || session?.state === "starting"} onClick={() => play({ warmup: w.map })}>
                  {w.photo && (
                    // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                    <img src={w.photo} alt="" loading="lazy" />
                  )}
                  <Crosshair aria-hidden />
                  <strong>{w.title}</strong>
                  <small>{t("дуэлей: {n}", { n: w.n })}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {trainings.length > 0 && (
        <section className="nx-part nx-mom-warm">
          <div>
            <h2>{t("Тренировка: раскидки профи")}</h2>
            <p>{t("Раскидки топ-игроков из их матчей. Сервер ставит в точку броска с тем же углом и подсказывает, как кидать; после броска — «в точку» или на сколько мимо.")}</p>
          </div>
          <ul>
            {trainings.map((w) => (
              <li key={w.map}>
                <button type="button" disabled={pending || session?.state === "starting"} onClick={() => play({ train: w.map })}>
                  {w.photo && (
                    // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                    <img src={w.photo} alt="" loading="lazy" />
                  )}
                  <Bomb aria-hidden />
                  <strong>{w.title}</strong>
                  <small>{t("раскидок: {n}", { n: w.n })}</small>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {(moments.length > 0 || forks.length > 0) && <div className="nx-part nx-mom-tabs" role="group" aria-label={t("Какие моменты показать")}>
        <button type="button" aria-pressed={only === "lost"} onClick={() => setOnly("lost")}>
          {t("Проигранные")} <b>{moments.filter((m) => !m.won).length}</b>
        </button>
        <button type="button" aria-pressed={only === "all"} onClick={() => setOnly("all")}>
          {t("Все")} <b>{moments.length}</b>
        </button>
        {forks.length > 0 && (
          <button type="button" aria-pressed={only === "fork"} onClick={() => setOnly("fork")}>
            {t("Развилки")} <b>{forks.length}</b>
          </button>
        )}
      </div>}

      {only === "fork" && <p className="nx-part nx-mom-hint">{t("Середина раунда, вся десятка на своих местах. Соберитесь и доиграйте иначе: рейтинг не меняется, зато спор решён.")}</p>}
      <div className="nx-part nx-moms">
        {only === "fork" &&
          forks.map((f) => (
            <article key={f.key} data-won={f.won || undefined}>
              <div className="nx-mom-top">
                {f.radar ? (
                  <Radar r={f.radar} />
                ) : (
                  f.photo && (
                    // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                    <img src={f.photo} alt="" loading="lazy" />
                  )
                )}
                <strong>
                  {f.mine}
                  <small>vs</small>
                  {f.theirs}
                </strong>
                <em>{f.won ? t("Вы взяли раунд") : t("Вы отдали раунд")}</em>
              </div>
              <h3>
                {f.mapTitle} <span>{t("раунд {n}", { n: f.round })}</span>
              </h3>
              <p>{f.planted ? t("бомба: {n} с", { n: Math.round(f.left) }) : t("осталось {n} с", { n: Math.round(f.left) })}</p>
              <div className="nx-mom-foot">
                <span>{f.when}</span>
                <button type="button" disabled={pending || session?.state === "starting"} onClick={() => play({ analysis: f.analysis, round: f.round, fork: true })}>
                  <GitFork aria-hidden />
                  {t("Доиграть иначе")}
                </button>
              </div>
            </article>
          ))}
        {shown.map((m) => {
          const here = active?.key === m.key;
          return (
            <article key={m.key} data-won={m.won || undefined}>
              <div className="nx-mom-top">
                {m.radar ? (
                  <Radar r={m.radar} />
                ) : (
                  m.photo && (
                    // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
                    <img src={m.photo} alt="" loading="lazy" />
                  )
                )}
                <strong>
                  1<small>vs</small>
                  {m.vs}
                </strong>
                <em>{m.won ? t("Выиграл") : m.vs - m.kills === 1 ? t("Не хватило одного") : t("Проиграл")}</em>
              </div>
              <h3>
                {m.mapTitle} <span>{t("раунд {n}", { n: m.round })}</span>
              </h3>
              <p>
                {[m.place, m.gun, t("{n} HP", { n: m.hp }), m.planted ? t("бомба: {n} с", { n: Math.round(m.left) }) : t("осталось {n} с", { n: Math.round(m.left) })].filter(Boolean).join(" · ")}
              </p>
              <p className="nx-mom-foes">{t("Против: {names}", { names: m.foes.join(", ") })}</p>
              <div className="nx-mom-foot">
                <span>
                  {m.when} · {t("убил {n}", { n: m.kills })}
                </span>
                <button type="button" disabled={pending || session?.state === "starting"} onClick={() => play({ analysis: m.analysis, round: m.round })}>
                  {here ? <RotateCcw aria-hidden /> : <Play aria-hidden />}
                  {here ? t("Ещё раз") : t("Переиграть")}
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
