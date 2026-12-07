import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/components/ds";
import type { T } from "@/lib/i18n/core";
import { getMapImages } from "@/lib/settings";
import type { RankingRow } from "@/lib/team-ranking";

/** Шапка раздела: название, живые цифры вместо пояснений, действия справа; у каждого раздела своя карта на фоне */
export async function PageHead({ title, stats = [], map = "de_mirage", children }: { title: string; stats?: { value: ReactNode; label: string }[]; map?: string; children?: ReactNode }) {
  const images = await getMapImages();
  return (
    <header className="nx-part nx-head">
      {images[map] && (
        // eslint-disable-next-line @next/next/no-img-element -- фото карты из хранилища сайта
        <img src={images[map]} alt="" />
      )}
      <h1>{title}</h1>
      {stats.length > 0 && (
        <dl>
          {stats.map((s) => (
            <div key={s.label}>
              <dd>{s.value}</dd>
              <dt>{s.label}</dt>
            </div>
          ))}
        </dl>
      )}
      {children && <div className="nx-head-act">{children}</div>}
    </header>
  );
}

// ───────────────────────── рейтинг команд

function Logo({ src, tag }: { src: string | null; tag: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- логотип команды
  return src ? <img src={src} alt="" className="nx-tlogo" loading="lazy" /> : <span className="nx-tlogo">{tag.slice(0, 4).toUpperCase()}</span>;
}

function Lineup({ row, t }: { row: RankingRow; t: T }) {
  return (
    <ul className="nx-lineup">
      {row.players
        .filter((p) => p.role !== "substitute")
        .slice(0, 5)
        .map((p) => (
          <li key={p.id}>
            <Link href={`/players/${p.steam_id}`} title={p.role === "captain" ? `${p.nickname} · ${t("Капитан")}` : p.nickname}>
              {p.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                <img src={p.avatar_url} alt="" className="nx-cut" loading="lazy" />
              ) : (
                <span className="nx-cut">{p.nickname.slice(0, 1).toUpperCase()}</span>
              )}
              <strong>{p.nickname}</strong>
              <b>{p.rating?.toFixed(2) ?? "—"}</b>
            </Link>
          </li>
        ))}
    </ul>
  );
}

const moved = (v: number | null, t: T) => (v == null ? t("новая") : v === 0 ? "" : v > 0 ? `▲ ${v}` : `▼ ${-v}`);

/** Рейтинг команд: тройка лидеров афишами, остальные строками; полоса — очки относительно первого места */
export function TeamRanking({ rows, t }: { rows: RankingRow[]; t: T }) {
  const max = Math.max(1, rows[0]?.points ?? 1);
  const href = (r: RankingRow) => `/teams/${encodeURIComponent(r.team.tag)}`;
  return (
    <div className="nx-part nx-trank">
      <ol className="nx-tpodium">
        {rows.slice(0, 3).map((r) => (
          <li key={r.teamId} className={cn(r.rank === 1 && "nx-first")}>
            <Link href={href(r)}>
              <span>{r.rank}</span>
              <Logo src={r.team.logo_url} tag={r.team.tag} />
              <h2>{r.team.name}</h2>
              <p>{[r.team.region, `${r.wins}–${r.losses}`, `ELO ${r.elo}`].filter(Boolean).join(" · ")}</p>
              <b>
                {r.points} <small>{t("очков")}</small>
              </b>
            </Link>
            <Lineup row={r} t={t} />
          </li>
        ))}
      </ol>
      {rows.length > 3 && (
        <ol className="nx-trows" start={4}>
          {rows.slice(3).map((r) => (
            <li key={r.teamId}>
              <Link href={href(r)} className="nx-trow-team">
                <span>
                  {r.rank}
                  <small className={cn(r.change != null && r.change < 0 && "nx-down")}>{moved(r.change, t)}</small>
                </span>
                <Logo src={r.team.logo_url} tag={r.team.tag} />
                <div>
                  <strong>{r.team.name}</strong>
                  <p>{[r.team.region, `${r.wins}–${r.losses}`, `ELO ${r.elo}`].filter(Boolean).join(" · ")}</p>
                </div>
              </Link>
              <Lineup row={r} t={t} />
              <div className="nx-trow-points">
                <b>{r.points}</b>
                <i aria-hidden>
                  <u style={{ width: `${(100 * r.points) / max}%` }} />
                </i>
              </div>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
