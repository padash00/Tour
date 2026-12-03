"use client";

import Link from "next/link";
import { Link2, Lock, Play, X } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { clipsSeen } from "@/app/actions/clips";
import type { ClipView } from "@/lib/allstar";
import { playerSrc } from "@/lib/allstar-core";
import { Avatar, Button, Dialog, cn } from "@/components/ds";
import { refreshViewer, useViewer } from "@/components/viewer";
import { useT } from "@/lib/i18n/client";

/*
 * Хайлайты: карточки клипов, окно с плеером Allstar и плашка «Новый хайлайт матча».
 * Видео играет плеер сервиса (iframe): он сам показывает «клип в пути», пока рендер не закончен.
 */

type Where = "userProfile" | "matchResults" | "homePage";

const seconds = (n: number | null) => (n == null ? "" : `0:${String(Math.round(n)).padStart(2, "0")}`);

export function ClipDialog({ clip, onClose, where }: { clip: ClipView | null; onClose: () => void; where: Where }) {
  const t = useT();
  const { player } = useViewer();
  const [copied, setCopied] = useState(false);
  if (!clip) return null;
  // закрытый клип: видео не отдаётся, вместо плеера — что даёт подписка
  if (clip.locked) {
    const own = !!player && player.steam_id === clip.steamId;
    return (
      <Dialog open onClose={onClose} title={t("Хайлайт по подписке")}>
        <div className="relative overflow-hidden rounded-surface bg-surface-3">
          <div className="aspect-video w-full">
            {clip.thumb && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={clip.thumb} alt="" className="size-full object-cover opacity-40 blur-[3px]" />
            )}
          </div>
          <span className="absolute left-1/2 top-1/2 grid size-12 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/60 text-premium">
            <Lock className="size-5" aria-hidden />
          </span>
        </div>
        <p className="mt-4 text-[15px] font-semibold text-fg">{clip.title || t("Лучший момент")}</p>
        <p className="mt-1 text-[14px] leading-relaxed text-fg-2">
          {own
            ? t("Один хайлайт в неделю открыт всем. Остальные открываются с подпиской F16 — оформить её можно у администратора клуба.")
            : t("Этот хайлайт откроется, когда игрок оформит подписку F16. Без подписки открыт один хайлайт в неделю.")}
        </p>
      </Dialog>
    );
  }
  const share = async () => {
    const url = clip.steamId ? `${location.origin}/players/${clip.steamId}?tab=clips&clip=${clip.id}` : location.href;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };
  return (
    <Dialog open onClose={onClose} title={t("Хайлайт матча")} size="wide">
      <div className="overflow-hidden rounded-surface bg-black">
        <iframe
          key={clip.id}
          src={playerSrc(clip.url, player?.steam_id ?? null, where, true)}
          title={clip.title || t("Хайлайт матча")}
          allow="clipboard-write; autoplay; fullscreen"
          allowFullScreen
          className="block aspect-video w-full border-0"
        />
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-3">
        <Avatar src={clip.avatar} name={clip.nickname ?? "?"} size="md" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[16px] font-semibold text-fg">{clip.title || t("Лучший момент")}</div>
          <div className="mt-0.5 flex flex-wrap gap-x-2 text-meta text-fg-3">
            {clip.nickname && clip.steamId && (
              <Link href={`/players/${clip.steamId}?tab=clips`} className="font-medium text-accent hover:underline" onClick={onClose}>
                {clip.nickname}
              </Link>
            )}
            <span>{new Date(clip.createdAt).toLocaleDateString(t.lang === "kk" ? "kk-KZ" : "ru-RU", { day: "numeric", month: "long", year: "numeric" })}</span>
            {clip.gameHref && (
              <Link href={clip.gameHref} className="text-fg-2 hover:text-fg" onClick={onClose}>
                · {t("Страница матча")}
              </Link>
            )}
          </div>
        </div>
        <Button variant="secondary" size="sm" icon={<Link2 />} onClick={share}>
          {copied ? t("Ссылка скопирована") : t("Поделиться хайлайтом")}
        </Button>
      </div>
    </Dialog>
  );
}

