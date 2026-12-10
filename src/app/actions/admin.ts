"use server";

import { acceptedPlayerIds } from "@/lib/private-tournament";
import { revalidatePath, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { audit, notify } from "@/lib/audit";
import { AWARDS_TAG } from "@/lib/awards";
import { getPlayerBySteamId, getTournamentById } from "@/lib/data";
import { registrationError } from "@/lib/registration-errors";
import { isSponsorRole } from "@/lib/sponsors";
import { fromLocalInput } from "@/lib/format";
import { closeMatchesOfEndedTournaments, enqueueCommand, enqueuePrefetch } from "@/lib/server-control";
import { slugify } from "@/lib/maps";
import { db } from "@/lib/supabase";
import type { TournamentKk } from "@/lib/tournament-kk";
import type { PrizeRow, RegistrationStatus, TournamentStatus } from "@/lib/types";
import type { ActionResult } from "@/components/forms";

const STATUSES: TournamentStatus[] = [
  "draft",
  "registration",
  "registration_closed",
  "checkin",
  "live",
  "finished",
  "cancelled",
];

const tournamentSchema = z.object({
  name: z.string().trim().min(3, "Название — минимум 3 символа").max(80),
  slug: z
    .string()
    .trim()
    .regex(/^[a-z0-9-]{3,48}$/, "Адрес — 3–48 символов: латиница в нижнем регистре, цифры и дефис"),
  format: z.string().trim().min(1).max(20),
  bracket_type: z.enum(["double_elimination", "single_elimination", "round_robin", "groups_playoff", "swiss", "swiss_playoff"]),
  groups_count: z.coerce.number().int().min(1).max(8).default(2),
  advance_per_group: z.coerce.number().int().min(1).max(8).default(2),
  swiss_wins: z.coerce.number().int().min(1).max(5).default(3),
  playoff_type: z.enum(["single_elimination", "double_elimination"]).default("single_elimination"),
  max_teams: z.coerce.number().int().min(2).max(64),
  default_best_of: z.coerce.number().refine((n) => [1, 3, 5].includes(n)).default(1),
  final_best_of: z.coerce.number().refine((n) => [1, 3, 5].includes(n)).default(3),
  final_bo_scope: z.enum(["semis", "final"]).default("semis"),
  overtime: z.string().optional(),
  knife_round: z.string().optional(),
  guard: z.string().optional(),
  guard_strict: z.string().optional(),
  side_choice: z.string().optional(),
  timeouts_per_team: z.coerce.number().int().min(0).max(10).default(4),
  timeout_seconds: z.coerce.number().int().min(15).max(120).default(30),
  tech_pauses: z.coerce.number().int().min(0).max(10).default(2),
  tech_pause_seconds: z.coerce.number().int().min(60).max(900).default(300),
  // только http(s): ссылка попадает в href, javascript:/data: недопустимы
  stream_url: z
    .union([z.literal(""), z.string().trim().regex(/^https?:\/\/[^\s]+$/i, "Трансляция — полная ссылка https://…").max(300)])
    .optional()
    .default(""),
  discord_url: z
    .union([z.literal(""), z.string().trim().regex(/^https?:\/\/[^\s]+$/i, "Discord — полная ссылка https://…").max(300)])
    .optional()
    .default(""),
  contact: z.string().trim().max(120).optional().default(""),
  entry_fee: z.string().trim().max(80).optional().default(""),
  sponsors: z.string().optional().default("[]"),
  location: z.string().trim().max(120).optional().default(""),
  is_lan: z.string().optional(),
  prize_pool: z.string().trim().max(60).optional().default(""),
  prizes: z.string().optional().default(""),
  match_format: z.string().trim().max(200).optional().default(""),
  map_pool: z.string().trim().min(1, "Выберите хотя бы одну карту"),
  description: z.string().trim().max(4000).optional().default(""),
  requirements: z.string().trim().max(4000).optional().default(""),
  rules: z.string().trim().max(20000).optional().default(""),
  // казахская версия текстов для страниц на казахском (блок «Қазақша»)
  kk_description: z.string().trim().max(4000).optional().default(""),
  kk_requirements: z.string().trim().max(4000).optional().default(""),
  kk_rules: z.string().trim().max(20000).optional().default(""),
  kk_prize_pool: z.string().trim().max(60).optional().default(""),
  kk_prizes: z.string().max(2000).optional().default(""),
  third_place_match: z.string().optional(),
  // официальный турнир: возраст, город, тренер, запасные
  is_official: z.string().optional(),
  is_private: z.string().optional(),
  min_age: z.coerce.number().int().min(0, "Минимальный возраст — от 0").max(120).default(16),
  max_age: z.coerce.number().int().min(0).max(120, "Максимальный возраст — до 120").default(35),
  city: z.string().trim().max(60).optional().default(""),
  require_coach: z.string().optional(),
  allow_substitutes: z.string().optional(),
  starts_at: z.string().optional(),
  registration_opens_at: z.string().optional(),
  registration_closes_at: z.string().optional(),
  checkin_opens_at: z.string().optional(),
  checkin_closes_at: z.string().optional(),
});

/**
 * Турнир изменился — обновляем только страницы, где он виден (а не весь сайт через revalidatePath("/", "layout")):
 * главная, списки, страницы турнира (старый и новый адрес), статистика, матчи, ТВ и админка.
 * awards — турнир завершён/переоткрыт: пересчитать награды (профили игроков и команд).
 */
function revalidateTournament(slugs: (string | null | undefined)[], opts: { awards?: boolean } = {}) {
  for (const path of ["/", "/tournaments", "/matches", "/stats", "/tv"]) revalidatePath(path);
  revalidatePath("/stats/[slug]", "page");
  revalidatePath("/matches/[id]", "page");
  for (const slug of new Set(slugs.filter((s): s is string => !!s))) {
    for (const sub of ["", "/recap", "/tv", "/checkin", "/register", "/preview"]) revalidatePath(`/tournaments/${slug}${sub}`);
  }
  revalidatePath("/admin/tournaments", "layout");
  if (opts.awards) {
    updateTag(AWARDS_TAG);
    revalidatePath("/players/[steamId]", "page");
    revalidatePath("/teams/[tag]", "page");
  }
}

function parsePrizes(text: string): PrizeRow[] {
  // строки вида "1 место — 300 000 ₸"
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [place, ...rest] = line.split(/\s+[—–-]\s+|:\s*/);
      return { place: place.trim(), prize: rest.join(" — ").trim() };
    });
}

