import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { deleteOwnProfile, saveProfile } from "@/app/actions/player-profile";
import { setNickname } from "@/app/actions/profile";
import { NickForm } from "@/components/profile/nick-form";
import { NICK_COOLDOWN_DAYS, nickCooldownLeft } from "@/lib/nick";
import { requirePlayer } from "@/lib/auth";
import { PRIVACY_VERSION, isProfileComplete, missingProfileFields } from "@/lib/profile";
import { getOrganizationSuggestions, getProfile, isProfileRequired, profileLock } from "@/lib/profiles";
import { safeNext } from "@/lib/redirect";
import { Callout, Container, Eyebrow, PageTitle, Panel } from "@/components/ds";
import { DeleteProfileButton, ProfileForm } from "@/components/profile/profile-form";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return { title: t("Анкета игрока"), robots: { index: false } };
}

/** Анкета игрока: видит и меняет только сам игрок (и администраторы в F16 Control) */
export default async function ProfilePage(props: PageProps<"/me/profile">) {
  const t = await getT();
  const player = await requirePlayer("/me/profile");
  const sp = await props.searchParams;
  const next = typeof sp.next === "string" ? safeNext(sp.next, "") : "";
  const welcome = sp.welcome === "1";
  const [profile, suggestions, lock, required] = await Promise.all([getProfile(player.id), getOrganizationSuggestions(), profileLock(player.id), isProfileRequired()]);
  const complete = isProfileComplete(profile);
  const missing = profile ? missingProfileFields(profile) : [];
  const nickLeft = nickCooldownLeft(player.nickname_changed_at);
  const hasData = !!profile && !!(profile.last_name || profile.birth_date || profile.phone);

  return (
    <Container width="read" className="pb-16 pt-6 sm:pt-8">
      <Link href="/me" className="-ml-1 inline-flex min-h-11 items-center gap-1 text-meta text-fg-3 hover:text-fg sm:min-h-0">
        <ArrowLeft className="size-4" aria-hidden />
        {t("Моя игра")}
      </Link>
      <header className="mt-3">
        <Eyebrow tone={complete ? "ok" : "accent"}>{complete ? t("Анкета заполнена") : t("Анкета игрока")}</Eyebrow>
        <PageTitle className="mt-1">{welcome ? t("{name}, добро пожаловать!", { name: player.nickname }) : t("Анкета игрока")}</PageTitle>
        <p className="mt-2 text-[15px] leading-relaxed text-fg-2">
          {welcome
            ? t("Заполните анкету — она нужна для участия в турнирах: организаторы проверяют возраст, место учёбы или работы участников.")
            : t("Данные для заявок на турниры. Их видите только вы и администраторы F16 — в публичном профиле их нет.")}
          {required ? ` ${t("Без анкеты нельзя создать команду, вступить в неё и подать заявку на турнир.")}` : ""}
        </p>
      </header>

      <div className="mt-6 space-y-5">
        {!complete && hasData && missing.length > 0 && !lock && (
          <Callout tone="warn" title={t("Анкета заполнена не полностью")}>
            {t("Не хватает: {list}.", { list: missing.map((m) => t(m)).join(", ") })}
          </Callout>
        )}
        {welcome && (
          <Callout title={t("Можно заполнить позже")}>
            {t("Смотреть турниры, матчи и играть в лобби можно и без анкеты.")}{" "}
            <Link href={next || "/me"} className="text-accent hover:underline">
              {t("Пропустить")}
            </Link>
          </Callout>
        )}
        {!welcome && (
          <div id="nick" className="scroll-mt-24 rounded-surface border border-line-subtle bg-surface p-5 sm:p-7">
            <div className="text-[17px] font-bold text-fg">{t("Ник на сайте")}</div>
            <p className="mb-4 mt-1 text-meta leading-relaxed text-fg-3">
              {t("Под этим ником вас видят в профиле, рейтинге, лобби и матчах. Он не зависит от Steam и FACEIT. Менять можно раз в {n} дней.", { n: NICK_COOLDOWN_DAYS })}
            </p>
            <NickForm
              action={setNickname}
              current={player.nickname}
              disabled={nickLeft ? t("Следующая смена ника — через {left} дн.", { left: nickLeft }) : undefined}
              labels={{ field: t("Ник на сайте"), save: t("Сохранить ник"), saving: t("Сохраняем…") }}
            />
          </div>
        )}
        <Panel className="p-5 sm:p-7">
          <ProfileForm
            key={profile?.updated_at ?? "new"}
            action={saveProfile}
            profile={profile}
            suggestions={suggestions}
            next={next || undefined}
            locked={lock ? t("Вы заявлены на официальный турнир «{name}» — анкета зафиксирована до его окончания. Если в данных ошибка, напишите администратору: исправить может только он.", { name: lock.name }) : null}
            consentCurrent={!!profile?.consent_at && profile.consent_version === PRIVACY_VERSION}
          />
        </Panel>
        {hasData && !lock && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-surface border border-line-subtle px-4 py-3 sm:px-5">
            <span className="text-meta text-fg-3">
              {t("Хотите, чтобы мы удалили ваши данные?")} <Link href="/privacy" className="text-accent hover:underline">{t("Политика обработки данных")}</Link>
            </span>
            <DeleteProfileButton action={deleteOwnProfile} />
          </div>
        )}
      </div>
    </Container>
  );
}
