import { CALIBRATION_GAMES, tierOf } from "@/lib/quick-core";
import { db } from "@/lib/supabase";
import { fpHistory } from "@/lib/quick";

/*
 * Профиль: F16 Points «Быстрой игры» — текущие очки, тир, победы и график по играм.
 * В калибровке очков не видно — только сколько игр осталось. Нет ни одной игры — блока нет.
 */
export async function QuickFp({ playerId }: { playerId: string }) {
  const { data: r } = await db().from("quick_ratings").select("fp, games, wins, losses, leaves").eq("player_id", playerId).maybeSingle();
  if (!r || r.games === 0) return null;
  const calibrated = r.games >= CALIBRATION_GAMES;
  const hist = calibrated ? (await fpHistory(playerId, 60)).filter((h) => h.game_id) : [];
  const pts = hist.map((h) => h.fp_after);
  const W = 1000;
  const H = 220;
  const lo = Math.min(...pts, r.fp) - 20;
  const hi = Math.max(...pts, r.fp) + 20;
  const x = (i: number) => (pts.length > 1 ? (i / (pts.length - 1)) * W : W / 2);
  const y = (v: number) => H - ((v - lo) / Math.max(1, hi - lo)) * H;
  const line = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  return (
    <section className="nx-q-fp" aria-label="F16 Points">
      <header>
        <div>
          <p>Быстрая игра · F16 Points</p>
          <h2>
            {calibrated ? (
              <>
                {r.fp} <span className="nx-q-unit">FP · тир {tierOf(r.fp)}</span>
              </>
            ) : (
              <>Калибровка {r.games}/10</>
            )}
          </h2>
        </div>
        <dl>
          <div>
            <dd>{r.wins}</dd>
            <dt>побед</dt>
          </div>
          <div>
            <dd>{r.losses}</dd>
            <dt>поражений</dt>
          </div>
          <div>
            <dd>{r.games}</dd>
            <dt>игр</dt>
          </div>
        </dl>
      </header>
      {pts.length >= 2 ? (
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="F16 Points по играм">
          <path d={`${line} L${W},${H} L0,${H} Z`} fill="#ff6a1322" />
          <path d={line} fill="none" stroke="#ff6a13" strokeWidth="3" vectorEffect="non-scaling-stroke" />
          {hist.map((h, i) => (
            <circle key={i} cx={x(i)} cy={y(h.fp_after)} r="5" fill={h.delta >= 0 ? "#12905a" : "#d92b4b"} vectorEffect="non-scaling-stroke">
              <title>{`${h.fp_after} FP (${h.delta >= 0 ? "+" : ""}${h.delta})`}</title>
            </circle>
          ))}
        </svg>
      ) : (
        <p className="nx-note">{calibrated ? "График появится после пары игр." : `Ещё ${CALIBRATION_GAMES - r.games} игр — и откроются F16 Points.`}</p>
      )}
    </section>
  );
}