/** «одна карта (BO1)», «до двух побед (BO3)», «до трёх побед (BO5)» */
const boText = (n: number) => (n === 1 ? "одна карта (BO1)" : n === 3 ? "до двух побед (BO3)" : `до трёх побед (BO${n})`);
type BoSettings = { default_best_of: number; final_best_of: number; final_bo_scope: "semis" | "final"; third_place_match?: string; bracket_type: string; playoff_type: string };

/**
 * Регламент следует за настройками формата: строки после «Формат:» (начинаются с «—») перестраиваются
 * из BO обычных/финальных матчей и того, к каким матчам относится финальный формат. Нет такого блока — текст не трогаем.
 */
function syncFormatInRules(rules: string, s: BoSettings) {
  if (!rules) return rules;
  const se = s.bracket_type === "single_elimination" || (s.bracket_type !== "double_elimination" && s.playoff_type === "single_elimination");
  if (!se) return rules;
  const third = s.third_place_match === "on";
  const nl = rules.includes("\r\n") ? "\r\n" : "\n";
  const lines =
    s.final_bo_scope === "final" || s.final_best_of === s.default_best_of
      ? [
          `— все матчи до финала${third ? ", включая полуфиналы и матч за III место," : ", включая полуфиналы,"} — ${boText(s.default_best_of)};`,
          `— финал — ${boText(s.final_best_of)}.`,
        ]
      : [
          `— матчи до полуфиналов — ${boText(s.default_best_of)};`,
          `— полуфиналы${third ? ", матч за III место" : ""} и финал — ${boText(s.final_best_of)}.`,
        ];
  return rules.replace(/(Формат:\r?\n)((?:—[^\r\n]*(?:\r?\n|$))+)/, (_m, head: string, block: string) => head + lines.join(nl) + (/\r?\n$/.test(block) ? nl : ""));
}

