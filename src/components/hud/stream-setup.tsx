"use client";

import { useEffect, useRef, useState } from "react";
import { CopyField } from "@/components/forms";
import { buttonClass, cn } from "@/components/ds";
import { DEMO, DEMO_SELF, useHud } from "./hud-data";
import { ProHud, SelfCard } from "./hud-view";
import type { CSSProperties } from "react";
import { ACCENTS, DEMO_FORM, FormCard, GoalBar, MatchBar, MiniBar, PromoStrip } from "./hud-widgets";
import { DEMO_SERIES, Scenes, SeriesBar, demoScene } from "./hud-scenes";

type Props = { hudKey: string; site: string; nick: string; avatar: string | null; servers: string[] };

const SCENES = [
  ["", "Игра"],
  ["veto", "Вето карт"],
  ["warmup", "Скоро начнём"],
  ["paused", "Пауза"],
  ["timeout", "Тайм-аут"],
  ["gameover", "Итог карты"],
] as const;

/** Плашки своей игры: вид, размер источника в OBS */
const LOOKS = [
  ["", "Карточка", "Ник, рейтинг, У/С/А в матче, счёт за сегодня", "520 × 360"],
  ["mini", "Мини", "Узкая полоска: ник, сегодня, серия побед", "460 × 200"],
  ["form", "Форма", "У/С, урон, % в голову за 10 карт, последние игры", "500 × 420"],
  ["match", "Матч", "Карта, счёт и ваша игра вживую; вне матча прячется", "660 × 200"],
] as const;

/** Сцена 1920×1080, уменьшенная под ширину блока */
function Stage({ scene }: { scene: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  const [t0] = useState(() => Date.now());
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setW(e.contentRect.width));
    if (box.current) o.observe(box.current);
    return () => o.disconnect();
  }, []);
  return (
    <div ref={box} className="hx-demo-pro">
      <div style={{ transform: `scale(${w / 1920})` }}>
        <ProHud g={DEMO} m={null} at={0} demo />
        <SeriesBar s={DEMO_SERIES} />
        {scene && <Scenes g={demoScene(scene)} m={null} s={scene === "veto" ? { ...DEMO_SERIES, status: "veto" } : DEMO_SERIES} at={t0} />}
      </div>
    </div>
  );
}

