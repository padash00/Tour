import Link from "next/link";
import { guardAiAnalyzeAction } from "@/app/actions/guard-admin";
import { ADMIN_CARD } from "@/components/admin/control";
import { ActionForm, SubmitButton } from "@/components/forms";
import { formatDateTime } from "@/lib/format";
import { VERDICT_TEXT, type AiRecord } from "@/lib/guard-ai";

export type ArtifactRow = {
  sha: string;
  kind: string;
  at: string;
  player: { id: string; nickname: string } | null;
  meta: { name?: string | null; where?: string | null; size?: number | null; signed?: boolean | null; company?: string | null; imports?: { dll: string | null; funcs: (string | null)[] }[] | null };
  ai: (AiRecord & { at: string }) | null;
};

const KIND_TEXT: Record<string, string> = {
  dll: "DLL в игре",
  mem: "открыл память игры",
  admin: "от администратора",
  driver: "драйвер",
  hash: "из списка читов",
  lab: "лабораторный образец",
};

const TONE: Record<string, string> = {
  likely_cheat: "text-danger",
  suspicious: "text-warn",
  likely_benign: "text-success",
  unknown: "text-fg-2",
};

/** Подозрительные файлы от Guard и ИИ-заключения по ним. Заключение — подсказка, решение за админом */
export function GuardArtifacts({ rows, aiReady }: { rows: ArtifactRow[]; aiReady: boolean }) {
  if (!rows.length) return <p className="text-[14px] text-fg-3">Пока нет файлов на разбор.</p>;
  return (
    <ul className="space-y-3">
      {rows.map((r) => {
        const res = r.ai?.status === "ok" ? r.ai.result : null;
        const funcs = (r.meta.imports ?? []).reduce((n, i) => n + i.funcs.length, 0);
        return (
          <li key={`${r.sha}:${r.at}`} className={`${ADMIN_CARD} space-y-2 px-4 py-3`}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="min-w-0">
                <span className="font-semibold text-fg">{r.meta.name ?? "?"}</span>
                <span className="ml-2 text-[13px] text-fg-3">
                  {KIND_TEXT[r.kind] ?? r.kind} · {r.meta.where ?? ""} · {r.meta.size ? `${Math.round(r.meta.size / 1024)} КБ` : ""} · {r.meta.signed ? "подписан" : "без подписи"}
                  {r.meta.company ? ` · ${r.meta.company}` : ""} · импорт {funcs}
                </span>
              </div>
              <span className="text-[12px] text-fg-3">
                {formatDateTime(r.at)}
                {r.player && (
                  <>
                    {" · "}
                    <Link href={`/admin/guard/${r.player.id}`} className="text-accent hover:underline">
                      {r.player.nickname}
                    </Link>
                  </>
                )}
              </span>
            </div>
            <div className="font-mono text-[11px] text-fg-3">SHA-256 {r.sha}</div>
            {res ? (
              <div className="space-y-1.5 text-[14px]">
                <div>
                  <span className={`font-semibold ${TONE[res.verdict] ?? ""}`}>ИИ: {VERDICT_TEXT[res.verdict]}</span>
                  <span className="text-fg-3"> · уверенность {Math.round(res.confidence * 100)}% · {res.category}</span>
                </div>
                <p className="text-fg-2">{res.summary}</p>
                {res.anomalies.length > 0 && (
                  <ul className="list-disc space-y-0.5 pl-5 text-[13px] text-fg-2">
                    {res.anomalies.map((a, i) => (
                      <li key={i}>
                        <span className={a.severity === "high" ? "text-danger" : a.severity === "medium" ? "text-warn" : ""}>{a.title}</span> — {a.detail}
                      </li>
                    ))}
                  </ul>
                )}
                {res.recommendations.length > 0 && <p className="text-[13px] text-fg-3">Проверить: {res.recommendations.join("; ")}</p>}
                <p className="text-[12px] text-fg-3">
                  {r.ai!.model} · {formatDateTime(r.ai!.at)} · {r.ai!.by}
                  {r.ai!.usage ? ` · ${r.ai!.usage.input}+${r.ai!.usage.output} токенов · $${r.ai!.cost_usd.toFixed(4)}` : ""} · это подсказка, не доказательство
                </p>
              </div>
            ) : r.ai && r.ai.status !== "ok" ? (
              <p className="text-[13px] text-warn">Разбор не удался: {r.ai.error}</p>
            ) : null}
            {aiReady && (
              <ActionForm action={guardAiAnalyzeAction} inline>
                <input type="hidden" name="sha" value={r.sha} />
                {res && <input type="hidden" name="force" value="1" />}
                <SubmitButton size="sm" variant={res ? "ghost" : "secondary"} pendingText="ИИ разбирает… до минуты">
                  {res ? "Разобрать ещё раз" : "Анализировать через AI"}
                </SubmitButton>
              </ActionForm>
            )}
          </li>
        );
      })}
    </ul>
  );
}
