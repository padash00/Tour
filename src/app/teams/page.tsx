import { PageHead } from "@/components/next/page-head";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Users } from "lucide-react";
import { listTeams } from "@/lib/data";
import { parseTeamSort, sortHref, sortTeams, type TeamSortKey } from "@/lib/team-sort";
import { ClientFilter } from "@/components/public/client-filter";
import { TeamCta } from "@/components/public/team-cta";
import { TeamsNav } from "@/components/team/teams-nav";
import { Container, EmptyState, PageTitle, TeamLogo } from "@/components/ds";
import { getT } from "@/lib/i18n/server";
import { newUi } from "@/lib/ui-version-server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: t("Команды"),
    description: "Команды по CS2 на F16 Arena: составы, средний ELO, рейтинг и результаты. Создайте свою команду или найдите ту, которой нужен игрок.",
    alternates: { canonical: "/teams" },
  };
}

// поиск — в браузере (ClientFilter): страница одинакова для всех и отдаётся из кэша CDN
export const dynamic = "force-dynamic";

export default async function TeamsPage(props: PageProps<"/teams">) {
  const tx = await getT();
  const isNew = await newUi();
  const sort = parseTeamSort(await props.searchParams);
  const teams = sortTeams(await listTeams(), sort.key, sort.dir);
  const arrow = (k: TeamSortKey) => (sort.key === k ? (sort.dir === "asc" ? " ↑" : " ↓") : "");
  const head = (k: TeamSortKey, label: string, right = false) => (
    <Link href={sortHref("/teams", {}, k, sort)} scroll={false} className={`hover:text-fg ${right ? "text-right" : ""} ${sort.key === k ? "text-fg" : ""}`}>
      {label}
      {arrow(k)}
    </Link>
  );

  return (
    <Container className="pt-8 sm:pt-10">
      {isNew ? (
        <PageHead
          title={tx("Команды")}
          map="de_dust2"
          stats={[
            { value: teams.length, label: tx.plural(teams.length, "команда", "команды", "команд") },
            { value: teams.filter((x) => x.member_count >= 5).length, label: tx("полных составов") },
          ]}
        >
          <TeamCta />
        </PageHead>
      ) : (
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <PageTitle>{tx("Команды")}</PageTitle>
            <p className="mt-1 text-meta text-fg-3">{teams.length ? tx("{count} на платформе", { count: `${teams.length} ${tx.plural(teams.length, "команда", "команды", "команд")}` }) : tx("Пока ни одной команды")}</p>
          </div>
          <TeamCta />
        </header>
      )}
      <div className="mt-6">
        <TeamsNav />
      </div>

      <div className="pt-8">
        {teams.length === 0 ? (
          <EmptyState icon={<Users />} title={tx("Команд пока нет")} text={tx("Станьте первой командой на платформе — создание займёт минуту.")} action={<TeamCta />} />
        ) : (
isNew ? (
          <>
            <div className="mb-5 flex flex-wrap items-center gap-3">
              <ClientFilter scope="teams" placeholder={tx("Поиск по названию или тегу")} className="min-w-[260px] flex-1" />
              <nav className="nx-sort" aria-label={tx("Сортировка")}>
                {([["elo", tx("По ELO")], ["players", tx("По составу")], ["name", tx("По названию")]] as const).map(([k, label]) => (
                  <Link key={k} href={sortHref("/teams", {}, k, sort)} scroll={false} aria-current={sort.key === k ? "true" : undefined}>
                    {label}
                    {arrow(k)}
                  </Link>
                ))}
              </nav>
            </div>
            <div className="nx-teams" data-filter-scope="teams">
              <p data-filter-empty hidden className="text-[16px] text-fg-3">
                {tx("Ничего не найдено — попробуйте другое название или тег.")}
              </p>
              {teams.map((t) => (
                <Link key={t.id} href={`/teams/${encodeURIComponent(t.tag)}`} data-filter={`${t.name} ${t.tag}`.toLowerCase()} className="nx-team">
                  <TeamLogo src={t.logo_url} tag={t.tag} size="lg" />
                  <b>{t.name}</b>
                  <span>{[t.tag, t.region].filter(Boolean).join(" · ")}</span>
                  <dl>
                    <div>
                      <dt>{tx.plural(t.member_count, "игрок", "игрока", "игроков")}</dt>
                      <dd>{t.member_count}</dd>
                    </div>
                    <div>
                      <dt>{tx("ELO основы")}</dt>
                      <dd>{t.avg_elo ?? "—"}</dd>
                    </div>
                  </dl>
                </Link>
              ))}
            </div>
          </>
        ) : (
          <>
            <ClientFilter scope="teams" placeholder={tx("Поиск по названию или тегу")} className="mb-5" />
            <div className="overflow-hidden rounded-surface border border-line-subtle bg-surface" data-filter-scope="teams">
              <p data-filter-empty hidden className="px-5 py-8 text-[14px] text-fg-3">
                {tx("Ничего не найдено — попробуйте другое название или тег.")}
              </p>
              <div className="hidden grid-cols-[minmax(0,1fr)_180px_90px_100px_20px] gap-4 border-b border-line-subtle px-5 py-3 text-micro font-semibold uppercase tracking-[0.12em] text-fg-3 sm:grid">
                {head("name", tx("Команда"))}
                {head("region", tx("Регион"))}
                {head("players", tx("Игроки"), true)}
                {head("elo", tx("ELO основы"), true)}
                <span />
              </div>
              <div className="divide-y divide-line-subtle">
                {teams.map((t) => (
                  <Link
                    key={t.id}
                    href={`/teams/${encodeURIComponent(t.tag)}`}
                    data-filter={`${t.name} ${t.tag}`.toLowerCase()}
                    className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 px-5 py-3 transition-colors duration-[var(--dur-hover)] hover:bg-surface-2 sm:grid-cols-[minmax(0,1fr)_180px_90px_100px_20px]"
                  >
                    <span className="flex min-w-0 items-center gap-3">
                      <TeamLogo src={t.logo_url} tag={t.tag} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate text-[14px] font-semibold text-fg group-hover:text-accent">{t.name}</span>
                        <span className="num block text-micro tracking-[0.1em] text-fg-3">{t.tag}</span>
                      </span>
                    </span>
                    <span className="hidden truncate text-[14px] text-fg-2 sm:block">{t.region ?? "—"}</span>
                    <span className="num text-right text-[14px] text-fg-2">
                      {t.member_count}
                      <span className="text-fg-3 sm:hidden"> {tx.plural(t.member_count, "игрок", "игрока", "игроков")}</span>
                    </span>
                    <span className="num hidden text-right text-[14px] text-fg-2 sm:block">{t.avg_elo ?? "—"}</span>
                    <ChevronRight className="hidden size-4 text-fg-4 group-hover:text-fg-2 sm:block" aria-hidden />
                  </Link>
                ))}
              </div>
            </div>
          </>
        ))}
      </div>
    </Container>
  );
}