/** Короткая строка формата на странице турнира: «BO1, финал — BO3» / «BO1, финальная стадия — BO3» */
function syncMatchFormat(current: string, s: BoSettings) {
  if (s.default_best_of === s.final_best_of) return `BO${s.default_best_of}`;
  if (current && !/^BO\d/.test(current)) return current;
  return `BO${s.default_best_of}, ${s.final_bo_scope === "final" ? "финал" : "финальная стадия"} — BO${s.final_best_of}`;
}

function parseSponsors(raw: string) {
  try {
    const list = JSON.parse(raw) as { name?: string; url?: string; role?: string }[];
    return list
      .filter((x) => x?.name?.trim())
      .slice(0, 12)
      .map((x) => {
        const url = x.url?.trim();
        return {
          name: x.name!.trim().slice(0, 80),
          ...(url && /^https?:\/\//.test(url) ? { url } : {}),
          ...(isSponsorRole(x.role) ? { role: x.role } : {}),
        };
      });
  } catch {
    return [];
  }
}

/** Блок «Қазақша» → tournaments.kk: только заполненное; призы — по строке на место, в порядке мест */
function kkTexts(data: z.infer<typeof tournamentSchema>): TournamentKk {
  const prizes = data.kk_prizes.split("\n").map((line) => line.trim().slice(0, 200));
  while (prizes.length && !prizes[prizes.length - 1]) prizes.pop();
  return {
    ...(data.kk_description && { description: data.kk_description }),
    ...(data.kk_requirements && { requirements: data.kk_requirements }),
    ...(data.kk_rules && { rules: data.kk_rules }),
    ...(data.kk_prize_pool && { prize_pool: data.kk_prize_pool }),
    ...(prizes.length && { prizes: prizes.slice(0, 20) }),
  };
}

function tournamentRow(data: z.infer<typeof tournamentSchema>) {
  return {
    name: data.name,
    slug: data.slug,
    format: data.format,
    bracket_type: data.bracket_type,
    groups_count: data.groups_count,
    advance_per_group: data.advance_per_group,
    swiss_wins: data.swiss_wins,
    playoff_type: data.playoff_type,
    max_teams: data.max_teams,
    default_best_of: data.default_best_of,
    final_best_of: data.final_best_of,
    final_bo_scope: data.final_bo_scope,
    overtime: data.overtime === "on",
    knife_round: data.knife_round === "on",
    guard: data.guard === "on" || data.guard === "strict",
    guard_strict: data.guard === "strict",
    side_choice: data.side_choice === "on" && data.knife_round === "on",
    timeouts_per_team: data.timeouts_per_team,
    timeout_seconds: data.timeout_seconds,
    tech_pauses: data.tech_pauses,
    tech_pause_seconds: data.tech_pause_seconds,
    stream_url: data.stream_url || null,
    discord_url: data.discord_url || null,
    contact: data.contact || null,
    entry_fee: data.entry_fee || null,
    sponsors: parseSponsors(data.sponsors),
    location: data.location || null,
    is_lan: data.is_lan === "on",
    prize_pool: data.prize_pool || null,
    prize_distribution: parsePrizes(data.prizes),
    match_format: syncMatchFormat(data.match_format, data) || null,
    map_pool: data.map_pool
      .split(/[\s,]+/)
      .map((m) => (m.includes("@") ? m.trim() : m.trim().toLowerCase()))
      .filter(Boolean)
      .map((m) => (m.includes("@") || /^(de|aim|cs|ar|fy|awp)_/.test(m) ? m : `de_${m}`))
      // имя карты уходит в конфиг MatchZy и в host_workshop_map — только безопасные символы
      .filter((m) => /^[a-z0-9_]{1,64}$/.test(m) || /^[\w.-]{1,40}@\d{1,20}$/.test(m)),
    description: data.description || null,
    requirements: data.requirements || null,
    rules: syncFormatInRules(data.rules, data) || null,
    kk: kkTexts(data),
    starts_at: fromLocalInput(data.starts_at),
    registration_opens_at: fromLocalInput(data.registration_opens_at),
    registration_closes_at: fromLocalInput(data.registration_closes_at),
    checkin_opens_at: fromLocalInput(data.checkin_opens_at),
    checkin_closes_at: fromLocalInput(data.checkin_closes_at),
    third_place_match: data.third_place_match === "on",
    is_official: data.is_official === "on",
    is_private: data.is_private === "on",
    min_age: data.min_age,
    max_age: data.max_age,
    city: data.city || "Усть-Каменогорск",
    require_coach: data.require_coach === "on",
    allow_substitutes: data.allow_substitutes === "on",
    updated_at: new Date().toISOString(),
  };
}

/** Официальный турнир — только командный режим, возрастной диапазон по порядку */
function checkOfficial(row: { is_official: boolean; is_private: boolean; format: string; min_age: number; max_age: number }) {
  if (row.max_age < row.min_age) return "Максимальный возраст должен быть не меньше минимального";
  if (row.is_official && row.format === "1v1") return "Официальный турнир — только командный режим (5×5 или 2×2)";
  // пары составляет кнопка «Составить пары» из приглашённых — поэтому только 2×2
  if (row.is_private && row.format !== "2v2") return "Закрытый турнир — только режим 2×2: пары составляются из приглашённых";
  if (row.is_private && row.is_official) return "Закрытый турнир не может быть официальным";
  return null;
}

async function uploadCover(tournamentId: string, formData: FormData): Promise<string | null | { error: string }> {
  const file = formData.get("cover") as File | null;
  if (!file || file.size === 0) return null;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return { error: "Обложка — PNG, JPG или WEBP" };
  if (file.size > 3 * 1024 * 1024) return { error: "Обложка — не больше 3 МБ" };
  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const path = `${tournamentId}/${Date.now()}.${ext}`;
  const { error } = await db()
    .storage.from("tournament-covers")
    .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, upsert: true });
  if (error) return { error: "Не удалось загрузить обложку" };
  const url = db().storage.from("tournament-covers").getPublicUrl(path).data.publicUrl;
  await db().from("tournaments").update({ cover_url: url }).eq("id", tournamentId);
  return url;
}

