import type { Metadata } from "next";
import Link from "next/link";
import { adminSetPremium } from "@/app/actions/profile";
import { AdminHeader, TableBox } from "@/components/admin/control";
import { PremiumForm } from "@/components/admin/premium-form";
import { Avatar, EmptyState } from "@/components/ui";
import { requireAdmin } from "@/lib/auth";
import { formatShortDateTime } from "@/lib/format";
import { isPremium } from "@/lib/premium";
import { db } from "@/lib/supabase";

export const metadata: Metadata = { title: "Подписки — F16 Control" };
export const dynamic = "force-dynamic";

const COLUMNS = "id, steam_id, nickname, avatar_url, premium_until";

/** Подписки: кто сейчас с подпиской и выдача по нику. Оплату принимает клуб, здесь ставится только срок. */
export default async function AdminPremiumPage(props: PageProps<"/admin/premium">) {
  await requireAdmin("/admin/premium"); // права проверяются в каждой странице, не только в layout
  const sp = await props.searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 40) : "";
  const safe = q.replace(/[^0-9A-Za-zА-Яа-яЁё_ .-]/g, "");
  const now = new Date().toISOString();
  const [{ data: active }, { data: found }] = await Promise.all([
    db().from("players").select(COLUMNS).gt("premium_until", now).order("premium_until", { ascending: true }).limit(500),
    safe ? db().from("players").select(COLUMNS).or(`nickname.ilike.%${safe}%,steam_id.eq.${/^[0-9]{17}$/.test(safe) ? safe : "0"}`).order("nickname").limit(30) : Promise.resolve({ data: [] }),
  ]);
  const rows = safe ? (found ?? []) : (active ?? []);

  return (
    <div className="space-y-6">
      <AdminHeader
        title="Подписки"
        description={`Сейчас с подпиской: ${(active ?? []).length}. Найдите игрока по нику и выдайте срок: пробные 3 дня, готовый или свой в днях. Продление прибавляется к действующему сроку. Оплату принимает клуб, сайт её пока не проводит.`}
        actions={
          <form className="w-full sm:w-80" role="search">
            <input name="q" defaultValue={q} placeholder="Ник или SteamID" aria-label="Поиск игрока" className="field !h-11 text-[15px]" />
          </form>
        }
      />
      {safe && (
        <Link href="/admin/premium" className="inline-block text-[14px] font-semibold text-accent hover:underline">
          ← Все подписчики
        </Link>
      )}
      {rows.length === 0 ? (
        <EmptyState compact title={safe ? "Игроков не найдено" : "Подписчиков пока нет"} description={safe ? undefined : "Введите ник в поиске справа сверху и выдайте подписку."} />
      ) : (
        <TableBox minWidth={900} maxHeight={720}>
          <thead>
            <tr>
              <th>Игрок</th>
              <th>Подписка</th>
              <th className="text-right">Что сделать</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const on = isPremium(p.premium_until);
              return (
                <tr key={p.id}>
                  <td>
                    <Link href={`/players/${p.steam_id}`} className="flex items-center gap-2.5 text-fg hover:text-accent">
                      <Avatar src={p.avatar_url} name={p.nickname} size={24} />
                      <span className="font-medium">{p.nickname}</span>
                    </Link>
                  </td>
                  <td className="text-[14px]">
                    {on ? (
                      <span className="font-semibold text-premium">до {formatShortDateTime(p.premium_until!)}</span>
                    ) : p.premium_until ? (
                      <span className="text-fg-3">закончилась {formatShortDateTime(p.premium_until)}</span>
                    ) : (
                      <span className="text-fg-3">нет</span>
                    )}
                  </td>
                  <td>
                    <div className="flex justify-end">
                      <PremiumForm action={adminSetPremium} playerId={p.id} active={on} />
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </TableBox>
      )}
    </div>
  );
}
