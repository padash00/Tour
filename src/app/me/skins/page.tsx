import { SettingsFrame } from "@/components/next/settings";
import { newUi } from "@/lib/ui-version-server";
import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Crown } from "lucide-react";
import { requirePlayer } from "@/lib/auth";
import { isPremium } from "@/lib/premium";
import { getT } from "@/lib/i18n/server";
import { isServerSkins } from "@/lib/settings";
import { enforceSkinSubscription, getLoadout } from "@/lib/skins";
import { Button, Container, Eyebrow, PageTitle } from "@/components/ds";
import { SkinEditor } from "@/components/skins/editor";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Мои скины"), robots: { index: false } };
}

/** Скины игрока на серверах клуба: привязаны к Steam-аккаунту, которым он вошёл на сайт */
export default async function SkinsPage() {
  const t = await getT();
  const player = await requirePlayer("/me/skins");
  // подписки нет — раскраски и перчатки снимаются сразу, не дожидаясь обхода
  if (!isPremium(player.premium_until)) await enforceSkinSubscription([player.steam_id]).catch(() => {});
  const [view, enabled] = await Promise.all([getLoadout(player.steam_id), isServerSkins().catch(() => true)]);
  const upsell = !isPremium(player.premium_until) && (
    <div className="mb-6 flex flex-wrap items-center gap-4 rounded-surface border border-premium/45 bg-premium/[0.08] p-4">
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-premium/[0.18] text-premium">
        <Crown className="size-5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1">
        <div className="text-[16px] font-bold text-fg">{t("Раскраски открываются с подпиской F16")}</div>
        <p className="mt-0.5 text-[14px] leading-relaxed text-fg-2">{t("Без подписки можно выбрать любой нож без раскраски. Раскраски оружия и ножа и перчатки — с подпиской.")}</p>
      </div>
      <Button href="/me/settings/premium" size="sm" icon={<Crown />}>{t("Разблокировать с подпиской")}</Button>
    </div>
  );
  if (await newUi()) {
    return (
      <Container width="wide" className="pb-16 pt-6 sm:pt-8">
        <SettingsFrame player={player} t={t}>
          <PageTitle>{t("Мои скины")}</PageTitle>
          {upsell}
          <SkinEditor loadout={view.loadout} pending={view.pending} stale={view.stale} enabled={enabled} premium={isPremium(player.premium_until)} />
        </SettingsFrame>
      </Container>
    );
  }
  return (
    <Container className="pb-16 pt-6 sm:pt-8">
      <Link href="/me" className="-ml-1 inline-flex min-h-11 items-center gap-1 text-meta text-fg-3 hover:text-fg sm:min-h-0">
        <ArrowLeft className="size-4" aria-hidden />
        {t("Профиль")}
      </Link>
      <header className="mb-6 mt-3">
        <Eyebrow tone="accent">{t("Серверы F16 Arena")}</Eyebrow>
        <PageTitle className="mt-1">{t("Мои скины")}</PageTitle>
        <p className="mt-2 max-w-[70ch] text-[15px] leading-relaxed text-fg-2">
          {t("Соберите набор для каждой стороны: оружие, нож, перчатки, износ. Он привязан к вашему Steam-аккаунту и действует на серверах клуба — в лобби и свободной игре. То, что вы выбрали в игре через !skins, уже здесь.")}
        </p>
      </header>
      {upsell}
      <SkinEditor loadout={view.loadout} pending={view.pending} stale={view.stale} enabled={enabled} premium={isPremium(player.premium_until)} />
    </Container>
  );
}
