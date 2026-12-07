import "server-only";
import { cookies } from "next/headers";
import { UI_COOKIE, isNewUi } from "./ui-version";

/** Смотрит ли человек новую версию сайта */
export async function newUi() {
  return isNewUi((await cookies()).get(UI_COOKIE)?.value);
}
