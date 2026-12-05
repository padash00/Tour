import "server-only";
import { notify } from "../audit";
import { db } from "../supabase";
import { adminIds } from "./admins";
import { getCs2UpdateCheck } from "./ops";
import { enqueueCommand, getServerState, hostBusy } from "./state";

// ───────────────────────── обслуживание без людей

const AUTO_UPDATE_KEY = "AUTO_CS2_UPDATE";
const NIGHTLY_KEY = "NIGHTLY_RESTART";

/** Серверы свободны: ни одного матча на них и агент ничем не занят */
async function serversIdle() {
  const { online, host, instances } = await getServerState();
  const busy = hostBusy(host);
  if (!online || busy.host || busy.instances.size) return false;
  if (instances.some((i) => i.running && (i.gamestate ?? "none") !== "none")) return false;
  const { count: lobbyGames } = await db()
    .from("lobby_games")
    .select("id", { count: "exact", head: true })
    .not("server_instance", "is", null)
    .in("status", ["waiting", "live"]);
  if ((lobbyGames ?? 0) > 0) return false;
  const { count } = await db()
    .from("matches")
    .select("id", { count: "exact", head: true })
    .not("server_instance", "is", null)
    .in("status", ["ready", "live"]);
  if ((count ?? 0) > 0) return false;
  const { count: pending } = await db()
    .from("agent_commands")
    .select("id", { count: "exact", head: true })
    .is("instance", null)
    .in("status", ["pending", "sent"]);
  return (pending ?? 0) === 0;
}

/** Окна перезапуска, минуты от полуночи по Алматы. Окно широкое: ждём, пока серверы освободятся */
const RESTART_SLOTS = [
  { from: 5 * 60, to: 8 * 60, tag: "" },
  { from: 17 * 60 + 30, to: 19 * 60 + 30, tag: "-pm" },
];

const getKey = async (key: string) => (await db().from("app_settings").select("value").eq("key", key).maybeSingle()).data?.value ?? null;
const setKey = (key: string, value: string) => db().from("app_settings").upsert({ key, value, updated_at: new Date().toISOString() });

/**
 * Раз в минуту (фоновые задачи обслуживания):
 *  - вышло обновление CS2 (Steam требует новую версию) → как только серверы свободны, обновляем сами
 *    (к старым серверам игроки с обновлённым клиентом не подключатся); одна попытка на версию;
 *  - дважды в сутки по Алматы — утром (05:00–08:00) и перед вечером (17:30–19:30) — перезапускаем серверы,
 *    как только они свободны и идёт не турнирный день (нет турниров в check-in или «идёт»).
 *    Второй перезапуск нужен из-за CS2: у сервера, который работает без перезапуска около 18 часов и дольше,
 *    замедляются анимации (оружие достаётся медленно) — время сервера хранится неточным числом. С одним ночным
 *    перезапуском в 05:00 это начиналось как раз к 23 часам, а если ночью шла игра — перезапуска не было вовсе.
 */
export async function autoMaintenanceTick() {
  const check = await getCs2UpdateCheck();
  if (check && check.up_to_date === false && check.required) {
    const done = await getKey(AUTO_UPDATE_KEY);
    if (done !== check.required && (await serversIdle())) {
      await setKey(AUTO_UPDATE_KEY, check.required);
      await enqueueCommand(null, "update_cs2", { auto: true });
      await notify(
        await adminIds(),
        "CS2 обновляется автоматически",
        `Steam требует версию ${check.required}, серверы свободны — агент обновляет CS2 и перезапускает серверы (5–20 минут).`,
        "/admin/servers",
      );
      return;
    }
  }

  const almaty = new Date(Date.now() + 5 * 3600_000);
  const day = almaty.toISOString().slice(0, 10);
  const minutes = almaty.getUTCHours() * 60 + almaty.getUTCMinutes();
  const slot = RESTART_SLOTS.find((s) => minutes >= s.from && minutes <= s.to);
  if (!slot) return;
  const mark = day + slot.tag;
  if ((await getKey(NIGHTLY_KEY)) === mark) return;
  const { count: active } = await db()
    .from("tournaments")
    .select("id", { count: "exact", head: true })
    .in("status", ["checkin", "live"]);
  if ((active ?? 0) > 0 || !(await serversIdle())) return;
  await setKey(NIGHTLY_KEY, mark);
  await enqueueCommand(null, "restart_all", { auto: true });
}
