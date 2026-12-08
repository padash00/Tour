import type { ReactNode } from "react";
import type { T } from "@/lib/i18n/core";

/* «Как это работает» и общие правила: оглавление слева, главы справа */

export type Chapter = { id: string; title: string; /** шаги по порядку — плитками */ steps?: string[]; /** правила — строками с номером */ rules?: string[]; notes?: string[] };

export function Guide({ groups, label, children, t }: { groups: { title?: string; chapters: Chapter[] }[]; label: string; /** вопросы и ответы после глав */ children?: ReactNode; t: T }) {
  const all = groups.flatMap((g) => g.chapters);
  const num = (c: Chapter) => all.indexOf(c) + 1;
  return (
    <div className="nx-part nx-rules nx-guide">
      <nav aria-label={label}>
        {groups.map((g, i) => (
          <div key={g.title ?? i}>
            {g.title && <strong>{g.title}</strong>}
            {g.chapters.map((c) => (
              <a key={c.id} href={`#${c.id}`}>
                <b>{num(c)}</b>
                {c.title}
              </a>
            ))}
          </div>
        ))}
        {children && (
          <a href="#faq">
            <b>?</b>
            {t("Частые вопросы")}
          </a>
        )}
      </nav>
      <div>
        {all.map((c) => (
          <section key={c.id} id={c.id}>
            <h2>
              <b>{num(c)}</b>
              {c.title}
            </h2>
            {c.steps && (
              <ol className="nx-howto">
                {c.steps.map((s, i) => (
                  <li key={i}>
                    <b>{i + 1}</b>
                    <p>{s}</p>
                  </li>
                ))}
              </ol>
            )}
            {c.rules?.map((r, i) => (
              <p key={i} className="nx-rule">
                <b>
                  {num(c)}.{i + 1}
                </b>
                <span>{r}</span>
              </p>
            ))}
            {!!c.notes?.length && (
              <ul className="nx-howto-notes">
                {c.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
          </section>
        ))}
        {children}
      </div>
    </div>
  );
}

/** Вопросы двумя колонками, ответ раскрывается на месте */
export function Faq({ items, foot, t }: { items: { q: string; a: string }[]; foot: string; t: T }) {
  return (
    <section id="faq" className="nx-faq">
      <h2>
        <b>?</b>
        {t("Частые вопросы")}
      </h2>
      <div>
        {items.map((x) => (
          <details key={x.q}>
            <summary>{x.q}</summary>
            <p>{x.a}</p>
          </details>
        ))}
      </div>
      <p className="nx-note">{foot}</p>
    </section>
  );
}
