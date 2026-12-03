import { Crown } from "lucide-react";
import { cn } from "@/components/ds";

/** Отметка подписчика рядом с ником: плашка PLUS или одна корона там, где тесно */
export function PlusBadge({ compact, className }: { compact?: boolean; className?: string }) {
  if (compact) return <Crown className={cn("size-3.5 shrink-0 text-premium", className)} aria-label="Подписка F16" />;
  return (
    <span className={cn("inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full border border-premium bg-premium/[0.14] px-1.5 text-[10px] font-extrabold uppercase tracking-[0.06em] text-premium", className)} title="Подписка F16">
      <Crown className="size-3" aria-hidden />
      Plus
    </span>
  );
}
