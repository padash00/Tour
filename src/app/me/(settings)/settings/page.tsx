import { AvatarAndNick } from "@/components/next/settings";
import { newUi } from "@/lib/ui-version-server";
import type { Metadata } from "next";
import { Gem } from "lucide-react";
import { removeAvatar, setAvatar, setNickname } from "@/app/actions/profile";
import { Avatar, FaceitLevel, PageTitle, Panel } from "@/components/ds";
import { ActionForm, SubmitButton } from "@/components/forms";
import { ViewerSync } from "@/components/me/viewer-sync";
import { NickForm } from "@/components/profile/nick-form";
import { isAdmin } from "@/lib/admin";
import { requirePlayer } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";
import { NICK_COOLDOWN_DAYS, nickCooldownLeft } from "@/lib/nick";
import { isPremium } from "@/lib/premium";

export const metadata: Metadata = { title: "Настройки профиля", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Настройки → Профиль: ник и аватар с платформы, справа — как карточку игрока видят другие */
export default async function SettingsProfilePage() {
  const t = await getT();
  const player = await requirePlayer("/me/settings");
  const admin = isAdmin(player);
  const nickLeft = admin ? 0 : nickCooldownLeft(player.nickname_changed_at);
  const premium = isPremium(player.premium_until);
  if (await newUi()) {
    return (
      <>
        <ViewerSync stamp={`${player.nickname}|${player.avatar_url ?? ""}`} />
        <PageTitle>{t("Профиль")}</PageTitle>
        <AvatarAndNick
          t={t}
          player={player}
          nickNote={admin ? t("Администратор меняет ник без ограничения по сроку.") : t("Менять можно раз в {n} дней.", { n: NICK_COOLDOWN_DAYS })}
          avatarNote={t("PNG, JPG или WEBP, квадратная картинка, до 1 МБ. Без аватара показывается первая буква ника.")}
          nick={
            <NickForm
              action={setNickname}
              current={player.nickname}
              disabled={nickLeft ? t("Следующая смена ника — через {left} дн.", { left: nickLeft }) : undefined}
              labels={{ field: t("Ник на сайте"), save: t("Сохранить ник"), saving: t("Сохраняем…") }}
            />
          }
          upload={
            <ActionForm action={setAvatar}>
              <div className="flex flex-wrap gap-2">
                <input name="avatar" type="file" accept="image/png,image/jpeg,image/webp" required aria-label={t("Файл картинки")} className="field min-w-[200px] flex-1" />
                <SubmitButton variant="secondary" pendingText={t("Сохраняем…")}>
                  {t("Загрузить аватар")}
                </SubmitButton>
              </div>
            </ActionForm>
          }
          remove={
            player.avatar_url && (
              <ActionForm action={removeAvatar} className="-ml-3 mt-2">
                <SubmitButton variant="ghost" size="sm" className="text-danger/80 hover:text-danger" confirm={t("Убрать аватар?")} pendingText={t("Сохраняем…")}>
                  {t("Убрать аватар")}
                </SubmitButton>
              </ActionForm>
            )
          }
        />
      </>
    );
  }
  return (
    <>
      <ViewerSync stamp={`${player.nickname}|${player.avatar_url ?? ""}`} />
      <PageTitle>{t("Профиль")}</PageTitle>
      <p className="mt-1 text-[15px] text-fg-2">{t("Как вас видят на платформе: в профиле, рейтинге, лобби и матчах. Ник и аватар не зависят от Steam и FACEIT.")}</p>
      <div className="mt-5 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_260px]">
        <div className="space-y-5">
          <Panel className="p-5 sm:p-6">
            <h2 className="text-[17px] font-bold text-fg">{t("Ник на сайте")}</h2>
            <p className="mb-4 mt-1 text-meta text-fg-3">{admin ? t("Администратор меняет ник без ограничения по сроку.") : t("Менять можно раз в {n} дней.", { n: NICK_COOLDOWN_DAYS })}</p>
            <NickForm
              action={setNickname}
              current={player.nickname}
              disabled={nickLeft ? t("Следующая смена ника — через {left} дн.", { left: nickLeft }) : undefined}
              labels={{ field: t("Ник на сайте"), save: t("Сохранить ник"), saving: t("Сохраняем…") }}
            />
          </Panel>
          <Panel className="p-5 sm:p-6">
            <h2 className="text-[17px] font-bold text-fg">{t("Аватар")}</h2>
            <p className="mb-4 mt-1 text-meta text-fg-3">{t("PNG, JPG или WEBP, квадратная картинка, до 1 МБ. Без аватара показывается первая буква ника.")}</p>
            <div className="flex flex-wrap items-center gap-4">
              <Avatar src={player.avatar_url} name={player.nickname} size="xl" />
              <div className="min-w-0 flex-1 basis-64">
                <ActionForm action={setAvatar}>
                  <div className="flex flex-wrap gap-2">
                    <input name="avatar" type="file" accept="image/png,image/jpeg,image/webp" required aria-label={t("Файл картинки")} className="field min-w-[200px] flex-1 py-2 text-[14px]" />
                    <SubmitButton variant="secondary" pendingText={t("Сохраняем…")}>
                      {t("Загрузить аватар")}
                    </SubmitButton>
                  </div>
                </ActionForm>
                {player.avatar_url && (
                  <ActionForm action={removeAvatar} className="mt-2">
                    <SubmitButton variant="ghost" size="sm" className="text-danger/80 hover:text-danger" confirm={t("Убрать аватар?")} pendingText={t("Сохраняем…")}>
                      {t("Убрать аватар")}
                    </SubmitButton>
                  </ActionForm>
                )}
              </div>
            </div>
          </Panel>
        </div>
        {/* предпросмотр карточки игрока */}
        <div>
          <div className={`overflow-hidden rounded-feature border bg-surface ${premium ? "border-premium shadow-[0_0_0_1px_var(--color-premium),0_0_28px_-6px_var(--color-premium)]" : "border-line-subtle"}`}>
            <div className="relative aspect-square bg-surface-3">
              {player.avatar_url ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={player.avatar_url} alt="" className="absolute inset-0 size-full object-cover" />
              ) : (
                <span className="absolute inset-0 grid place-items-center text-[88px] font-bold text-fg-4">{player.nickname.slice(0, 1).toUpperCase()}</span>
              )}
              {player.faceit_level ? (
                <span className="absolute right-3 top-3 rounded-full bg-black/55 p-1 backdrop-blur-sm">
                  <FaceitLevel level={player.faceit_level} />
                </span>
              ) : null}
            </div>
            <div className="px-4 py-3">
              {premium ? (
                <div className="inline-flex items-center gap-1.5 rounded-chip bg-premium px-2 py-0.5 text-micro font-extrabold uppercase tracking-[0.1em] text-premium-ink">
                  <Gem className="size-3.5" aria-hidden />PLUS</div>
              ) : (
                <div className="text-micro font-semibold uppercase tracking-[0.14em] text-accent">{t("Игрок F16 Arena")}</div>
              )}
              <div className="mt-0.5 truncate text-[22px] font-bold text-fg">{player.nickname}</div>
            </div>
          </div>
          <div className="mt-2 text-center text-micro font-semibold uppercase tracking-[0.14em] text-fg-3">{t("Предпросмотр")}</div>
        </div>
      </div>
    </>
  );
}
