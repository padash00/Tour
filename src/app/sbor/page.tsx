import type { Metadata } from "next";
import Link from "next/link";
import { createGather, setOrganizer } from "@/app/actions/gather";
import { isAdmin, requirePlayer } from "@/lib/auth";
import { canCreate, gatherTarget } from "@/lib/gather";
import { formatShortDateTime } from "@/lib/format";
import { db } from "@/lib/supabase";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Callout, Container, Field, Input, PageTitle, Section } from "@/components/ds";

export const metadata: Metadata = { title: "Сборы — запись на игры", robots: { index: false } };
export const dynamic = "force-dynamic";

const STATUS: Record<string, string> = { open: "запись открыта", locked: "запись закрыта", closed: "завершён" };

/** Пульт организатора: создать сбор (бот публикует список в Telegram) и открыть свои сборы */
export default async function GathersPage() {
  const player = await requirePlayer("/sbor");
  const admin = isAdmin(player);
  const allowed = canCreate(player);
  let q = db().from("gathers").select("id, title, starts_text, status, created_at, organizer_id").order("created_at", { ascending: false }).limit(30);
  if (!admin) q = q.eq("organizer_id", player.id);
  const [{ data: gathers }, target, { data: profile }, { data: organizers }] = await Promise.all([
    q,
    gatherTarget(),
    db().from("player_profiles").select("telegram_chat_id").eq("player_id", player.id).maybeSingle(),
    admin ? db().from("players").select("id, nickname").eq("is_organizer", true).order("nickname") : Promise.resolve({ data: [] as { id: string; nickname: string }[] }),
  ]);

  return (
    <Container width="read" className="space-y-6 py-8">
      <PageTitle>Сборы</PageTitle>
      {!allowed && <Callout tone="info">Создавать сборы могут организаторы. Право выдаёт администратор.</Callout>}
      {allowed && !profile?.telegram_chat_id && (
        <Callout tone="warn" title="Ваш Telegram не привязан к профилю">
          Без этого бот не пришлёт вам чеки об оплате и вопросы об уровне новичков. Привяжите в анкете: «Подтвердить Telegram».
        </Callout>
      )}
      {allowed && !target.chat && (
        <Callout tone="warn" title="Не выбран чат для списков">
          Напишите команду /sborhere в нужном чате (или теме чата) — либо добавьте бота администратором в канал. Это делает администратор сайта с привязанным Telegram.
        </Callout>
      )}

      {allowed && (
        <Section title="Новый сбор" description={target.chat ? `Бот опубликует список${target.title ? ` в «${target.title}»` : ""} с кнопкой «Записаться».` : undefined}>
          <ActionForm action={createGather} className="space-y-4">
            <Field label="Название">
              <Input name="title" required maxLength={80} placeholder="Свободная 40-ка, четверг" />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Время">
                <Input name="starts_text" maxLength={60} placeholder="19:00" />
              </Field>
              <Field label="Взнос, тг">
                <Input name="fee" type="number" min={0} defaultValue={0} />
              </Field>
              <Field label="Мест в каждой группе" hint="Групп пять: капитаны, S, A, B, C. По 8 — это 40 игроков">
                <Input name="per_level" type="number" min={1} max={16} defaultValue={8} />
              </Field>
            </div>
            <Field label="Куда платить" hint="Строка попадёт в пост">
              <Input name="pay_note" maxLength={200} placeholder="Каспи 8 7xx xxx xx xx, в комментарии — ник" />
            </Field>
            <SubmitButton pendingText="Публикую…">Создать и опубликовать</SubmitButton>
          </ActionForm>
        </Section>
      )}

      <Section title={admin ? "Все сборы" : "Мои сборы"}>
        {gathers?.length ? (
          <ul className="divide-y divide-line-subtle">
            {gathers.map((g) => (
              <li key={g.id}>
                <Link href={`/sbor/${g.id}`} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3 hover:text-accent">
                  <span className="font-semibold">
                    {g.title}
                    {g.starts_text ? ` · ${g.starts_text}` : ""}
                  </span>
                  <span className="text-[13.5px] text-fg-3">
                    {STATUS[g.status] ?? g.status} · создан {formatShortDateTime(g.created_at)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg-3">Сборов пока нет.</p>
        )}
      </Section>

      {admin && (
        <Section title="Организаторы" description="Кто может создавать сборы. Список сбора правит его организатор и администратор.">
          <p className="mb-4 text-[14.5px]">{organizers?.length ? organizers.map((o) => o.nickname).join(", ") : "Пока никого — сборы создаёт только администратор."}</p>
          <ActionForm action={setOrganizer} className="flex flex-wrap items-end gap-3">
            <Field label="Ник на платформе">
              <Input name="nick" required maxLength={40} />
            </Field>
            <SubmitButton name="on" value="1" size="md">
              Сделать организатором
            </SubmitButton>
            <SubmitButton name="on" value="0" variant="secondary" size="md">
              Снять
            </SubmitButton>
          </ActionForm>
        </Section>
      )}
    </Container>
  );
}
