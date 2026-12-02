import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { addManual, entryAction, linkEntry, republishGather, setGatherStatus } from "@/app/actions/gather";
import { requirePlayer } from "@/lib/auth";
import { canManage, loadGather } from "@/lib/gather";
import { LEVELS, entryName, type Entry, type Level } from "@/lib/gather-core";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Callout, Container, Field, Input, PageTitle, Section, Select } from "@/components/ds";

export const metadata: Metadata = { title: "Сбор — список", robots: { index: false } };
export const dynamic = "force-dynamic";

const LEVEL_NAME: Record<Level, string> = { C: "C", B: "B", A: "A", S: "S", cap: "Капитаны" };

/** Строка списка: кто, галочки и правка одним выбором */
function Row({ gather, e, n, reserve }: { gather: number; e: Entry; n?: number; reserve?: boolean }) {
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5">
      <span className="w-7 shrink-0 text-right text-[13.5px] text-fg-3">{n ?? "—"}</span>
      <span className="min-w-36 flex-1 font-semibold">
        {entryName(e)}
        {e.paid ? " ✅" : e.confirmed ? " ☑️" : ""}
        {!e.player_id && <span className="ml-2 text-[13px] font-normal text-warn">не привязан{e.tg_user_id ? "" : ", вписан вручную"}</span>}
      </span>
      {!e.player_id && (
        <ActionForm action={linkEntry} className="flex items-center gap-2">
          <input type="hidden" name="gather" value={gather} />
          <input type="hidden" name="entry" value={e.id} />
          <Input name="nick" required maxLength={40} placeholder="Ник на платформе" aria-label="Ник на платформе" className="h-9 w-40" />
          <SubmitButton size="sm" variant="secondary">
            Привязать
          </SubmitButton>
        </ActionForm>
      )}
      <ActionForm action={entryAction} className="flex items-center gap-2">
        <input type="hidden" name="gather" value={gather} />
        <input type="hidden" name="entry" value={e.id} />
        <Select name="op" defaultValue="" aria-label="Действие" className="h-9 w-48">
          <option value="" disabled>
            Действие…
          </option>
          <option value="paid">{e.paid ? "Снять оплату" : "Оплатил ✅"}</option>
          <option value="confirmed">{e.confirmed ? "Снять «точно буду»" : "Точно будет ☑️"}</option>
          {e.level && (reserve ? <option value="main">В основу</option> : <option value="reserve">В резерв</option>)}
          {LEVELS.filter((l) => l !== e.level).map((l) => (
            <option key={l} value={`level:${l}`}>
              Уровень → {LEVEL_NAME[l]}
            </option>
          ))}
          <option value="remove">Убрать из списка</option>
        </Select>
        <SubmitButton size="sm">ОК</SubmitButton>
      </ActionForm>
    </li>
  );
}

/** Список сбора для организатора: тот же порядок, что в посте, и правка каждой строки */
export default async function GatherPage(props: PageProps<"/sbor/[id]">) {
  const { id } = await props.params;
  const player = await requirePlayer(`/sbor/${id}`);
  const g = /^\d{1,12}$/.test(id) ? await loadGather(Number(id)) : null;
  if (!g || !canManage(g.row, player)) notFound();
  const { row, info, layout } = g;
  // сквозные номера, как в посте: C 1–8, B 9–16 …
  const firstNumber = (l: Level) => LEVELS.indexOf(l) * row.per_level + 1;

  return (
    <Container width="read" className="space-y-6 py-8">
      <div>
        <Link href="/sbor" className="text-[14px] text-fg-3 hover:text-accent">
          ← Все сборы
        </Link>
        <PageTitle className="mt-2">
          {info.title}
          {info.starts_text ? ` · ${info.starts_text}` : ""}
        </PageTitle>
        <p className="mt-2 text-fg-2">
          Организатор: {info.organizer} · записано {layout.filled} из {layout.total}
          {info.fee > 0 ? ` · взнос ${info.fee.toLocaleString("ru-RU")} тг` : ""}
        </p>
      </div>

      {!row.message_id && (
        <Callout tone="warn" title="Пост в Telegram не опубликован">
          <ActionForm action={republishGather}>
            <input type="hidden" name="gather" value={row.id} />
            <SubmitButton size="sm">Опубликовать</SubmitButton>
          </ActionForm>
        </Callout>
      )}

      <Section
        title="Запись"
        description={
          row.status === "open"
            ? "Открыта: игроки записываются кнопкой под постом."
            : row.status === "locked"
              ? "Закрыта: новые не записываются, отказаться и подтвердить можно."
              : "Сбор завершён, кнопки под постом убраны."
        }
      >
        <ActionForm action={setGatherStatus} className="flex flex-wrap gap-2">
          <input type="hidden" name="gather" value={row.id} />
          {row.status !== "open" && (
            <SubmitButton name="status" value="open" variant="secondary">
              Открыть запись
            </SubmitButton>
          )}
          {row.status === "open" && (
            <SubmitButton name="status" value="locked">
              Список готов — закрыть запись
            </SubmitButton>
          )}
          {row.status !== "closed" && (
            <SubmitButton name="status" value="closed" variant="danger" confirm="Завершить сбор? Кнопки под постом пропадут.">
              Завершить сбор
            </SubmitButton>
          )}
        </ActionForm>
      </Section>

      {layout.unsorted.length > 0 && (
        <Section title={`Без уровня: ${layout.unsorted.length}`} description="Новые игроки. Выберите уровень — он запомнится в профиле.">
          <ul className="divide-y divide-line-subtle">
            {layout.unsorted.map((e) => (
              <Row key={e.id} gather={row.id} e={e} />
            ))}
          </ul>
        </Section>
      )}

      {LEVELS.map((l) => (
        <Section key={l} title={`${LEVEL_NAME[l]}: ${layout.main[l].filter(Boolean).length} из ${row.per_level}`}>
          <ul className="divide-y divide-line-subtle">
            {layout.main[l].map((e, i) =>
              e ? (
                <Row key={e.id} gather={row.id} e={e} n={firstNumber(l) + i} />
              ) : (
                <li key={`empty-${l}-${i}`} className="flex gap-3 py-2.5 text-fg-3">
                  <span className="w-7 shrink-0 text-right text-[13.5px]">{firstNumber(l) + i}</span>
                  <span>свободно</span>
                </li>
              ),
            )}
          </ul>
          {layout.reserve[l].length > 0 && (
            <>
              <p className="mt-4 text-[13.5px] font-semibold text-fg-3">Резерв</p>
              <ul className="divide-y divide-line-subtle">
                {layout.reserve[l].map((e) => (
                  <Row key={e.id} gather={row.id} e={e} reserve />
                ))}
              </ul>
            </>
          )}
        </Section>
      ))}

      {row.status !== "closed" && (
        <Section title="Вписать вручную" description="Для тех, кто попросил записать. Если ник есть на платформе — строка сразу привяжется к профилю.">
          <ActionForm action={addManual} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="gather" value={row.id} />
            <Field label="Ник">
              <Input name="name" required maxLength={40} />
            </Field>
            <Field label="Уровень">
              <Select name="level" defaultValue="C">
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {LEVEL_NAME[l]}
                  </option>
                ))}
              </Select>
            </Field>
            <SubmitButton>Добавить</SubmitButton>
          </ActionForm>
        </Section>
      )}
    </Container>
  );
}
