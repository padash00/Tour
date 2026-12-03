import type { Metadata } from "next";
import { PageTitle } from "@/components/ds";
import { PremiumTab } from "@/components/premium-tab";
import { requirePlayer } from "@/lib/auth";
import { getT } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Подписка", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Настройки → Подписка: действует ли она, что даёт и как оформить */
export default async function SettingsPremiumPage() {
  const t = await getT();
  const player = await requirePlayer("/me/settings/premium");
  return (
    <>
      <PageTitle>{t("Подписка")}</PageTitle>
      <div className="mt-5">
        <PremiumTab until={player.premium_until} days={player.premium_days} />
      </div>
    </>
  );
}