function ClipCard({ clip, onOpen, showPlayer }: { clip: ClipView; onOpen: () => void; showPlayer: boolean }) {
  const t = useT();
  const pending = clip.status === "Submitted" || clip.status === "Queued";
  return (
    <button
      type="button"
      onClick={onOpen}
      className="group overflow-hidden rounded-surface bg-surface text-left shadow-[inset_0_0_0_1px_var(--color-line-subtle)] transition-shadow duration-[var(--dur-hover)] hover:shadow-[inset_0_0_0_1.5px_var(--color-accent)]"
    >
      <span className="relative block aspect-video overflow-hidden bg-surface-3">
        {clip.thumb && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={clip.thumb} alt="" loading="lazy" className={cn("absolute inset-0 size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]", clip.locked && "opacity-60 blur-[2px]")} />
        )}
        <span className="absolute inset-0 bg-gradient-to-t from-black/60 via-transparent to-transparent" aria-hidden />
        <span className={cn("absolute left-1/2 top-1/2 grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55 backdrop-blur-sm transition-colors", clip.locked ? "text-premium" : "text-white group-hover:bg-accent group-hover:text-accent-ink")}>
          {clip.locked ? <Lock className="size-5" aria-hidden /> : <Play className="size-5 translate-x-px" aria-hidden />}
        </span>
        {clip.locked && <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-micro font-semibold text-premium">{t("По подписке")}</span>}
        {!clip.locked && (pending || clip.status === "OnDemand") && (
          <span className="absolute left-2 top-2 rounded-full bg-black/65 px-2 py-0.5 text-micro font-semibold text-white">{pending ? t("Готовится") : t("По нажатию")}</span>
        )}
        {clip.length != null && !pending && <span className="num absolute bottom-2 right-2 rounded bg-black/65 px-1.5 py-0.5 text-micro text-white">{seconds(clip.length)}</span>}
      </span>
      <span className="block px-3 py-2.5">
        <span className="block truncate text-[14px] font-semibold text-fg group-hover:text-accent">{clip.title || t("Лучший момент")}</span>
        <span className="mt-0.5 block truncate text-micro text-fg-3">
          {showPlayer && clip.nickname ? `${clip.nickname} · ` : ""}
          {new Date(clip.createdAt).toLocaleDateString(t.lang === "kk" ? "kk-KZ" : "ru-RU", { day: "numeric", month: "short" })}
        </span>
      </span>
    </button>
  );
}

/** Сетка клипов. openId — клип из адреса (?clip=…), открывается сразу */
export function ClipGrid({ clips, where, openId, showPlayer = false, className }: { clips: ClipView[]; where: Where; openId?: string | null; showPlayer?: boolean; className?: string }) {
  const [open, setOpen] = useState<ClipView | null>(null);
  const { player } = useViewer();
  // клип из адреса открываем после загрузки страницы: окно рисуется только в браузере
  useEffect(() => {
    const first = clips.find((c) => c.id === openId);
    if (!first) return;
    const id = setTimeout(() => setOpen(first), 0);
    return () => clearTimeout(id);
    // один раз при заходе по ссылке
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);
  const show = (clip: ClipView) => setOpen(clip);
  useEffect(() => {
    if (open && player && open.steamId === player.steam_id) void clipsSeen().then(() => refreshViewer());
    // свой клип открыт по ссылке — плашка о нём не нужна
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player?.id, open?.id]);
  return (
    <>
      <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4", className)}>
        {clips.map((c) => (
          <ClipCard key={c.id} clip={c} showPlayer={showPlayer} onOpen={() => show(c)} />
        ))}
      </div>
      <ClipDialog clip={open} onClose={() => setOpen(null)} where={where} />
    </>
  );
}

const noSub = () => () => {};

/**
 * Плашка в углу: готов новый клип игрока. Ставится один раз в шапке, но рисуется прямо в body:
 * шапка размывает фон, а внутри такого блока «fixed» считается от шапки, и плашка уезжала за верх экрана.
 */
export function ClipToast() {
  const t = useT();
  const { clip } = useViewer();
  const [open, setOpen] = useState<ClipView | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);
  // на сервере body нет: в браузере true, при серверной отрисовке false
  const mounted = useSyncExternalStore(noSub, () => true, () => false);
  const done = () => {
    if (clip) setHidden(clip.id);
    void clipsSeen().then(() => refreshViewer());
  };
  return (
    <>
      {mounted && clip && clip.id !== hidden && !open && createPortal(
        <div role="status" className="fixed bottom-4 right-4 z-40 w-[min(320px,calc(100vw-2rem))] overflow-hidden rounded-surface border border-line bg-elevated shadow-[var(--shadow-pop)] animate-[pop_var(--dur-modal)_cubic-bezier(.2,.8,.2,1)]">
          <div className="flex items-center justify-between gap-3 px-4 pt-3">
            <span className="text-[14px] font-semibold text-fg">{t("Новый хайлайт матча")}</span>
            <button type="button" onClick={done} aria-label={t("Закрыть")} className="grid size-7 place-items-center rounded-full text-fg-3 hover:bg-ink/[0.08] hover:text-fg">
              <X className="size-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => {
              setOpen(clip);
              done();
            }}
            className="group relative mx-4 mt-2 block aspect-video w-[calc(100%-2rem)] overflow-hidden rounded-control bg-surface-3"
          >
            {clip.thumb && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={clip.thumb} alt="" className="absolute inset-0 size-full object-cover" />
            )}
            <span className={cn("absolute left-1/2 top-1/2 grid size-10 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-black/55", clip.locked ? "text-premium" : "text-white group-hover:bg-accent group-hover:text-accent-ink")}>
              {clip.locked ? <Lock className="size-5" aria-hidden /> : <Play className="size-5 translate-x-px" aria-hidden />}
            </span>
          </button>
          <div className="truncate px-4 pt-2 text-meta text-fg-2">{clip.title}</div>
          <div className="flex gap-2 px-4 pb-4 pt-3">
            <Button
              size="sm"
              onClick={() => {
                setOpen(clip);
                done();
              }}
            >
              {clip.locked ? t("Как открыть") : t("Смотреть")}
            </Button>
            <Button size="sm" variant="ghost" onClick={done}>
              {t("Закрыть")}
            </Button>
          </div>
        </div>,
        document.body,
      )}
      <ClipDialog clip={open} onClose={() => setOpen(null)} where="homePage" />
    </>
  );
}
