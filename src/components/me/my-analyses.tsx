import { GameCards } from "@/components/next/profile-cup";
import { getMapImages } from "@/lib/settings";
import { newUi } from "@/lib/ui-version-server";
import Link from "next/link";
import { EmptyState, Section } from "@/components/ds";
import { PremiumLock } from "@/components/premium-lock";
import { analysesOfPlayer } from "@/lib/analysis";
import { formatDateTime } from "@/lib/format";
import { getT } from "@/lib/i18n/server";
import { isPremium } from "@/lib/premium";
import type { Player } from "@/lib/types";

const mapTitle = (m: string) => m.replace(/^de_/, "").replace(/^./, (c) => c.toUpperCase());

/** «Разбор» — вкладка в собственном профиле: карты, где играл сам игрок. Открывается только с подпиской. */
export async function MyAnalyses({ player }: { player: Player }) {
  const t = await getT();
  if (!isPremium(player.premium_until)) return <PremiumLock />;
  const mine = await analysesOfPlayer(player.steam_id);
  if (mine.length && (await newUi())) {
    const images = await getMapImages();
    return (
      <section>
        <div className="nx-over-title">
          <h2>{t("Разбор моих игр")}</h2>
        </div>
        <GameCards
          t={t}
          games={mine.map((a) => ({
            key: a.id,
            href: `/analysis/${a.id}/player/${player.steam_id}`,
            photo: images[a.map] ?? null,
            won: undefined,
            score: `${a.score_a ?? "?"}:${a.score_b ?? "?"}`,
            title: `${a.team_a} — ${a.team_b}`,
            sub: `${mapTitle(a.map)} · ${formatDateTime(a.created_at, t.lang)}`,
            stats: [],
          }))}
        />
      </section>
    );
  }
  return (
    <Section title={t("Разбор моих игр")}>
      {mine.length ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {mine.map((a) => (
            <Link
              key={a.id}
              href={`/analysis/${a.id}/player/${player.steam_id}`}
              className="rounded-surface bg-surface p-4 shadow-[inset_0_0_0_1px_var(--color-line-subtle)] transition-shadow duration-[var(--dur-hover)] hover:shadow-[inset_0_0_0_1.5px_var(--color-accent)]"
            >
              <div className="text-micro font-semibold uppercase text-fg-3">{mapTitle(a.map)}</div>
              <div className="mt-1 truncate text-[16px] font-bold text-fg">
                {a.team_a} <span className="num text-accent">{a.score_a ?? "?"}:{a.score_b ?? "?"}</span> {a.team_b}
              </div>
              <div className="mt-1 text-meta text-fg-3">{formatDateTime(a.created_at)}</div>
            </Link>
          ))}
        </div>
      ) : (
        <EmptyState title={t("Разборов пока нет")} text={t("Сыграйте карту на сервере клуба — через несколько минут после неё здесь появится разбор вашей игры.")} />
      )}
    </Section>
  );
}
