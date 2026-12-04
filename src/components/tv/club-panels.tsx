/* eslint-disable @next/next/no-img-element -- аватары и превью: внешние картинки Steam и Allstar */
import type { ClipThumb, DayTopRow, FeedItem, SeasonBoardRow } from "@/lib/club-feed";
import { feedText } from "@/lib/club-feed-text";
import type { T } from "@/lib/i18n/core";
import { mapLabel } from "@/lib/maps";
import { cn } from "../ui";

/*
 * Экраны клуба для телевизора в зале (вне турнира): идущие игры лобби, лучшие за день, сезон Микса, лента и хайлайты.
 * Размеры в vw/vh — как у экранов турнира: читается с пяти метров.
 */

export type TvGame = { id: string; team1: string; team2: string; score1: number; score2: number; map: string | null; series: string | null; code: string };
export type TvGathering = { code: string; host: string; pool: number; need: number };

function Face({ src, name, size }: { src: string | null; name: string; size: string }) {
  return src ? (
    <img src={src} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="grid shrink-0 place-items-center rounded-full bg-surface-3 font-bold text-fg-2" style={{ width: size, height: size, fontSize: `calc(${size} * 0.4)` }}>
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

const ratingCls = (r: number) => (r >= 1.15 ? "text-ok" : r < 0.9 ? "text-danger" : "text-fg");

export function ClubLivePanel({ games, gathering }: { games: TvGame[]; gathering: TvGathering[] }) {
  const big = games.length === 1;
  return (
    <div className="flex h-full flex-col gap-[2vh]">
      <div className={cn("grid min-h-0 flex-1 gap-[2vh]", big ? "grid-rows-1" : games.length === 2 ? "grid-rows-2" : "auto-rows-fr grid-cols-2")}>
        {games.slice(0, 4).map((g) => (
          <div key={g.id} className="relative flex flex-col justify-center overflow-hidden rounded-[1vw] border border-line-subtle bg-surface/85 px-[3vw]">
            <div className="absolute inset-y-0 left-0 w-[0.35vw] bg-danger" />
            <div className="flex items-center justify-between text-[1.2vw] text-fg-3">
              <span className="inline-flex items-center gap-[0.6vw] font-semibold uppercase tracking-[0.2em] text-danger">
                <span className="size-[0.8vw] animate-pulse rounded-full bg-danger" /> Live
              </span>
              <span className="uppercase tracking-[0.2em]">
                {g.map ? mapLabel(g.map) : ""}
                {g.series ? ` · ${g.series}` : ""} · #{g.code}
              </span>
            </div>
            <div className="mt-[2vh] grid grid-cols-[1fr_auto_1fr] items-center gap-[2vw]">
              <div className={cn("truncate text-right font-semibold tracking-[-0.02em]", big ? "text-[4vw]" : "text-[2.4vw]")}>{g.team1}</div>
              <div className={cn("num font-semibold leading-none tracking-[-0.03em]", big ? "text-[10vw]" : "text-[5vw]")}>
                {g.score1}
                <span className="text-fg-3">:</span>
                {g.score2}
              </div>
              <div className={cn("truncate font-semibold tracking-[-0.02em]", big ? "text-[4vw]" : "text-[2.4vw]")}>{g.team2}</div>
            </div>
          </div>
        ))}
      </div>
      {gathering.length > 0 && (
        <div className="flex shrink-0 flex-wrap gap-[1vw]">
          {gathering.slice(0, 4).map((l) => (
            <div key={l.code} className="flex items-center gap-[1vw] rounded-[0.8vw] border border-accent/40 bg-accent/[0.08] px-[1.4vw] py-[1.2vh] text-[1.3vw]">
              <span className="font-semibold uppercase tracking-[0.14em] text-accent">Идёт набор</span>
              <span className="text-fg-2">
                #{l.code} · {l.host}
              </span>
              <span className="num font-bold">
                {l.pool}/{l.need}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Таблица игроков: место, аватар, ник, справа — рейтинг и подпись */
function Board<R extends { steam_id: string; nickname: string; avatar_url: string | null; rating: number }>({ rows, note, extra }: { rows: R[]; note: (r: R) => string; extra?: (r: R, i: number) => string | null }) {
  return (
    <div className="grid h-full auto-rows-fr gap-[1.1vh]" style={{ gridTemplateRows: `repeat(${Math.max(rows.length, 5)}, minmax(0, 1fr))` }}>
      {rows.map((r, i) => (
        <div key={r.steam_id} className={cn("flex items-center gap-[1.6vw] rounded-[0.8vw] border px-[2vw]", i === 0 ? "border-gold/50 bg-gold/[0.1]" : "border-line-subtle bg-surface/85")}>
          <span className={cn("num w-[2.4vw] text-center text-[2.2vw] font-bold", i === 0 ? "text-gold" : "text-fg-3")}>{i + 1}</span>
          <Face src={r.avatar_url} name={r.nickname} size="5.4vh" />
          <span className="min-w-0 flex-1 truncate text-[2.1vw] font-semibold tracking-[-0.01em]">{r.nickname}</span>
          {extra?.(r, i) && <span className="num text-[1.5vw] font-semibold text-gold">{extra(r, i)}</span>}
          <span className="num w-[14vw] text-right text-[1.4vw] text-fg-3">{note(r)}</span>
          <span className={cn("num w-[7vw] text-right text-[2.6vw] font-bold", ratingCls(r.rating))}>{r.rating.toFixed(2)}</span>
        </div>
      ))}
    </div>
  );
}

export function DayTopPanel({ rows }: { rows: DayTopRow[] }) {
  return <Board rows={rows} note={(r) => `${r.kills}–${r.deaths} · карт: ${r.maps}`} />;
}

export function SeasonPanel({ rows }: { rows: SeasonBoardRow[] }) {
  return <Board rows={rows} note={(r) => (r.qualified ? `карт: ${r.maps}` : `карт: ${r.maps} · вне зачёта`)} extra={(r) => (r.prize ? `${r.prize.toLocaleString("ru-RU")} тг` : null)} />;
}

export function FeedPanel({ items, t }: { items: FeedItem[]; t: T }) {
  const shown = items.slice(0, 7);
  return (
    <div className="grid h-full gap-[1.1vh]" style={{ gridTemplateRows: `repeat(${Math.max(shown.length, 5)}, minmax(0, 1fr))` }}>
      {shown.map((x) => (
        <div key={x.key} className="flex items-center gap-[1.6vw] rounded-[0.8vw] border border-line-subtle bg-surface/85 px-[2vw]">
          <Face src={x.avatar_url} name={x.nickname} size="5.4vh" />
          <span className="shrink-0 text-[2vw] font-semibold tracking-[-0.01em]">{x.nickname}</span>
          <span className={cn("min-w-0 flex-1 truncate text-[1.8vw]", x.kind === "record" || x.kind === "achievement" ? "text-gold" : "text-fg-2")}>{feedText(x, t)}</span>
        </div>
      ))}
    </div>
  );
}

export function ClipsPanel({ clips }: { clips: ClipThumb[] }) {
  return (
    <div className="flex h-full flex-col gap-[2vh]">
      <div className="grid min-h-0 flex-1 grid-cols-3 grid-rows-2 gap-[1.2vw]">
        {clips.slice(0, 6).map((c) => (
          <div key={c.id} className="relative overflow-hidden rounded-[0.8vw] border border-line-subtle bg-surface">
            <img src={c.thumb} alt="" className="absolute inset-0 size-full object-cover" />
            <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent px-[1.2vw] pb-[1.2vh] pt-[4vh]">
              <div className="truncate text-[1.6vw] font-semibold text-white">{c.nickname}</div>
              <div className="truncate text-[1.1vw] text-white/75">{c.title}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="shrink-0 text-[1.4vw] text-fg-2">Свой хайлайт — в профиле на сайте, вкладка «Хайлайты».</div>
    </div>
  );
}
