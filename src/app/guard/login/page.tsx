import type { Metadata } from "next";
import { Container } from "@/components/ds";
import { GuardLogin } from "@/components/guard-login";
import { requirePlayer } from "@/lib/auth";
import { loginRequest } from "@/lib/guard";
import { getT } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Вход в F16 Guard", robots: { index: false } };
export const dynamic = "force-dynamic";

/** Вход в F16 Guard: Guard открыл эту страницу с кодом, игрок подтверждает «Продолжить как …» */
export default async function GuardLoginPage({ searchParams }: { searchParams: Promise<{ code?: string }> }) {
  const t = await getT();
  const code = String((await searchParams).code ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8);
  const player = await requirePlayer(`/guard/login?code=${code}`);
  const req = code ? await loginRequest(code) : null;
  return (
    <Container className="flex justify-center pb-20 pt-12">
      <GuardLogin
        code={code}
        valid={!!req}
        player={{ nickname: player.nickname, avatar: player.avatar_url }}
        texts={{
          title: t("Вход в F16 Guard"),
          expired: t("Ссылка устарела — нажмите «Войти» в F16 Guard ещё раз"),
        }}
      />
    </Container>
  );
}
