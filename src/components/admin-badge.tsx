import { ShieldCheck } from "lucide-react";
import { cn } from "@/components/ds";

/** Отметка администратора рядом с ником: плашка «Админ» или один щит там, где тесно */
export function AdminBadge({ compact, className }: { compact?: boolean; className?: string }) {
  if (compact) return <ShieldCheck className={cn("size-3.5 shrink-0 text-admin", className)} aria-label="Администратор F16" />;
  return (
    <span className={cn("inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full bg-admin px-1.5 text-[10px] font-extrabold uppercase tracking-[0.06em] text-admin-ink", className)} title="Администратор F16">
      <ShieldCheck className="size-3" aria-hidden />
      Админ
    </span>
  );
}
