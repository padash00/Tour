import { removeVoiceLink } from "@/app/actions/voice";
import { LinkCards } from "@/components/next/settings";
import { newUi } from "@/lib/ui-version-server";
import type { Metadata } from "next";
import { refreshProfile } from "@/app/actions/profile";
import { FaceitLevel, PageTitle, Panel } from "@/components/ds";
import { ActionForm, SubmitButton } from "@/components/forms";
import { requirePlayer } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";
import { TelegramVerify } from "@/components/profile/profile-form";
import { getProfile } from "@/lib/profiles";
import { getVoiceLink } from "@/lib/voice";

export const metadata: Metadata = { title: "Привязки", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Настройки → Привязки: Steam нужен для входа, FACEIT и TeamSpeak — дополнительно */
export default async function SettingsLinksPage() {
  const t = await getT();
  const player = await requirePlayer("/me/settings/links");
  const [voice, profile] = await Promise.all([getVoiceLink(player.id).catch(() => null), getProfile(player.id)]);
  if (await newUi()) {
    const tg = !!profile?.telegram_verified_at;
    return (
      <>
        <PageTitle>{t("Привязки")}</PageTitle>
        <LinkCards
          t={t}
          items={[
            {
              name: "Steam",
              on: true,
              value: player.steam_nickname ?? player.steam_id,
              text: t("Через Steam вы входите на сайт."),
              action: player.profile_url && (
                <a href={player.profile_url} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-4">
                  {t("Открыть в Steam")}
                </a>
              ),
            },
            {
              name: "FACEIT",
              on: !!player.faceit_id,
              value: player.faceit_id ? (
                <>
                  <FaceitLevel level={player.faceit_level} /> {player.faceit_nickname} · {player.faceit_elo ?? "—"} ELO
                </>
              ) : null,
              text: player.faceit_id ? t("Уровень и ELO видны в профиле и лобби.") : t("Профиль FACEIT находится сам по вашему Steam. Он не обязателен."),
              action: (
                <ActionForm action={refreshProfile} inline>
                  <SubmitButton variant="secondary" size="sm" pendingText={t("Обновляем…")}>
                    {t("Обновить FACEIT")}
                  </SubmitButton>
                </ActionForm>
              ),
            },
            {
              name: "Telegram",
              on: tg,
              value: tg && profile?.telegram ? `@${profile.telegram}` : null,
              text: t("Бот пишет о матчах, заявках и сборах на игру; запись на сбор — одним нажатием."),
              action: tg ? undefined : <TelegramVerify verifiedAt={null} />,
            },
            {
              name: "TeamSpeak",
              on: !!voice,
              value: voice?.ts_nick ?? null,
              text: voice ? t("Бот сам переводит вас в комнату вашей команды.") : t("Не привязан. Зайдите на сервер TeamSpeak клуба в канал «Привязка» — бот пришлёт ссылку, по ней подтвердите привязку."),
              action: voice && (
                <ActionForm action={removeVoiceLink} inline>
                  <SubmitButton variant="secondary" size="sm" confirm={t("Отвязать TeamSpeak от профиля?")} pendingText={t("Отвязываем…")}>
                    {t("Отвязать")}
                  </SubmitButton>
                </ActionForm>
              ),
            },
          ]}
        />
      </>
    );
  }
  return (
    <>
      <PageTitle>{t("Привязки")}</PageTitle>
      <p className="mt-1 text-[15px] text-fg-2">{t("Через Steam вы входите на платформу. FACEIT, Telegram и TeamSpeak — дополнительно: на ник и аватар они не влияют.")}</p>
      <div className="mt-5 space-y-5">
        <Panel className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[17px] font-bold text-fg">Steam</h2>
              <p className="mt-1 text-meta text-fg-3">
                {t("Вход на платформу.")} {player.steam_nickname ? t("Ник в Steam: {name}.", { name: player.steam_nickname }) : ""} SteamID {player.steam_id}
              </p>
            </div>
            {player.profile_url && (
              <a href={player.profile_url} target="_blank" rel="noreferrer" className="text-[14px] font-semibold text-accent hover:underline">
                {t("Открыть в Steam")}
              </a>
            )}
          </div>
        </Panel>
        <Panel className="p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[17px] font-bold text-fg">FACEIT</h2>
              {player.faceit_id ? (
                <p className="mt-1 flex flex-wrap items-center gap-2 text-meta text-fg-3">
                  <FaceitLevel level={player.faceit_level} />
                  <span>
                    {player.faceit_nickname} · <span className="num">{player.faceit_elo ?? "—"}</span> ELO
                  </span>
                </p>
              ) : (
                <p className="mt-1 text-meta text-fg-3">{t("Профиль FACEIT по вашему Steam не найден. Он не обязателен: уровень и ELO показываются в профиле как справка.")}</p>
              )}
            </div>
            <ActionForm action={refreshProfile} inline>
              <SubmitButton variant="secondary" size="sm" pendingText={t("Обновляем…")}>
                {t("Обновить FACEIT")}
              </SubmitButton>
            </ActionForm>
          </div>
        </Panel>
        <Panel className="p-5 sm:p-6">
          <h2 className="text-[17px] font-bold text-fg">Telegram</h2>
          <p className="mt-1 text-meta text-fg-3">
            {profile?.telegram_verified_at && profile.telegram ? `@${profile.telegram} · ` : ""}
            {t("Бот пишет о матчах, заявках и сборах на игру; запись на сбор — одним нажатием.")}
          </p>
          <TelegramVerify verifiedAt={profile?.telegram_verified_at ?? null} />
        </Panel>
        <Panel className="p-5 sm:p-6">
          <h2 className="text-[17px] font-bold text-fg">TeamSpeak</h2>
          <p className="mt-1 text-meta text-fg-3">
            {voice
              ? voice.ts_nick
                ? t("Привязан: {name}. Бот сам переводит вас в комнату вашей команды.", { name: voice.ts_nick })
                : t("Привязан. Бот сам переводит вас в комнату вашей команды.")
              : t("Не привязан. Зайдите на сервер TeamSpeak клуба в канал «Привязка» — бот пришлёт ссылку, по ней подтвердите привязку.")}
          </p>
          {voice && (
            <div className="mt-3">
                <ActionForm action={removeVoiceLink} inline>
                  <SubmitButton variant="secondary" size="sm" confirm={t("Отвязать TeamSpeak от профиля?")} pendingText={t("Отвязываем…")}>
                    {t("Отвязать")}
                  </SubmitButton>
                </ActionForm>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
