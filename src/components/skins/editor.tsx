"use client";

import { useRouter } from "next/navigation";
import { Check, Crosshair, Crown, Lock, Plus, RotateCcw, Trash2 } from "lucide-react";
import { useEffect, useMemo, useState, useTransition, type PointerEvent, type ReactNode } from "react";
import { resetAllSkins, saveSkins } from "@/app/actions/skins";
import { buttonClass, Button, Callout, Checkbox, ConfirmDialog, Dialog, Field, Input, SearchInput, Segmented, Select, Toggle, cn } from "@/components/ds";
import { useT } from "@/lib/i18n/client";
import {
  DEFAULT_KNIFE,
  NAMETAG_MAX,
  SEED_MAX,
  WEAR_DEFAULT,
  inspectLink,
  sideOnly,
  wearBlend,
  wearName,
  type CatalogWeapon,
  type Loadout,
  type SkinCatalog,
  type SkinItem,
  type SkinOp,
  type SkinTeam,
  type WearImages,
} from "@/lib/skins-core";
import { useToast } from "../toast";

/*
 * Раздел «Скины»: плитка на каждое оружие, нож и перчатки — отдельно для CT и T.
 * Плитка с выбранным скином показывает картинку и износ, пустая — «Добавить …». По клику — выбор раскраски,
 * износ (float), шаблон, StatTrak и бирка. Сохранённое уходит на игровые серверы клуба.
 */

type Slot = { kind: "weapon"; weapon: CatalogWeapon } | { kind: "knife" } | { kind: "glove" };

const wearShort = (w: number) => (w < 0.07 ? "FN" : w < 0.15 ? "MW" : w < 0.38 ? "FT" : w < 0.45 ? "WW" : "BS");
const other = (t: SkinTeam): SkinTeam => (t === 3 ? 2 : 3);

function Shot({ src, alt, dim, className }: { src: string; alt: string; dim?: boolean; className?: string }) {
  return (
    // картинки каталога лежат на стороннем хостинге — next/image для них не настроен
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      onError={(e) => (e.currentTarget.style.visibility = "hidden")}
      className={cn("mx-auto h-full w-full object-contain", dim && "opacity-25 grayscale", className)}
    />
  );
}

function Tile({ title, sub, wear, image, empty, locked, onClick }: { title: string; sub?: string; wear?: number; image: string; empty: boolean; /** без подписки: раскраска закрыта */ locked?: boolean; onClick: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "ds-skin group flex min-h-[168px] flex-col rounded-surface border p-3 text-left transition-[border-color,background-color]",
        empty ? "border-line-subtle bg-surface hover:border-line-strong" : "border-accent/30 bg-accent-dim/40 hover:border-accent/60",
      )}
    >
      <div className="relative h-[84px] w-full">
        {image ? <Shot src={image} alt="" dim={empty} /> : null}
        {locked && (
          <span className="absolute right-0 top-0 grid size-6 place-items-center rounded-full bg-premium/[0.18] text-premium" title={t("Открывается с подпиской F16")}>
            <Lock className="size-3.5" aria-hidden />
          </span>
        )}
        {empty && (
          <span className="absolute inset-0 grid place-items-center text-fg-3 opacity-0 transition-opacity group-hover:opacity-100">
            <Plus className="size-6" />
          </span>
        )}
      </div>
      <div className="mt-auto min-w-0 pt-2">
        {wear !== undefined && <div className="num text-micro font-semibold text-accent" title={t(wearName(wear))}>{wearShort(wear)} · {wear.toFixed(3)}</div>}
        <div className={cn("truncate text-[13px] font-semibold", empty ? "text-fg-3" : "text-fg")}>{empty ? t("Добавить {name}", { name: title }) : title}</div>
        {sub ? <div className="truncate text-meta text-fg-2">{sub}</div> : null}
      </div>
    </button>
  );
}