/** Настройка худов: что стримишь — предпросмотр, шаги, ссылки для OBS и «идут ли данные» */
export function StreamSetup({ hudKey, site, nick, avatar, servers }: Props) {
  const [mode, setMode] = useState<"self" | "pro">("self");
  const [server, setServer] = useState("");
  const [scene, setScene] = useState("");
  const [look, setLook] = useState<(typeof LOOKS)[number][0]>("");
  const [color, setColor] = useState<keyof typeof ACCENTS>("orange");
  const [goal, setGoal] = useState(0);
  const extra = [look && `view=${look}`, color !== "orange" && `c=${color}`, goal > 0 && look !== "match" && `goal=${goal}`].filter(Boolean).map((x) => `&${x}`).join("");
  const live = useHud(hudKey);
  const on = !!live.g;
  const base = `${site}/hud?key=${hudKey}`;
  // предпросмотр: свои данные, если CS2 уже шлёт; иначе — ваш ник и пример цифр
  const meta = live.m ?? { me: { nick, avatar }, rating: { fp: 0, games: 3, calibrated: false, tier: null, need: 10 }, day: { w: 3, l: 1 }, avatars: {}, guard: true, form: DEMO_FORM };
  const size = LOOKS.find((l) => l[0] === look)![3];
  const modes = [
    ["self", "Стримлю свою игру"],
    ["pro", "Веду трансляцию матча"],
  ] as const;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Что стримите">
        {modes.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={mode === k} className={buttonClass(mode === k ? "primary" : "secondary", "lg")} onClick={() => setMode(k)}>
            {l}
          </button>
        ))}
      </div>

      <div className="hx-demo">
        {mode === "self" ? (
          <div className="hx-demo-self hx-stack" style={{ "--hx-acc": ACCENTS[color] } as CSSProperties}>
            {look === "mini" ? <MiniBar m={meta} /> : look === "form" ? <FormCard m={meta} /> : look === "match" ? <MatchBar g={DEMO_SELF} m={meta} /> : <SelfCard g={DEMO_SELF} m={meta} />}
            {look !== "match" && <GoalBar m={meta} goal={goal} />}
            <PromoStrip m={meta} demo />
          </div>
        ) : (
          <Stage scene={scene} />
        )}
      </div>

      {mode === "self" && (
        <div className="hx-pick" role="group" aria-label="Вид плашки">
          {LOOKS.map(([k, l, d]) => (
            <button key={k || "card"} type="button" aria-pressed={look === k} onClick={() => setLook(k)}>
              <strong>{l}</strong>
              <span>{d}</span>
            </button>
          ))}
        </div>
      )}

      {mode === "self" && (
        <div className="flex flex-wrap items-center gap-x-8 gap-y-4">
          <div className="flex items-center gap-2" role="group" aria-label="Цвет плашки">
            <span className="text-sm opacity-70">Цвет</span>
            {(Object.keys(ACCENTS) as (keyof typeof ACCENTS)[]).map((k) => (
              <button
                key={k}
                type="button"
                aria-label={k}
                aria-pressed={color === k}
                onClick={() => setColor(k)}
                className={cn("size-8 rounded-full border-2", color === k ? "border-white" : "border-transparent")}
                style={{ background: ACCENTS[k] }}
              />
            ))}
          </div>
          {look !== "match" && (
            <label className="flex items-center gap-2 text-sm">
              <span className="opacity-70">Цель стрима, побед</span>
              <select value={goal} onChange={(e) => setGoal(Number(e.target.value))} className="rounded-md border border-white/15 bg-transparent px-2 py-1">
                {[0, 3, 5, 7, 10].map((n) => (
                  <option key={n} value={n} className="bg-neutral-900">
                    {n ? n : "без цели"}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}

      {mode === "pro" && (
        <div className="space-y-2">
          <p className="text-sm opacity-70">Сцены включаются сами по ходу матча. Посмотреть:</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Сцена">
            {SCENES.map(([k, l]) => (
              <button key={k || "game"} type="button" aria-pressed={scene === k} className={buttonClass(scene === k ? "primary" : "secondary", "sm")} onClick={() => setScene(k)}>
                {l}
              </button>
            ))}
          </div>
        </div>
      )}

      <ol className="hx-steps">
        <li>
          <h2>Файл для CS2</h2>
          <p>
            Положите его в папку игры: Steam → CS2 → правой кнопкой «Свойства» → «Установленные файлы» → «Обзор», дальше <b>game → csgo → cfg</b>. Перезапустите CS2. Это нужно один раз. Файл личный: никому его не передавайте.
          </p>
          <a href="/api/stream/cfg" download className={buttonClass("primary", "md")}>
            Скачать файл
          </a>
          <p className={cn("hx-live", on && "hx-on")} role="status">
            {on ? "Данные из CS2 идут" : "Данных из CS2 пока нет: запустите игру с этим файлом"}
          </p>
        </li>
        <li>
          <h2>Ссылка в OBS</h2>
          <p>
            Источники → «+» → «Браузер». {mode === "self" ? `Ширина ${size.split(" × ")[0]}, высота ${size.split(" × ")[1]}. Плашку поставьте мышкой, куда удобно. Нужно несколько — добавьте несколько источников.` : "Ширина 1920, высота 1080, поверх захвата CS2."}
          </p>
          <CopyField value={mode === "self" ? `${base}${extra}` : `${base}&view=pro${server ? `&server=${server}` : ""}`} />
          {mode === "pro" && (
            <>
              <p>Сервер матча — тогда худ сам покажет вето карт, «Скоро начнём», паузы, итог карты и счёт серии. Выберите и скопируйте ссылку заново:</p>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Сервер матча">
                {["", ...servers].map((x) => (
                  <button key={x || "none"} type="button" aria-pressed={server === x} className={buttonClass(server === x ? "primary" : "secondary", "sm")} onClick={() => setServer(x)}>
                    {x || "Без сервера"}
                  </button>
                ))}
              </div>
              <p>Отдельный радар — ширина 1080, высота 1080:</p>
              <CopyField value={`${base}&view=radar`} />
            </>
          )}
        </li>
        {mode === "pro" && (
          <>
            <li>
              <h2>Вид игры</h2>
              <p>
                Зайдите на матч через GOTV и введите в консоли <b>cl_draw_only_deathnotices 1</b>: стандартный интерфейс спрячется, останется лента убийств. После трансляции верните его: <b>cl_draw_only_deathnotices 0</b>.
              </p>
            </li>
            <li>
              <h2>Задержка потока</h2>
              <p>
                Зрители видят обе команды, а на наших серверах картинка идёт без задержки. Чтобы игроки не подсматривали, в OBS откройте «Настройки» → «Расширенные» → «Задержка потока» и поставьте <b>120 секунд</b>.
              </p>
            </li>
          </>
        )}
      </ol>
    </div>
  );
}
