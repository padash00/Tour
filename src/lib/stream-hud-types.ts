/** Состояние игры, как его шлёт CS2 (Game State Integration) — только то, что нужно худам */
export type GsiWeapon = { name: string; type?: string; state?: string; ammo_clip?: number; ammo_clip_max?: number; ammo_reserve?: number };
export type GsiPlayer = {
  steamid?: string; name?: string; team?: "CT" | "T"; observer_slot?: number; activity?: string;
  state?: { health: number; armor: number; helmet?: boolean; defusekit?: boolean; flashed?: number; burning?: number; money?: number; round_kills?: number; round_killhs?: number; equip_value?: number };
  match_stats?: { kills: number; assists: number; deaths: number; mvps: number; score: number };
  weapons?: Record<string, GsiWeapon>;
  position?: string; forward?: string;
};
export type GsiTeam = { name?: string; score?: number; timeouts_remaining?: number; matches_won_this_series?: number };
export type GsiGrenade = { owner?: string | number; type?: string; position?: string; effecttime?: string; flames?: Record<string, string> };
export type Gsi = {
  provider?: { steamid?: string };
  map?: { name?: string; mode?: string; phase?: string; round?: number; team_ct?: GsiTeam; team_t?: GsiTeam; round_wins?: Record<string, string> };
  round?: { phase?: string; bomb?: string; win_team?: "CT" | "T" };
  player?: GsiPlayer;
  allplayers?: Record<string, GsiPlayer>;
  phase_countdowns?: { phase?: string; phase_ends_in?: string };
  bomb?: { state?: string; position?: string; player?: string; countdown?: string };
  grenades?: Record<string, GsiGrenade>;
};
export type HudMeta = {
  me: { nick: string; avatar: string | null };
  rating: { fp: number; games: number; calibrated: boolean; tier: string | null; /** игр до конца калибровки */ need?: number };
  day: { w: number; l: number };
  avatars: Record<string, string>;
  /** F16 Guard сейчас работает у стримера */
  guard?: boolean;
  /** форма за последние карты на сайте (лобби, быстрая игра, турниры); last — исходы последних игр, новые первыми */
  form?: { maps: number; kd: number; adr: number; hs: number; last: ("W" | "L")[] } | null;
  /** строка в плашке: ник для ссылки «Играй со мной», объявление и спонсор из пульта */
  promo?: { ref: string; news: string; sponsor: { name: string; text: string } | null };
};
