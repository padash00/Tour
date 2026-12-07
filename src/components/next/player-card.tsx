import Link from "next/link";
import { cn } from "@/components/ds";

export type CardPlayer = { steam_id: string; nickname: string; avatar_url: string | null; rating: number; maps: number; adr: number; role: string | null };

/** Карточка игрока новой версии: лидер оранжевый, дальше белые и чёрные чередуются */
export function PlayerCard({ p, place, labels, still = false }: { p: CardPlayer; place: number; labels: { adr: string; maps: string }; /** без ссылки: карточка в самом профиле */ still?: boolean }) {
  const cls = cn("nx-card", place === 0 ? "nx-card-top" : place % 2 === 0 && "nx-card-dark");
  const body = (
    <>
      <span className="nx-card-rating">{p.rating.toFixed(2)}</span>
      {p.avatar_url ? (
        // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
        <img src={p.avatar_url} alt="" className="nx-card-face" loading={place < 5 ? undefined : "lazy"} />
      ) : (
        <span className="nx-card-face nx-card-letter">{p.nickname.slice(0, 1).toUpperCase()}</span>
      )}
      <b>{p.nickname}</b>
      <em>{p.role}</em>
      <span className="nx-card-stats">
        <span>
          <strong>{Math.round(p.adr)}</strong>
          {` ${labels.adr}`}
        </span>
        <span>
          <strong>{p.maps}</strong>
          {` ${labels.maps}`}
        </span>
      </span>
    </>
  );
  return still ? (
    <div className={cls}>{body}</div>
  ) : (
    <Link href={`/players/${p.steam_id}`} className={cls}>
      {body}
    </Link>
  );
}
