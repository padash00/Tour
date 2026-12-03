import { redirect } from "next/navigation";
import { requirePlayer } from "@/lib/auth";

/** Отдельной страницы «Моя игра» больше нет: всё это — вкладка в собственном профиле. Старые ссылки ведут туда */
export default async function MyGameRedirect() {
  const player = await requirePlayer("/me");
  redirect(`/players/${player.steam_id}?tab=me`);
}
