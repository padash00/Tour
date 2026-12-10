// Подпись выпуска F16 Guard: ECDSA P-256 над «версия|SHA-256 файла» закрытым ключом, который лежит только на ПК
// выпускающего (%USERPROFILE%\.f16guard\release-key.pem — не в репозитории и не на сайте). Guard ставит обновление,
// только если подпись сходится с ключом, зашитым в него: взлом сайта не даёт раздать игрокам чужую программу.
// Запуск: node scripts/guard-sign.mjs (из scripts/guard-release.ps1)
import { createHash, createPrivateKey, sign } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const keyFile = path.join(process.env.USERPROFILE ?? "", ".f16guard", "release-key.pem");
if (!existsSync(keyFile)) {
  console.error(`нет ключа подписи: ${keyFile}`);
  process.exit(1);
}
const exe = readFileSync(path.join(root, "public", "guard", "F16Guard.exe"));
const version = readFileSync(path.join(root, "public", "guard", "version.txt"), "utf8").trim();
const sha = createHash("sha256").update(exe).digest("hex");
const sig = sign("sha256", Buffer.from(`${version}|${sha}`), { key: createPrivateKey(readFileSync(keyFile)), dsaEncoding: "ieee-p1363" }).toString("base64");
writeFileSync(path.join(root, "public", "guard", "version.sig"), sig);
console.log(`подписано: ${version} ${sha.slice(0, 12)}…`);
