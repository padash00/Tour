// Клипы Allstar за последние сутки и их состояние; для упавших — текст ошибки.
// Ключ берётся из .env.local (ALLSTAR_API_KEY) и нигде не печатается.
//   node scripts/allstar-check.mjs
import { readFileSync } from "node:fs";

const env = Object.fromEntries(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8")
    .split(/\r?\n/)
    .map((l) => /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l))
    .filter(Boolean)
    .map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")]),
);
const key = env.ALLSTAR_API_KEY;
if (!key) {
  console.log("В .env.local нет строки ALLSTAR_API_KEY=…");
  process.exit(1);
}
const get = async (path) => {
  const res = await fetch(`https://prt.allstar.gg${path}`, { headers: { "X-Api-Key": key } });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {}
  return { status: res.status, body, text: text.slice(0, 300) };
};

const list = await get("/cs/clips?age=24h&limit=100&onDemand=1");
if (list.status !== 200) {
  console.log(`Список клипов: HTTP ${list.status} ${list.text}`);
  process.exit(1);
}
const clips = list.body?.data?.clips ?? [];
console.log(`Клипов за сутки: ${clips.length}`);
for (const c of clips) {
  console.log(`${c._id} | ${c.status}${c.onDemand ? " (по запросу)" : ""} | ${c.clipTitle ?? "без названия"} | ${c.clipLength ?? "?"} с | ${c.createdDate ?? ""}`);
  console.log(`  плеер: ${c.clipUrl}`);
  if (c.status === "Error" && c.requestId) {
    const s = await get(`/cs/clip/status?clip_identifier=${c.requestId}`);
    console.log(`  ошибка: ${s.body?.message ?? s.text}`);
  }
}
