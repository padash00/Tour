"use client";

import Link from "next/link";
import { Copy, Headphones } from "lucide-react";
import { useEffect, useState } from "react";
import { Button, buttonClass, cn } from "@/components/ds";
import { useT } from "@/lib/i18n/client";
import { prepareVoiceJoin } from "@/app/actions/voice";
import { useToast } from "./toast";

/*
 * Голосовая связь: сервер TeamSpeak клуба. Адрес — настройка TEAMSPEAK_ADDRESS в пульте.
 * «Войти» открывает программу TeamSpeak сразу на нашем сервере (ссылка ts3server://), рядом — копирование адреса.
 * Вошедшего игрока программа заводит под его ником сайта в «Телепорт», и бот узнаёт его сам (src/lib/voice.ts → matchJoins).
 */

/** Сколько человек сейчас на сервере — отдаёт сам сервер TeamSpeak клуба (обновляется раз в полминуты) */
const STATUS_URL = "https://ts.f16-arena.kz/status.json";

export const teamspeakLink = (address: string, nick?: string | null) =>
  `ts3server://${address}${nick ? `?nickname=${encodeURIComponent(nick)}&channel=${encodeURIComponent("Телепорт")}` : ""}`;

export function VoiceCard({
  address,
  wide,
  className,
  linked,
}: {
  address: string;
  wide?: boolean;
  className?: string;
  /** лобби: привязан ли зритель к своему подключению TeamSpeak (не передан — подсказка о привязке не нужна) */
  linked?: boolean;
}) {
  const t = useT();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [online, setOnline] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch(STATUS_URL, { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((s: { online?: unknown } | null) => alive && typeof s?.online === "number" && setOnline(s.online))
        .catch(() => {});
    load();
    const id = setInterval(load, 30000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);
  const [opening, setOpening] = useState(false);
  const enter = async () => {
    if (opening) return;
    setOpening(true);
    // сайт не ответил быстро — открываем без ника: войти важнее
    const nick = await Promise.race([prepareVoiceJoin().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 2500))]);
    window.location.href = teamspeakLink(address, nick);
    setTimeout(() => setOpening(false), 1500);
  };
  const copy = () =>
    navigator.clipboard.writeText(address).then(
      () => {
        setCopied(true);
        toast.success(t("Адрес скопирован — вставьте его в TeamSpeak"));
        setTimeout(() => setCopied(false), 1600);
      },
      () => toast.error(t("Не удалось скопировать: {cmd}", { cmd: address })),
    );
  return (
    <section aria-label={t("Голосовая связь")} className={cn("rounded-surface border border-line-subtle bg-surface p-5", wide && "sm:flex sm:items-center sm:justify-between sm:gap-6", className)}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-5 gap-y-3">
        {/* логотип из официального набора TeamSpeak (teamspeak.com/en/mediakit) — без изменений, с полями вокруг */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/teamspeak.svg" alt="TeamSpeak" width={118} height={32} className="h-8 w-auto shrink-0 [[data-theme=dark]_&]:brightness-0 [[data-theme=dark]_&]:invert" />
        <div className="min-w-0">
          <div className="text-[15px] font-semibold text-fg">{t("Голосовая связь")}</div>
          <div className="mt-0.5 text-meta text-fg-2">
            {t("Сервер клуба для команд:")} <span className="num font-semibold text-fg">{address}</span>
            {online !== null && online > 0 && <span className="num text-ok"> · {t("сейчас в сети: {n}", { n: online })}</span>}
          </div>
          {linked !== undefined && (
            <div className={cn("mt-1.5 flex items-start gap-1.5 text-meta", linked ? "text-ok" : "text-fg-3")}>
              <Headphones className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                {linked
                  ? t("Вы в голосе. Зайдите в канал «Телепорт» — с началом игры бот переведёт вас в комнату команды.")
                  : t("Нажмите «Войти в TeamSpeak» — бот узнает вас и с началом игры переведёт в комнату команды.")}
              </span>
            </div>
          )}
        </div>
      </div>
      <div className={cn("mt-4 flex flex-wrap items-center gap-2", wide && "sm:mt-0 sm:shrink-0")}>
        <a
          href={teamspeakLink(address)}
          className={buttonClass("primary", "md")}
          onClick={(e) => {
            e.preventDefault();
            void enter();
          }}
        >
          {t("Войти в TeamSpeak")}
        </a>
        <Button variant="secondary" size="md" icon={<Copy />} onClick={copy}>
          {copied ? t("Скопировано") : t("Скопировать адрес")}
        </Button>
        <Link href="/teamspeak" className="inline-flex min-h-9 items-center px-1 text-meta text-fg-2 underline-offset-4 hover:text-fg hover:underline">
          {t("Как подключиться")}
        </Link>
      </div>
    </section>
  );
}