function withSlug(formData: FormData) {
  const raw = Object.fromEntries(formData) as Record<string, unknown>;
  if (!String(raw.slug ?? "").trim()) raw.slug = slugify(String(raw.name ?? ""));
  return raw;
}

/** Даты турнира идут по порядку: регистрация → check-in → старт */
function checkDates(row: {
  starts_at: string | null;
  registration_opens_at: string | null;
  registration_closes_at: string | null;
  checkin_opens_at: string | null;
  checkin_closes_at: string | null;
}) {
  const t = (s: string | null) => (s ? new Date(s).getTime() : null);
  const start = t(row.starts_at);
  const regOpen = t(row.registration_opens_at);
  const regClose = t(row.registration_closes_at);
  const ciOpen = t(row.checkin_opens_at);
  const ciClose = t(row.checkin_closes_at);
  if (regOpen && regClose && regClose <= regOpen) return "Закрытие регистрации должно быть позже её открытия";
  if (regClose && start && regClose > start) return "Регистрация должна закрыться до старта турнира";
  if (ciOpen && ciClose && ciClose <= ciOpen) return "Конец check-in должен быть позже его начала";
  if (ciClose && start && ciClose > start) return "Check-in должен закончиться до старта турнира";
  return null;
}

export async function createTournament(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const parsed = tournamentSchema.safeParse(withSlug(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const row = tournamentRow(parsed.data);
  if (row.map_pool.length === 0) return { error: "Выберите хотя бы одну карту" };
  const datesError = checkDates(row) ?? checkOfficial(row);
  if (datesError) return { error: datesError };
  const { data, error } = await db().from("tournaments").insert(row).select("id").single();
  if (error || !data) {
    return { error: error?.code === "23505" ? "Турнир с таким адресом уже есть" : "Не удалось создать турнир" };
  }
  await uploadCover(data.id, formData);
  await audit(admin.id, "tournament.create", { type: "tournament", id: data.id }, { name: parsed.data.name });
  redirect(`/admin/tournaments/${data.id}`);
}

export async function updateTournament(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const id = String(formData.get("id"));
  const parsed = tournamentSchema.safeParse(withSlug(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const row = tournamentRow(parsed.data);
  if (row.map_pool.length === 0) return { error: "Выберите хотя бы одну карту" };
  const datesError = checkDates(row) ?? checkOfficial(row);
  if (datesError) return { error: datesError };
  const before = await getTournamentById(id);
  // форма открыта давно, а турнир за это время меняли (другое окно, правка базы) — не затираем чужие изменения
  const loaded = String(formData.get("loadedUpdatedAt") ?? "");
  if (before && loaded && new Date(loaded).getTime() !== new Date(before.updated_at).getTime()) {
    return { error: "Турнир уже изменили в другом окне. Обновите страницу (F5) и внесите правку ещё раз — иначе чужие изменения затрутся." };
  }
  const { error } = await db().from("tournaments").update({ ...row, updated_at: new Date().toISOString() }).eq("id", id);
  if (error) return { error: error.code === "23505" ? "Турнир с таким адресом уже есть" : "Не удалось сохранить" };
  if (formData.get("removeCover") === "on") await db().from("tournaments").update({ cover_url: null }).eq("id", id);
  const cover = await uploadCover(id, formData);
  if (cover && typeof cover === "object") return cover;
  await audit(admin.id, "tournament.update", { type: "tournament", id });
  // название/даты завершённого турнира видны в наградах
  revalidateTournament([before?.slug, row.slug], { awards: before?.status === "finished" });
  return { success: "Сохранено" };
}

export async function setTournamentStatus(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const id = String(formData.get("id"));
  const status = String(formData.get("status")) as TournamentStatus;
  if (!STATUSES.includes(status)) return { error: "Неизвестный статус" };

  const before = await getTournamentById(id);
  if (!before) return { error: "Турнир не найден" };
  await db().from("tournaments").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
  await audit(admin.id, "tournament.status", { type: "tournament", id }, { from: before.status, to: status });

  if (status === "finished" || status === "cancelled") {
    const closed = await closeMatchesOfEndedTournaments(id, admin.id);
    if (closed) {
      revalidateTournament([before.slug], { awards: true });
      return { success: `Статус обновлён. Несыгранные матчи отменены: ${closed}, серверы освобождены.` };
    }
  }

  if (status === "checkin" && before.is_private) {
    // закрытый турнир: check-in проходит каждый приглашённый сам, на странице турнира
    await enqueuePrefetch(id, admin.id);
    const players = await acceptedPlayerIds(id);
    await notify(players, `Check-in на «${before.name}» открыт`, "Подтвердите, что вы на месте: кнопка «Я на месте» на странице турнира.", `/tournaments/${before.slug}`);
  } else if (status === "checkin") {
    await enqueuePrefetch(id, admin.id);
    const { data } = await db()
      .from("tournament_registrations")
      .select("team:teams(captain_id)")
      .eq("tournament_id", id)
      .eq("status", "approved");
    const captains = (data ?? []).map((r) => r.team.captain_id);
    await notify(captains, `Check-in на «${before.name}» открыт`, "Подтвердите участие команды.", `/tournaments/${before.slug}/checkin`);
  }

  revalidateTournament([before.slug], { awards: status === "finished" || before.status === "finished" });
  return { success: "Статус обновлён" };
}

export async function deleteTournament(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const id = String(formData.get("id"));
  const t = await getTournamentById(id);
  if (!t) return { error: "Турнир не найден" };
  if (t.status !== "draft" && String(formData.get("confirm") ?? "").trim() !== t.name.trim()) {
    return { error: "Введите точное название турнира, чтобы подтвердить удаление" };
  }

  // матчи турнира, которые сейчас на серверах, — снимаем с серверов, чтобы освободить инстансы
  const { data: onServers } = await db()
    .from("matches")
    .select("id, server_instance")
    .eq("tournament_id", id)
    .not("server_instance", "is", null)
    .in("status", ["ready", "live", "veto", "upcoming"]);
  for (const m of onServers ?? []) {
    await enqueueCommand(m.server_instance, "end_match", {}, admin.id);
  }

  // матчи, сетка, заявки, вето, статистика и споры удаляются каскадом
  const { error } = await db().from("tournaments").delete().eq("id", id);
  if (error) return { error: `Не удалось удалить: ${error.message}` };
  await audit(admin.id, "tournament.delete", { type: "tournament", id }, { name: t.name, status: t.status });
  revalidateTournament([t.slug], { awards: t.status === "finished" });
  redirect("/admin/tournaments");
}

export async function decideRegistration(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const id = String(formData.get("registrationId"));
  const decision = String(formData.get("decision"));
  const note = String(formData.get("note") ?? "").trim() || null;

  const { data: reg } = await db()
    .from("tournament_registrations")
    .select("*, team:teams(*), tournament:tournaments(*)")
    .eq("id", id)
    .single();
  if (!reg) return { error: "Заявка не найдена" };

  let status: RegistrationStatus;
  if (decision === "approve") {
    status = "approved";
  } else if (decision === "reject") {
    status = "rejected";
  } else if (decision === "pending") {
    status = "pending";
  } else if (decision === "withdraw") {
    status = "withdrawn";
  } else {
    return { error: "Неизвестное действие" };
  }

  const { data: changed, error } = await db().rpc("change_registration", {
    p_registration: id, p_actor: admin.id, p_status: status, p_note: note ?? undefined, p_admin: true,
  });
  if (error) return { error: registrationError(error) };
  if (!changed) return { success: "Заявка уже в этом состоянии" };

  const titles: Record<string, string> = {
    approved: `Заявка ${reg.team.name} на «${reg.tournament.name}» одобрена`,
    rejected: `Заявка ${reg.team.name} на «${reg.tournament.name}» отклонена`,
    withdrawn: `Заявка ${reg.team.name} на «${reg.tournament.name}» снята администратором`,
    pending: `Заявка ${reg.team.name} возвращена на рассмотрение`,
  };
  await notify([reg.team.captain_id], titles[status], note ?? undefined, `/tournaments/${reg.tournament.slug}`);
  await audit(admin.id, `registration.${status}`, { type: "registration", id }, { team: reg.team.tag, note });
  revalidatePath(`/admin/tournaments/${reg.tournament_id}`);
  revalidatePath(`/tournaments/${reg.tournament.slug}`);
  return null;
}

export async function adminCheckIn(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const id = String(formData.get("registrationId"));
  const undo = formData.get("undo") === "1";
  const { error } = await db().rpc("check_in_registration", {
    p_registration: id, p_actor: admin.id, p_admin: true, p_undo: undo,
  });
  if (error) return { error: registrationError(error) };
  await audit(admin.id, undo ? "registration.checkin_undo" : "registration.checkin_admin", { type: "registration", id });
  revalidatePath("/admin/tournaments", "layout");
  return null;
}

export async function setSeed(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const id = String(formData.get("registrationId"));
  const raw = String(formData.get("seed") ?? "").trim();
  const seed = raw ? Number(raw) : null;
  if (seed !== null && (!Number.isInteger(seed) || seed < 1 || seed > 64)) return { error: "Seed — число от 1 до 64" };
  await db().from("tournament_registrations").update({ seed }).eq("id", id);
  await audit(admin.id, "registration.seed", { type: "registration", id }, { seed });
  revalidatePath("/admin/tournaments", "layout");
  return null;
}

export async function adminRemoveRosterPlayer(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const rosterId = String(formData.get("rosterId"));
  const { data: row } = await db()
    .from("tournament_roster_players")
    .select("*, player:players(steam_id, nickname)")
    .eq("id", rosterId)
    .single();
  if (!row) return { error: "Игрок не найден в составе" };
  await db().from("tournament_roster_players").delete().eq("id", rosterId);
  await audit(admin.id, "roster.remove", { type: "registration", id: row.registration_id }, { player: row.player.steam_id });
  revalidatePath("/admin/tournaments", "layout");
  return { success: `${row.player.nickname} убран из состава` };
}

export async function adminAddRosterPlayer(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const registrationId = String(formData.get("registrationId"));
  const steamId = String(formData.get("steamId") ?? "").trim();
  const role = formData.get("role") === "sub" ? "sub" : "main";
  if (!/^\d{17}$/.test(steamId)) return { error: "SteamID64 — 17 цифр" };

  const player = await getPlayerBySteamId(steamId);
  if (!player) return { error: "Игрок с таким SteamID ещё не входил на платформу" };
  if (player.is_banned) return { error: "Игрок заблокирован на платформе" };

  const { data: reg } = await db().from("tournament_registrations").select("tournament_id").eq("id", registrationId).single();
  if (!reg) return { error: "Заявка не найдена" };

  const { error } = await db()
    .from("tournament_roster_players")
    .insert({ registration_id: registrationId, tournament_id: reg.tournament_id, player_id: player.id, role });
  if (error) return { error: "Игрок уже заявлен на этот турнир" };
  await audit(admin.id, "roster.add", { type: "registration", id: registrationId }, { player: steamId, role });
  revalidatePath("/admin/tournaments", "layout");
  return { success: `${player.nickname} добавлен в состав` };
}

export async function togglePlayerFlag(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const admin = await requireAdmin();
  const playerId = String(formData.get("playerId"));
  const flag = String(formData.get("flag"));
  if (flag !== "is_banned" && flag !== "is_admin") return { error: "Неизвестный флаг" };
  const valueInput = formData.get("value");
  if (valueInput !== "0" && valueInput !== "1") return { error: "Не удалось определить новое состояние" };
  if (playerId === admin.id) return { error: "Нельзя менять собственные права" };

  const { data: p } = await db().from("players").select(`steam_id, nickname, ${flag}`).eq("id", playerId).single();
  if (!p) return { error: "Игрок не найден" };
  const value = valueInput === "1";
  const { error } = await db().from("players").update(flag === "is_banned" ? { is_banned: value } : { is_admin: value }).eq("id", playerId);
  if (error) return { error: "Не удалось сохранить состояние игрока" };
  await audit(admin.id, `player.${flag}`, { type: "player", id: playerId }, { steam_id: p.steam_id, value });
  revalidatePath("/admin/players");
  return {
    success:
      flag === "is_admin"
        ? value
          ? `Права администратора выданы игроку ${p.nickname}`
          : `Права администратора сняты с игрока ${p.nickname}`
        : value
          ? `Игрок ${p.nickname} заблокирован`
          : `Игрок ${p.nickname} разблокирован`,
  };
}
