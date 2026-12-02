import { cn } from "@/components/ds";

/**
 * Радар для страниц «не найдено» и «ошибка»: круг как на мини-карте CS2, луч обходит круг и ничего не находит,
 * в центре — код. Только разметка и CSS (годится и для серверной, и для клиентской страницы); луч и точки
 * стоят на месте, если в системе выключена анимация.
 */
export function RadarScene({ code, tone = "accent", className }: { code: string; tone?: "accent" | "danger"; className?: string }) {
  const color = tone === "danger" ? "var(--color-danger)" : "var(--color-accent)";
  return (
    <div className={cn("relative aspect-square w-[min(72vw,440px)] select-none", className)} aria-hidden>
      <svg viewBox="0 0 400 400" className="size-full overflow-visible">
        <defs>
          <radialGradient id="radar-floor" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor={color} stopOpacity="0.16" />
            <stop offset="70%" stopColor={color} stopOpacity="0.04" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </radialGradient>
          <linearGradient id="radar-beam" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0" />
            <stop offset="100%" stopColor={color} stopOpacity="0.42" />
          </linearGradient>
        </defs>
        <circle cx="200" cy="200" r="196" fill="url(#radar-floor)" />
        {/* кольца дальности и перекрестие */}
        <g fill="none" stroke="var(--color-line-strong)" strokeWidth="1">
          <circle cx="200" cy="200" r="196" strokeWidth="1.5" />
          <circle cx="200" cy="200" r="132" strokeDasharray="2 7" />
          <circle cx="200" cy="200" r="68" strokeDasharray="2 7" />
          <path d="M200 4v52M200 344v52M4 200h52M344 200h52" />
        </g>
        {/* засечки по кругу, как деления компаса */}
        <g stroke="var(--color-line-hover)" strokeWidth="1.5">
          {Array.from({ length: 24 }, (_, i) => (
            <path key={i} d="M200 4v9" transform={`rotate(${i * 15} 200 200)`} opacity={i % 6 === 0 ? 0 : 1} />
          ))}
        </g>
        {/* луч: сектор с затуханием и яркая кромка */}
        <g className="origin-center [transform-box:view-box] motion-safe:animate-spin [animation-duration:5s]">
          <path d="M200 200 L200 4 A196 196 0 0 0 61.4 61.4 Z" fill="url(#radar-beam)" />
          <path d="M200 200V4" stroke={color} strokeWidth="2" strokeLinecap="round" />
        </g>
        {/* ложные отметки: вспыхивают и гаснут — цель так и не находится */}
        <g fill={color}>
          <circle cx="286" cy="118" r="5" className="motion-safe:animate-pulse [animation-duration:5s]" />
          <circle cx="112" cy="262" r="4" className="motion-safe:animate-pulse [animation-delay:1.6s] [animation-duration:5s]" />
          <circle cx="302" cy="276" r="3.5" className="motion-safe:animate-pulse [animation-delay:3.1s] [animation-duration:5s]" />
        </g>
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">
        <span className="font-display text-[clamp(64px,19vw,128px)] font-extrabold leading-none tracking-[-0.05em] text-fg [text-shadow:0_0_42px_var(--color-bg),0_0_18px_var(--color-bg)]">{code}</span>
      </div>
    </div>
  );
}
