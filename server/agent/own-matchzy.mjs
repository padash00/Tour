// Свой MatchZy F16: один плагин вместо MatchZy + табло + скины + меню + окно скинов.
// Готовая сборка лежит в f16\matchzy-f16 (раскладка как в game\csgo). Есть сборка — агент ставит её, когда на серверах нет
// матчей, и убирает прежние отдельные плагины. Убрали папку — возвращает всё как было (копия в f16\backup\MatchZy-before-f16).
// Тумблеры пульта (скины, виды скинов, меню/окна) работают как раньше: части включаются в f16.json сборки.
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const LEGACY = ["plugins/F16Hud", "plugins/WeaponPaints", "plugins/MenuManagerCore", "plugins/PlayerSettings", "plugins/PMM_WeaponPaints", "shared/MenuManagerApi", "shared/PlayerSettingsApi", "shared/AnyBaseLib", "shared/CS2MenuManager"];

const readJson = (file) => {
  try {
    return JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return null;
  }
};

/** tools — помощники из skins.mjs: защита FollowCS2ServerGuidelines, виды скинов, номер аддона окон */
export function createOwnMatchzy({ f16Dir, serverDir, instances, isRunning, restart, hasMatches, log, tools, now = Date.now }) {
  const csgo = path.join(serverDir, "game", "csgo");
  const css = path.join(csgo, "addons", "counterstrikesharp");
  const plugin = path.join(css, "plugins", "MatchZy");
  const pack = path.join(f16Dir, "matchzy-f16");
  const packPlugin = path.join(pack, "addons", "counterstrikesharp", "plugins", "MatchZy");
  const backup = path.join(f16Dir, "backup", "MatchZy-before-f16");
  const mamVdf = path.join(csgo, "addons", "metamod", "multiaddonmanager.vdf");
  const mamVdfStage = path.join(f16Dir, "skins-panorama", "addons", "metamod", "multiaddonmanager.vdf");
  const menuCfg = path.join(css, "configs", "plugins", "MenuManagerCore", "MenuManagerCore.json");
  let waiting = "";
  /** установка сорвалась — не перезапускаем серверы по кругу каждую минуту */
  let retryAt = 0;

  const marker = (dir) => readJson(path.join(dir, "f16.json"));
  const legacyLeft = () => LEGACY.filter((d) => existsSync(path.join(css, d)));

  function setMenu(panorama) {
    const cfg = readJson(menuCfg);
    const want = panorama ? "PanoramaMenu" : "ButtonMenu";
    if (!cfg || cfg.DefaultMenu === want) return;
    writeFileSync(menuCfg, JSON.stringify({ ...cfg, DefaultMenu: want }, null, 2));
  }

  async function withServersStopped(why, work) {
    if (now() < retryAt) return false;
    if (hasMatches()) {
      if (waiting !== why) log(`MatchZy F16: ${why}, когда на серверах не будет матчей`);
      waiting = why;
      return false;
    }
    const running = instances.filter((i) => isRunning(i));
    for (const i of running) await restart(i, "stop");
    try {
      await work();
    } catch (e) {
      retryAt = now() + 30 * 60_000;
      throw e;
    } finally {
      // что бы ни случилось с файлами, серверы должны вернуться
      for (const i of running) await restart(i, "start");
    }
    waiting = "";
    log(`MatchZy F16: ${why} — готово (перезапущено серверов: ${running.length})`);
    return true;
  }

  /** Возвращает true, если скинами и плагинами занимается своя сборка (прежнюю логику скинов вызывать не нужно) */
  async function ensure(enabled, parts = null, menu = "text", addonId = "") {
    const want = marker(packPlugin);
    const have = marker(plugin);
    if (!want || !existsSync(path.join(packPlugin, "MatchZy.dll"))) {
      if (!have || !existsSync(path.join(backup, "MatchZy.dll"))) return !!have;
      await withServersStopped("возврат прежнего MatchZy", () => {
        for (const f of readdirSync(plugin)) if (!f.startsWith("matchzy.db")) rmSync(path.join(plugin, f), { recursive: true, force: true });
        cpSync(backup, plugin, { recursive: true });
      });
      return true;
    }
    if (enabled == null) return true; // сайт ещё не ответил
    const panorama = enabled && menu === "panorama" && /^\d+$/.test(addonId ?? "") && (existsSync(mamVdf) || existsSync(mamVdfStage));
    const on = enabled ? ["menu", "skins", ...(panorama ? ["window"] : [])] : [];
    const sameOn = have && JSON.stringify(have.on) === JSON.stringify(on);
    const ok =
      have?.build === want.build && sameOn && !legacyLeft().length && tools.guidelinesOff() === !!enabled && existsSync(mamVdf) === !!panorama &&
      (!panorama || tools.currentAddon() === addonId) && !(enabled && tools.partsDiffer(parts));
    if (ok) {
      waiting = "";
      return true;
    }
    await withServersStopped(have?.build === want.build ? "применю настройки скинов" : "поставлю новую сборку", () => {
      if (!have && !existsSync(backup)) {
        mkdirSync(backup, { recursive: true });
        cpSync(plugin, backup, { recursive: true, filter: (f) => !path.basename(f).startsWith("matchzy.db") });
      }
      // «on» держим и в самой сборке: install.ps1 после обновления CS2 кладёт её поверх
      writeFileSync(path.join(packPlugin, "f16.json"), JSON.stringify({ ...want, on }));
      const menuDb = path.join(css, "plugins", "MenuManagerCore", "menumanager.db");
      const menuDbNew = path.join(plugin, "parts", "MenuManagerCore", "menumanager.db");
      cpSync(pack, csgo, { recursive: true, force: true });
      if (existsSync(menuDb) && !existsSync(menuDbNew)) copyFileSync(menuDb, menuDbNew);
      for (const d of legacyLeft()) rmSync(path.join(css, d), { recursive: true, force: true });
      tools.syncParts(parts);
      tools.setGuidelines(!enabled);
      setMenu(panorama);
      if (panorama) {
        if (!existsSync(mamVdf)) copyFileSync(mamVdfStage, mamVdf);
        tools.setAddon(addonId);
      } else rmSync(mamVdf, { force: true });
    });
    return true;
  }

  return { ensure };
}
