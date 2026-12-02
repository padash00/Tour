"use client";

import { useEffect } from "react";
import { Button, Container, Eyebrow } from "@/components/ds";
import { useT } from "@/lib/i18n/client";
import { RadarScene } from "@/components/radar-scene";

/** признаки «вкладка открыта на старой версии сайта» после выкладки */
const STALE_BUILD = /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Minified React error #306|Failed to find Server Action|Server Action "?\w*"? was not found|reading 'call'/i;

/** признаки обрыва связи у игрока (мобильный интернет, Wi-Fi) — сайт при этом работает */
const NETWORK = /^(?:Failed to fetch|Load failed|NetworkError when attempting to fetch resource\.?|Network request failed)$/i;

/** Ошибка на странице: спокойное сообщение без технических деталей */
export default function ErrorPage({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const t = useT();
  const offline = NETWORK.test(String(error.message ?? "").trim());
  useEffect(() => {
    // сайт обновился, а вкладка держит старую версию (ChunkLoadError, React #306 — модуль не найден):
    // один раз перезагружаем страницу — она подхватит новую версию; повтор в течение минуты не зацикливает
    if (STALE_BUILD.test(String(error.message ?? error))) {
      try {
        const last = Number(sessionStorage.getItem("f16-stale-reload") ?? 0);
        if (Date.now() - last > 60_000) {
          sessionStorage.setItem("f16-stale-reload", String(Date.now()));
          location.reload();
          return;
        }
      } catch {}
    }
    console.error(error);
    // ошибки сервера (с digest) уже записаны в журнал на сервере — шлём только браузерные
    if (!error.digest) {
      fetch("/api/client-error", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: String(error.message ?? error), path: location.pathname + location.search }),
        keepalive: true,
      }).catch(() => {});
    }
  }, [error]);

  return (
    <Container className="grid items-center gap-10 py-16 sm:py-24 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-16 lg:py-28">
      <RadarScene code={offline ? "···" : "!"} tone="danger" className="mx-auto lg:order-2 lg:mx-0" />
      <div className="lg:order-1">
        <Eyebrow tone="warn">{t("Ошибка")}</Eyebrow>
        <h1 className="mt-4 text-[38px] font-extrabold leading-[1.05] tracking-[-0.03em] text-fg text-balance sm:text-[56px]">{offline ? t("Пропала связь") : t("Что-то пошло не так")}</h1>
        <p className="mt-5 max-w-[560px] text-[17px] leading-relaxed text-fg-2">
          {offline
            ? t("Не удалось связаться с сайтом — проверьте интернет и нажмите «Попробовать снова». Если вы что-то создавали или сохраняли, сначала проверьте, не сохранилось ли уже.")
            : t("Страница не загрузилась. Попробуйте ещё раз — если ошибка повторится, сообщите администратору турнира.")}
        </p>
        {error.digest && <p className="mt-3 text-[13px] text-fg-3 num">{t("Код: {code}", { code: error.digest })}</p>}
        <div className="mt-9 flex flex-wrap gap-3">
          <Button onClick={() => retry()} size="lg" className="min-w-[220px]">
            {t("Попробовать снова")}
          </Button>
          <Button href="/" variant="secondary" size="lg" className="min-w-[180px]">
            {t("На главную")}
          </Button>
        </div>
      </div>
    </Container>
  );
}
