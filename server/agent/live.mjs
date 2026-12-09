// 2D-трансляция: MatchZy шлёт поток матча строками JSON по UDP на 127.0.0.1:27098 (F16/LiveRadar.cs),
// агент раз в секунду отправляет накопленное пачкой на сайт (/api/agent/live). Сайт недоступен — пачка теряется:
// трансляция необязательна, копить её не нужно. На игру не влияет: UDP на этом же ПК, отправка — раз в секунду.
import dgram from "node:dgram";
import zlib from "node:zlib";

const PORT = 27098;
const MAX = 5000; // больше за секунду не бывает (7 серверов × ~20 сообщений); сверх — отбрасываем

export function createLiveRelay({ siteUrl, token, log }) {
  let batch = [];
  let failed = false;
  const sock = dgram.createSocket("udp4");
  sock.on("message", (buf) => {
    if (batch.length >= MAX) return;
    try {
      batch.push(JSON.parse(buf.toString("utf8")));
    } catch {
      // битая строка — пропускаем
    }
  });
  sock.on("error", (e) => log(`2D-трансляция: ${e.message}`));
  sock.bind(PORT, "127.0.0.1");
  const timer = setInterval(async () => {
    if (!batch.length) return;
    const list = batch;
    batch = [];
    try {
      const res = await fetch(`${siteUrl}/api/agent/live`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/gzip" },
        body: zlib.gzipSync(JSON.stringify(list)),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (failed) log("2D-трансляция: связь с сайтом восстановлена");
      failed = false;
    } catch (e) {
      if (!failed) log(`2D-трансляция: сайт не принял поток (${e.message})`);
      failed = true;
    }
  }, 1000);
  timer.unref?.();
  return { close: () => { clearInterval(timer); sock.close(); } };
}