export function SkinEditor({ loadout, pending, stale, enabled, premium = true }: { loadout: Loadout; pending: number; stale: boolean; enabled: boolean; /** есть подписка: раскраски и перчатки открыты */ premium?: boolean }) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const [catalog, setCatalog] = useState<SkinCatalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [team, setTeam] = useState<SkinTeam>(3);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [busy, start] = useTransition();

  useEffect(() => {
    let alive = true;
    fetch("/skins/catalog.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((c: SkinCatalog) => alive && setCatalog(c))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  // пока правки едут на сервер — перечитываем страницу, чтобы пометка «отправляется» сама исчезла
  useEffect(() => {
    if (!pending) return;
    const id = setTimeout(() => router.refresh(), 8000);
    return () => clearTimeout(id);
  }, [pending, router, loadout]);

  const mine = useMemo(() => new Map(loadout.skins.filter((s) => s.t === team).map((s) => [s.d, s])), [loadout, team]);

  const save = (ops: SkinOp[], done?: () => void) =>
    start(async () => {
      const r = await saveSkins(ops);
      if (r.error) return void toast.error(r.error);
      toast.success(t("Сохранено. В игре — при следующем заходе на сервер или по команде !wp"));
      done?.();
    });

  if (failed) return <Callout tone="danger">{t("Каталог скинов не загрузился — обновите страницу.")}</Callout>;
  if (!catalog) return <div className="h-40 animate-pulse rounded-surface bg-surface" />;

  const img = catalog.img;
  // на вкладке стороны — только то, что у неё продаётся: АК-47 у спецназа нет, M4 у террористов нет
  const guns = catalog.weapons.filter((w) => w.g !== "knife" && (sideOnly(w.d) ?? team) === team);
  // у оружия одной стороны набор общий: если скин задан только за чужую сторону (подобранное оружие) — показываем его
  const skinFor = (d: number) => mine.get(d) ?? (sideOnly(d) ? loadout.skins.find((x) => x.d === d) : undefined);
  const knives = catalog.weapons.filter((w) => w.g === "knife");
  const knife = knives.find((k) => k.w === loadout.knife[team]);
  const knifeSkin = knife ? mine.get(knife.d) : undefined;
  const glove = catalog.gloves.find((g) => g.d === loadout.gloves[team]);
  const gloveSkin = glove ? mine.get(glove.d) : undefined;
  const glovePaint = glove?.paints.find((p) => p[0] === gloveSkin?.p);
  const paintName = (w: CatalogWeapon, s?: SkinItem) => w.paints.find((p) => p[0] === s?.p)?.[1];
  // выбранные — первыми, как на витрине
  const ordered = [...guns].sort((a, b) => Number(!!skinFor(b.d)) - Number(!!skinFor(a.d)));
  const total = loadout.skins.length + Object.keys(loadout.knife).length;

  return (
    <div>
      {!enabled && <Callout tone="warn" className="mb-4">{t("Скины на серверах клуба сейчас выключены администратором. Набор можно собрать заранее — он заработает, когда их включат.")}</Callout>}
      {stale ? (
        <Callout tone="warn" className="mb-4">{t("Изменения ещё не дошли до игрового сервера: серверный ПК не на связи. Они применятся сами, когда связь вернётся.")}</Callout>
      ) : pending > 0 ? (
        <Callout tone="info" className="mb-4">{t("Изменения отправляются на игровой сервер — обычно это до 15 секунд.")}</Callout>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Segmented<SkinTeam>
          label={t("Сторона")}
          value={team}
          onChange={setTeam}
          options={[
            { value: 3, label: t("Спецназ (CT)") },
            { value: 2, label: t("Террористы (T)") },
          ]}
        />
        <Button variant="ghost" icon={<RotateCcw />} onClick={() => setConfirmReset(true)} disabled={busy || total === 0}>
          {t("Сбросить все скины")}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
        <Tile
          title={knife ? knife.name : t("нож")}
          sub={knife ? (paintName(knife, knifeSkin) ?? t("Без раскраски")) : undefined}
          wear={knifeSkin?.w}
          image={knife ? `${img}${knife.w}${knifeSkin ? `-${knifeSkin.p}` : ""}.png` : `${img}weapon_knife_karambit.png`}
          empty={!knife}
          onClick={() => setSlot({ kind: "knife" })}
        />
        <Tile
          title={glove ? glove.name : t("перчатки")}
          sub={glovePaint?.[1]}
          wear={gloveSkin?.w}
          image={glovePaint ? `${img}${glovePaint[2]}-${glovePaint[0]}.png` : ""}
          empty={!glove}
          locked={!premium}
          onClick={() => setSlot({ kind: "glove" })}
        />
        {ordered.map((w) => {
          const s = skinFor(w.d);
          return (
            <Tile
              key={w.d}
              title={w.name}
              sub={paintName(w, s)}
              wear={s?.w}
              image={`${img}${w.w}${s ? `-${s.p}` : ""}.png`}
              empty={!s}
              locked={!premium}
              onClick={() => setSlot({ kind: "weapon", weapon: w })}
            />
          );
        })}
      </div>

      {slot && (
        <Picker
          key={`${slot.kind}${slot.kind === "weapon" ? slot.weapon.d : ""}${team}`}
          slot={slot}
          team={team}
          catalog={catalog}
          loadout={loadout}
          busy={busy}
          premium={premium}
          onClose={() => !busy && setSlot(null)}
          onSave={(ops) => save(ops, () => setSlot(null))}
        />
      )}

      <ConfirmDialog
        open={confirmReset}
        onCancel={() => setConfirmReset(false)}
        title={t("Сбросить все скины?")}
        description={t("Уберутся все раскраски, нож и перчатки на обеих сторонах. В игре останется стандартное оружие.")}
        confirmLabel={t("Сбросить")}
        danger
        loading={busy}
        onConfirm={() =>
          start(async () => {
            const r = await resetAllSkins();
            if (r.error) toast.error(r.error);
            else toast.success(t("Скины сброшены"));
            setConfirmReset(false);
          })
        }
      />
    </div>
  );
}

function Picker({
  slot,
  team,
  catalog,
  loadout,
  busy,
  premium,
  onClose,
  onSave,
}: {
  premium: boolean;
  slot: Slot;
  team: SkinTeam;
  catalog: SkinCatalog;
  loadout: Loadout;
  busy: boolean;
  onClose: () => void;
  onSave: (ops: SkinOp[]) => void;
}) {
  const t = useT();
  const img = catalog.img;
  const knives = useMemo(() => catalog.weapons.filter((w) => w.g === "knife"), [catalog]);
  // оружие одной стороны сохраняется сразу за обе: подобранное за чужую сторону будет с тем же скином
  const exclusive = slot.kind === "weapon" && sideOnly(slot.weapon.d) !== null;
  const skinOf = (d: number | undefined) => loadout.skins.find((s) => s.t === team && s.d === d) ?? (exclusive ? loadout.skins.find((s) => s.d === d) : undefined);

  // модель: для оружия она одна, для ножа и перчаток выбирается здесь же (0 — стандартные)
  const startModel = slot.kind === "weapon" ? slot.weapon.d : slot.kind === "knife" ? (knives.find((k) => k.w === loadout.knife[team])?.d ?? 0) : (loadout.gloves[team] ?? 0);
  const [model, setModel] = useState(startModel);
  const current = skinOf(startModel || undefined);
  const [paint, setPaint] = useState(current?.p ?? 0);
  const [wear, setWear] = useState(current?.w ?? WEAR_DEFAULT);
  const [seed, setSeed] = useState(String(current?.s ?? 0));
  const [stattrak, setStattrak] = useState(current?.st === 1);
  const [nametag, setNametag] = useState(current?.n ?? "");
  const [both, setBoth] = useState(false);
  const [search, setSearch] = useState("");
  const [wearImgs, setWearImgs] = useState<{ d: number; data: WearImages } | null>(null);

  // картинки по износу для выбранной модели — подгружаются при открытии, без них остаётся обычная картинка
  useEffect(() => {
    if (!model) return;
    let alive = true;
    fetch(`/skins/wear/${model}.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: WearImages | null) => alive && data && setWearImgs({ d: model, data }))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [model]);

  const weapon = slot.kind === "glove" ? undefined : slot.kind === "weapon" ? slot.weapon : knives.find((k) => k.d === model);
  const glove = slot.kind === "glove" ? catalog.gloves.find((g) => g.d === model) : undefined;
  const paints: { id: number; name: string; image: string }[] = weapon
    ? weapon.paints.map(([id, name]) => ({ id, name, image: `${img}${weapon.w}-${id}.png` }))
    : (glove?.paints.map(([id, name, stem]) => ({ id, name, image: `${img}${stem}-${id}.png` })) ?? []);
  const q = search.trim().toLowerCase();
  const shown = q ? paints.filter((p) => p.name.toLowerCase().includes(q)) : paints;
  const picked = paints.find((p) => p.id === paint);
  const seedNum = Math.min(SEED_MAX, Math.max(0, Math.round(Number(seed) || 0)));

  const pickModel = (d: number) => {
    setModel(d);
    setPaint(skinOf(d)?.p ?? 0);
    setSearch("");
  };

  const title = slot.kind === "weapon" ? slot.weapon.name : slot.kind === "knife" ? t("Нож") : t("Перчатки");
  const teams: SkinTeam[] = both || exclusive ? [team, other(team)] : [team];
  const layers = wearImgs?.d === model && paint > 0 ? wearImgs.data.paints[String(paint)]?.map((x) => wearImgs.data.base + x) : undefined;
  const baseImage = picked?.image ?? (weapon ? `${img}${weapon.w}.png` : "");
  const setWearSafe = (v: number) => setWear(Number.isFinite(v) ? Math.round(Math.min(1, Math.max(0, v)) * 1000) / 1000 : 0);
  // что можно сохранить: оружию нужна раскраска; ножу — модель (раскраска по желанию); перчаткам — модель с раскраской или «стандартные»
  // без подписки раскраску и перчатки можно примерить, но не сохранить
  const needsPlus = !premium && (paint > 0 || (slot.kind === "glove" && model !== 0));
  const canSave = slot.kind === "weapon" ? paint > 0 : slot.kind === "knife" ? true : model === 0 || paint > 0;
  const hasNow = slot.kind === "weapon" ? !!current : startModel !== 0;

  const build = (): SkinOp[] =>
    teams.flatMap((tm): SkinOp[] => {
      const item = { t: tm, d: model, p: paint, w: wear, s: seedNum };
      if (slot.kind === "weapon") return [{ k: "skin", ...item, n: nametag.trim() || null, st: stattrak ? 1 : 0 }];
      if (slot.kind === "glove") return [{ k: "glove", ...item, ...(model === 0 ? { p: 0, w: 0, s: 0 } : {}) }];
      if (!weapon) return [{ k: "knife", t: tm, v: DEFAULT_KNIFE }];
      return [{ k: "knife", t: tm, v: weapon.w }, paint > 0 ? { k: "skin", ...item, n: nametag.trim() || null, st: stattrak ? 1 : 0 } : { k: "reset", t: tm, d: model }];
    });

  const remove = (): SkinOp[] =>
    teams.map((tm): SkinOp => (slot.kind === "weapon" ? { k: "reset", t: tm, d: slot.weapon.d } : slot.kind === "knife" ? { k: "knife", t: tm, v: DEFAULT_KNIFE } : { k: "glove", t: tm, d: 0, p: 0, w: 0, s: 0 }));

  return (
    <Dialog
      open
      onClose={onClose}
      title={title}
      description={exclusive ? (team === 3 ? t("Оружие только спецназа (CT)") : t("Оружие только террористов (T)")) : team === 3 ? t("Сторона: спецназ (CT)") : t("Сторона: террористы (T)")}
      size="xl"
      footer={
        <>
          {hasNow && (
            <Button variant="ghost" icon={<Trash2 />} onClick={() => onSave(remove())} disabled={busy} className="mr-auto">
              {t("Убрать")}
            </Button>
          )}
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {t("Отмена")}
          </Button>
          {needsPlus ? (
            <Button href="/me/settings/premium" icon={<Crown />}>
              {t("Открыть с подпиской")}
            </Button>
          ) : (
            <Button onClick={() => onSave(build())} loading={busy} disabled={!canSave}>
              {t("Сохранить")}
            </Button>
          )}
        </>
      }
    >
      <div className="ds-pick">
      <div className="ds-pick-now grid gap-5 md:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-h-[260px] flex-col rounded-surface border border-line-subtle bg-shell bg-[radial-gradient(circle,var(--color-line)_1px,transparent_1px)] bg-[length:18px_18px] p-4 md:min-h-[420px]">
          <Stage>
            {paint > 0 && layers ? <WearShot layers={layers} wear={wear} alt={picked?.name ?? ""} /> : baseImage ? <Shot src={baseImage} alt={picked?.name ?? ""} dim={paint === 0 && slot.kind === "weapon"} /> : null}
          </Stage>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="truncate text-[17px] font-semibold text-fg">{paint > 0 && picked ? picked.name : slot.kind === "weapon" ? t("Выберите раскраску ниже") : (weapon?.name ?? glove?.name ?? "")}</div>
              {paint > 0 && (
                <div className="num mt-0.5 text-meta text-fg-2">
                  {t(wearName(wear))} · {wear.toFixed(3)}
                </div>
              )}
            </div>
            {paint > 0 && slot.kind !== "glove" && (
              <a
                href={inspectLink({ d: model, p: paint, w: wear, s: seedNum, st: stattrak ? 1 : 0, n: nametag.trim() || null, quality: slot.kind === "knife" ? 3 : stattrak ? 9 : 4 })}
                title={t("Откроется CS2 с этим скином: там его можно вращать и рассматривать со всех сторон")}
                className={buttonClass("secondary", "md")}
              >
                <Crosshair className="size-4" />
                {t("Осмотреть в игре")}
              </a>
            )}
          </div>
        </div>

        <fieldset disabled={paint === 0} className={cn("min-w-0 rounded-surface border border-line-subtle bg-surface p-4 transition-opacity", paint === 0 && "opacity-50")}>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="skin-wear" className="text-[13px] font-semibold text-fg">
              {t("Износ (float)")}
            </label>
            <input
              type="number"
              aria-label={t("Значение float")}
              min={0}
              max={1}
              step={0.001}
              value={wear}
              onChange={(e) => setWearSafe(Number(e.target.value))}
              className="num h-8 w-[88px] rounded-control border border-line bg-shell px-2 text-right text-[13px] text-fg outline-none focus:border-accent"
            />
          </div>
          <div className="relative mt-3 h-5">
            <div className="absolute inset-x-0 top-1/2 flex h-1.5 -translate-y-1/2 overflow-hidden rounded-full">
              {WEAR_BANDS.map((b) => (
                <span key={b.k} style={{ width: `${b.w}%`, background: b.c }} />
              ))}
            </div>
            <input
              id="skin-wear"
              type="range"
              min={0}
              max={1}
              step={0.001}
              value={wear}
              onChange={(e) => setWearSafe(Number(e.target.value))}
              className="absolute inset-0 w-full cursor-pointer appearance-none bg-transparent [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-elevated [&::-moz-range-thumb]:bg-fg [&::-moz-range-track]:bg-transparent [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-elevated [&::-webkit-slider-thumb]:bg-fg [&::-webkit-slider-thumb]:shadow-[0_0_0_1px_var(--color-line-strong)]"
            />
          </div>
          <div className="mt-3 grid grid-cols-5 gap-1.5">
            {WEAR_BANDS.map((b) => {
              const on = wearShort(wear) === b.k;
              return (
                <button
                  key={b.k}
                  type="button"
                  title={t(wearName(b.at))}
                  aria-pressed={on}
                  onClick={() => setWear(b.at)}
                  className={cn(
                    "num flex h-9 flex-col items-center justify-center rounded-control border text-micro font-semibold transition-[border-color,background-color,color]",
                    on ? "border-line-strong bg-shell text-fg" : "border-line-subtle text-fg-3 hover:border-line-strong hover:text-fg",
                  )}
                >
                  <span className="mb-1 h-1 w-5 rounded-full" style={{ background: b.c }} />
                  {b.k}
                </button>
              );
            })}
          </div>

          <div className="mt-4 grid gap-3">
            <Field label={t("Шаблон (pattern)")} hint={t("От 0 до 1000")}>
              {(field) => <Input {...field} type="number" inputMode="numeric" min={0} max={SEED_MAX} value={seed} onChange={(e) => setSeed(e.target.value)} />}
            </Field>
            {slot.kind !== "glove" && (
              <Field label={t("Бирка с именем")} hint={t("До {n} знаков", { n: NAMETAG_MAX })}>
                {(field) => <Input {...field} type="text" maxLength={NAMETAG_MAX} value={nametag} onChange={(e) => setNametag(e.target.value)} autoComplete="off" />}
              </Field>
            )}
          </div>
          {slot.kind !== "glove" && (
            <div className="mt-3 flex items-center gap-3">
              <Toggle on={stattrak} onChange={setStattrak} label="StatTrak" />
              <span className="text-meta text-fg-2">StatTrak™</span>
            </div>
          )}
        </fieldset>
      </div>

      {slot.kind !== "weapon" && (
        <Field className="ds-pick-model mt-5" label={slot.kind === "knife" ? t("Модель ножа") : t("Модель перчаток")}>
          {(field) => (
            <Select {...field} value={String(model)} onChange={(e) => pickModel(Number(e.target.value))}>
              <option value="0">{slot.kind === "knife" ? t("Стандартный нож") : t("Стандартные перчатки")}</option>
              {(slot.kind === "knife" ? knives : catalog.gloves).map((m) => (
                <option key={m.d} value={m.d}>
                  {m.name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}

      {paints.length > 0 && (
        <div className="ds-pick-list mt-5">
          {!premium && (
            <p className="mb-3 flex items-center gap-2 rounded-control bg-premium/[0.08] px-3 py-2 text-[14px] text-fg-2 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-premium)_40%,transparent)]">
              <Lock className="size-4 shrink-0 text-premium" aria-hidden />
              {slot.kind === "knife" ? t("Нож без раскраски доступен всем. Раскраски можно примерить, сохранить — с подпиской F16.") : t("Раскраску можно примерить здесь, сохранить — с подпиской F16.")}
            </p>
          )}
          <SearchInput value={search} onChange={setSearch} placeholder={t("Поиск раскраски")} />
          <div className="ds-pick-grid mt-3 grid max-h-[300px] grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2 overflow-y-auto p-0.5 pr-1.5">
            {slot.kind === "knife" && !q && (
              <PaintCard name={t("Без раскраски")} image={weapon ? `${img}${weapon.w}.png` : ""} on={paint === 0} onClick={() => setPaint(0)} />
            )}
            {shown.map((p) => (
              <PaintCard key={p.id} name={p.name} image={p.image} on={paint === p.id} locked={!premium} onClick={() => setPaint(p.id)} />
            ))}
            {shown.length === 0 && <div className="col-span-full py-6 text-center text-meta text-fg-3">{t("Ничего не найдено")}</div>}
          </div>
        </div>
      )}

      {!exclusive && <Checkbox className="ds-pick-both mt-5" checked={both} onChange={(e) => setBoth(e.target.checked)} label={t("Применить к обеим сторонам")} description={t("То же самое — и за CT, и за T.")} />}
      </div>
    </Dialog>
  );
}

// полоса износа как в игре: доли шкалы 0…1 по названиям
const WEAR_BANDS = [
  { k: "FN", w: 7, c: "#2ebd85", at: 0.01 },
  { k: "MW", w: 8, c: "#8fce3f", at: 0.1 },
  { k: "FT", w: 23, c: "#f2c230", at: 0.25 },
  { k: "WW", w: 7, c: "#f08a34", at: 0.41 },
  { k: "BS", w: 55, c: "#e5484d", at: 0.7 },
];

/** Картинка, которая стареет вместе с float: слои «поношенный» и «закалённый в боях» проступают поверх чистого */
function WearShot({ layers, wear, alt }: { layers: string[]; wear: number; alt: string }) {
  const [mid, heavy] = wearBlend(wear);
  const opacity = [1, mid, heavy];
  return (
    <>
      {layers.slice(0, 3).map((src, i) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={src + i}
          src={src}
          alt={i === 0 ? alt : ""}
          decoding="async"
          draggable={false}
          onError={(e) => (e.currentTarget.style.visibility = "hidden")}
          style={{ opacity: opacity[i] }}
          className="absolute inset-0 h-full w-full select-none object-contain"
        />
      ))}
    </>
  );
}

/** Сцена: оружие наклоняется за курсором — видно объём. Настоящее вращение — в игре, по кнопке «Осмотреть в игре» */
function Stage({ children }: { children: ReactNode }) {
  const [tilt, setTilt] = useState<{ x: number; y: number } | null>(null);
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "touch") return;
    const r = e.currentTarget.getBoundingClientRect();
    setTilt({ x: (e.clientX - r.left) / r.width - 0.5, y: (e.clientY - r.top) / r.height - 0.5 });
  };
  return (
    <div className="relative min-h-0 flex-1" style={{ perspective: 900 }} onPointerMove={move} onPointerLeave={() => setTilt(null)}>
      <div
        className="absolute inset-2 transition-transform duration-200 ease-out will-change-transform motion-reduce:!transform-none"
        style={{ transform: tilt ? `rotateY(${(tilt.x * 34).toFixed(1)}deg) rotateX(${(-tilt.y * 22).toFixed(1)}deg) scale(1.05)` : undefined, filter: "drop-shadow(0 18px 18px rgb(0 0 0 / 0.18))" }}
      >
        {children}
      </div>
    </div>
  );
}

function PaintCard({ name, image, on, locked, onClick }: { name: string; image: string; on: boolean; locked?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "group relative rounded-control border p-2 text-left transition-[border-color,background-color,box-shadow]",
        on ? "border-accent bg-accent-dim shadow-[0_0_0_1px_var(--color-accent)]" : "border-line-subtle bg-surface hover:border-line-strong hover:bg-shell",
      )}
    >
      {on && (
        <span className="absolute right-1.5 top-1.5 grid size-4 place-items-center rounded-full bg-accent text-accent-ink">
          <Check className="size-3" strokeWidth={3} />
        </span>
      )}
      {locked && !on && (
        <span className="absolute right-1.5 top-1.5 z-[1] grid size-4 place-items-center rounded-full bg-premium/[0.2] text-premium">
          <Lock className="size-2.5" aria-hidden />
        </span>
      )}
      <div className="h-[68px] transition-transform duration-150 group-hover:scale-[1.06]">{image ? <Shot src={image} alt="" /> : null}</div>
      <div className={cn("mt-1.5 truncate text-micro", on ? "font-semibold text-fg" : "text-fg-2")}>{name}</div>
    </button>
  );
}
