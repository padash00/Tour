// Лабораторная проверка F16 Guard AI Engine (п. 16 ТЗ): наши собственные образцы → описание (F16Guard.exe --describe) →
// разбор в OpenAI. Образцы попадают в пульт «Античит → Файлы» с пометкой «лабораторный образец», без игрока.
// Запуск: node --env-file=.env.local --conditions=react-server --import=tsx scripts/guard-ai-lab.mts <папка с describe-*.json>
// Нужен OPENAI_API_KEY в .env.local. Расход идёт в общий лимит ($20 в месяц, $30 всего).
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { aiSpend, runAnalysis, sanitizeMeta, storeArtifact } from "../src/lib/guard-ai";

const dir = process.argv[2];
if (!dir) throw new Error("укажите папку с описаниями");
if (!process.env.OPENAI_API_KEY) throw new Error("нет OPENAI_API_KEY в .env.local");
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  const a = JSON.parse(readFileSync(path.join(dir, f), "utf8")) as { sha: string; kind: string; meta: unknown };
  await storeArtifact({ ...a, kind: "lab" }, null, null);
  const meta = sanitizeMeta(a.meta)!;
  const t = Date.now();
  const r = await runAnalysis(a.sha, "lab", meta, "лаборатория");
  console.log(`\n=== ${meta.name} (${f}) — ${r.status} за ${((Date.now() - t) / 1000).toFixed(1)} с, $${r.cost_usd.toFixed(4)}`);
  if (r.usage) console.log(`токены: вход ${r.usage.input} (кэш ${r.usage.cached}), выход ${r.usage.output} (рассуждение ${r.usage.reasoning})`);
  if (r.result) console.log(JSON.stringify(r.result, null, 2));
  else console.log(r.error);
}
console.log("\nрасход:", await aiSpend());
