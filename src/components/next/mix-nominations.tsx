import Link from "next/link";
import { nominationNote } from "@/components/twenty/panels";
import type { Who } from "@/components/twenty/tabs";
import type { T } from "@/lib/i18n/core";
import type { Nomination } from "@/lib/twenty";
import { NOMINATIONS } from "@/lib/twenty-core";

/** Номинации: кто лучший в своём деле */
export function MixNominations({ items, who, t }: { items: Nomination[]; who: Who; t: T }) {
  if (!items.length) return null;
  return (
    <section className="nx-part">
      <div className="nx-title">
        <h2>{t("Номинации")}</h2>
      </div>
      <div className="nx-noms nx-noms-3">
        {items.map((n) => {
          const p = who(n.steam_id, n.name);
          return (
            <Link key={n.key} href={`/players/${n.steam_id}`} className="nx-panel nx-nom" title={t(NOMINATIONS[n.key].hint)}>
              {p.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element -- аватар Steam
                <img src={p.avatar_url} alt="" className="nx-face" loading="lazy" />
              ) : (
                <span className="nx-face">{p.nickname.slice(0, 1).toUpperCase()}</span>
              )}
              <span>
                <span>{t(NOMINATIONS[n.key].label)}</span>
                <strong>{p.nickname}</strong>
                <small>{nominationNote(n, t)}</small>
              </span>
              <b>{n.value}</b>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
