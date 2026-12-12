// Эталон файлов CS2 для F16 Guard: SHA-256 ключевых файлов игры из клиентской сборки CS2 на этом ПК (её ставит и
// обновляет Steam). Перед отправкой каждый файл сверяется с подписью Valve (Get-AuthenticodeSignature) — без неё эталон
// не отправляется. Сайт сравнивает файлы игроков той же сборки с эталоном (раньше — только с большинством игроков).
// Раз в 30 минут: новая сборка (buildid в appmanifest_730.acf) — считаем и шлём POST /api/agent/cs2ref.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/** те же файлы, что сверяет Guard (server/guard/GameFiles.cs) */
export const CS2_REF_FILES = [
  "game/bin/win64/cs2.exe", "game/bin/win64/engine2.dll", "game/bin/win64/tier0.dll", "game/bin/win64/inputsystem.dll",
  "game/bin/win64/rendersystemdx11.dll", "game/bin/win64/materialsystem2.dll", "game/bin/win64/scenesystem.dll",
  "game/bin/win64/schemasystem.dll", "game/csgo/bin/win64/client.dll",
];

/** Клиент CS2 (не выделенный сервер): библиотеки Steam из libraryfolders.vdf, appmanifest_730.acf с полной установкой */
export function findCs2Client(steamDir = "C:\\Program Files (x86)\\Steam") {
  const libs = [steamDir];
  try {
    const vdf = readFileSync(path.join(steamDir, "steamapps", "libraryfolders.vdf"), "utf8");
    for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libs.push(m[1].replace(/\\\\/g, "\\"));
  } catch {}
  for (const lib of [...new Set(libs)]) {
    const manifest = path.join(lib, "steamapps", "appmanifest_730.acf");
    if (!existsSync(manifest)) continue;
    const text = readFileSync(manifest, "utf8");
    const build = /"buildid"\s+"(\d+)"/.exec(text)?.[1];
    const state = /"StateFlags"\s+"(\d+)"/.exec(text)?.[1];
    // 4 — установлена полностью и без ожидающего обновления
    if (!build || state !== "4") continue;
    const root = path.join(lib, "steamapps", "common", "Counter-Strike Global Offensive");
    if (existsSync(path.join(root, "game", "bin", "win64", "cs2.exe"))) return { root, build };
  }
  return null;
}

const sha256 = (file) =>
  new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(file).on("data", (c) => h.update(c)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
  });

/** Подпись Valve у всех файлов (одним вызовом PowerShell) */
function valveSigned(files) {
  const list = files.map((f) => `'${f.replace(/'/g, "''")}'`).join(",");
  const ps = `@(${list}) | ForEach-Object { $s = Get-AuthenticodeSignature -LiteralPath $_; "$($s.Status)|$($s.SignerCertificate.Subject)" }`;
  return new Promise((resolve) => {
    execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", ps], { timeout: 120_000, windowsHide: true }, (err, out) => {
      if (err) return resolve(false);
      const lines = String(out).trim().split(/\r?\n/);
      resolve(lines.length === files.length && lines.every((l) => l.startsWith("Valid|") && /CN=Valve Corp/i.test(l)));
    });
  });
}

/** Посчитать эталон клиентской сборки: { build, files: { "client.dll": sha } } или null (нет клиента или подписи) */
export async function computeCs2Ref(client = findCs2Client()) {
  if (!client) return null;
  const paths = CS2_REF_FILES.map((rel) => path.join(client.root, ...rel.split("/")));
  if (!paths.every((p) => existsSync(p))) return null;
  if (!(await valveSigned(paths))) return { error: "подпись Valve не сошлась — эталон не отправлен", build: client.build };
  const files = {};
  for (let i = 0; i < paths.length; i++) files[path.basename(paths[i]).toLowerCase()] = await sha256(paths[i]);
  return { build: client.build, files };
}

export function createCs2Ref({ stateDir, siteUrl, token, log }) {
  const stateFile = path.join(stateDir, "cs2ref-sent.txt");
  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const client = findCs2Client();
      if (!client) return;
      const sent = existsSync(stateFile) ? readFileSync(stateFile, "utf8").trim() : "";
      if (sent === client.build) return;
      const ref = await computeCs2Ref(client);
      if (!ref) return;
      if (ref.error) return log(`эталон CS2 ${ref.build}: ${ref.error}`);
      const res = await fetch(`${siteUrl}/api/agent/cs2ref`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify(ref), signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return log(`эталон CS2 ${ref.build}: сайт ответил ${res.status}`);
      writeFileSync(stateFile, ref.build);
      log(`эталон CS2: сборка ${ref.build} отправлена на сайт (${Object.keys(ref.files).length} файлов, подпись Valve сверена)`);
    } catch (e) {
      log(`эталон CS2: ${e?.message ?? e}`);
    } finally {
      busy = false;
    }
  }
  return { tick, start: () => { setTimeout(tick, 60_000); setInterval(tick, 30 * 60_000); } };
}
