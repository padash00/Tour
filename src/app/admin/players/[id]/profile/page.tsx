import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { adminDeleteProfile, adminSaveProfile } from "@/app/actions/player-profile";
import { adminSetNickname, adminSetPremium, removeAvatar } from "@/app/actions/profile";
import { Avatar } from "@/components/ds";
import { ActionForm, SubmitButton } from "@/components/forms";
import { PremiumForm } from "@/components/admin/premium-form";
import { isPremium } from "@/lib/premium";
import { NickForm } from "@/components/profile/nick-form";
import { ADMIN_CARD, AdminHeader } from "@/components/admin/control";
import { DeleteProfileButton, ProfileForm } from "@/components/profile/profile-form";
import { requireAdmin } from "@/lib/auth";
import { formatShortDateTime } from "@/lib/format";
import { isProfileComplete, missingProfileFields } from "@/lib/profile";
import { auditPersonalView, getOrganizationSuggestions, getProfile, profileLock } from "@/lib/profiles";
import { safeNext } from "@/lib/redirect";
import { db } from "@/lib/supabase";

export const metadata: Metadata = { title: "Анкета игрока — F16 Control" };

/** Админ смотрит и правит анкету любого игрока (в том числе зафиксированную официальным турниром) */
export default async function AdminPlayerProfilePage(props: PageProps<"/admin/players/[id]/profile">) {
  const { id } = await props.params;
  const admin = await requireAdmin(`/admin/players/${id}/profile`); // права проверяются в каждой странице, не только в layout
  const sp = await props.searchParams;
  const back = safeNext(typeof sp.back === "string" ? sp.back : null, "/admin/players");
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: player } = await db().from("players").select("id, nickname, steam_id, avatar_url, steam_nickname, faceit_nickname, premium_until").eq("id", id).maybeSingle();
  if (!player) notFound();
  const [profile, suggestions, lock] = await Promise.all([getProfile(id), getOrganizationSuggestions(), profileLock(id)]);
  await auditPersonalView(admin.id, "profile.view", { type: "player", id });
  const missing = missingProfileFields(profile);

  return (
    <div className="space-y-6">
      <AdminHeader
        back={{ href: back.startsWith("/admin") ? back : "/admin/players", label: "Назад" }}
        eyebrow="Анкета игрока"
        title={player.nickname}
        description={
          <span className="num">
            SteamID {player.steam_id}
            {profile?.updated_at ? ` · изменена ${formatShortDateTime(profile.updated_at)}` : ""}
            {profile?.consent_at ? ` · согласие ${formatShortDateTime(profile.consent_at)}${profile.consent_version === "paper" ? " (на бумаге)" : ` (версия ${profile.consent_version})`}` : " · согласия нет"}
          </span>
        }
      />
      <div className={`${ADMIN_CARD} max-w-3xl p-6 sm:p-8`}>
        <div className="text-[17px] font-bold">Аватар</div>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <Avatar src={player.avatar_url} name={player.nickname} size="xl" />
          {player.avatar_url ? (
            <ActionForm action={removeAvatar}>
              <input type="hidden" name="playerId" value={id} />
              <SubmitButton variant="danger" size="sm" confirm="Убрать аватар игрока? Останется заглушка с первой буквой ника." pendingText="Убираем…">
                Сбросить аватар
              </SubmitButton>
            </ActionForm>
          ) : (
            <p className="text-[13px] text-fg-3">Аватар не загружен — показывается первая буква ника.</p>
          )}
        </div>
      </div>
      <div className={`${ADMIN_CARD} max-w-3xl p-6 sm:p-8`}>
        <div className="text-[17px] font-bold">Ник на сайте</div>
        <p className="mb-4 mt-1 text-[13px] text-fg-3">
          Ник игрок придумывает сам, из Steam и FACEIT он не берётся. Steam: {player.steam_nickname ?? "—"} · FACEIT: {player.faceit_nickname ?? "—"}. Вы меняете без ограничения по сроку;
          пустое поле — сбросить: игрок получит временный ник и придумает новый при следующем заходе.
        </p>
        <NickForm action={adminSetNickname} current={player.nickname} playerId={id} labels={{ field: "Ник на сайте", save: "Сохранить ник", saving: "Сохраняем…" }} />
      </div>
      <div className={`${ADMIN_CARD} max-w-3xl p-6 sm:p-8`}>
        <div className="text-[17px] font-bold">Подписка</div>
        <p className="mb-4 mt-1 text-[13px] text-fg-3">
          {isPremium(player.premium_until)
            ? `Действует до ${formatShortDateTime(player.premium_until!)}. Продление прибавляется к этому сроку.`
            : player.premium_until
              ? `Закончилась ${formatShortDateTime(player.premium_until)}.`
              : "Подписки нет."}{" "}
          Оплату принимает клуб, здесь ставится только срок.
        </p>
        <PremiumForm action={adminSetPremium} playerId={id} active={isPremium(player.premium_until)} />
      </div>
      <div className={`${ADMIN_CARD} max-w-3xl p-6 sm:p-8`}>
        {!isProfileComplete(profile) && <p className="mb-5 rounded-control bg-warn-dim px-4 py-3 text-[14.5px] font-medium text-warn">Не заполнено: {missing.join(", ")}.</p>}
        <ProfileForm
          key={profile?.updated_at ?? "new"}
          action={adminSaveProfile}
          profile={profile}
          suggestions={suggestions}
          admin
          playerId={id}
          locked={lock ? `Игрок заявлен на официальный турнир «${lock.name}» — сам он анкету не меняет. Ваши правки сразу попадут в проверки и выгрузки турнира.` : null}
        />
      </div>
      {profile && (profile.last_name || profile.birth_date || profile.phone) && (
        <div className="max-w-3xl rounded-surface border border-danger/30 bg-danger-dim/60 p-6">
          <div className="text-[17px] font-bold text-danger">Удалить персональные данные игрока</div>
          <p className="mt-1.5 mb-4 text-[14.5px] text-fg-2">
            ФИО, дата рождения, телефон, место учёбы или работы и согласие будут удалены. Аккаунт, команда и статистика останутся.
            {lock ? ` Игрок заявлен на «${lock.name}» — без анкеты заявка не пройдёт проверку.` : ""}
          </p>
          <DeleteProfileButton
            action={adminDeleteProfile}
            fields={{ playerId: id }}
            label="Удалить анкету"
            title={`Удалить анкету ${player.nickname}?`}
            description="Персональные данные игрока будут удалены без возможности восстановления. Действие записывается в журнал."
          />
        </div>
      )}
    </div>
  );
}
