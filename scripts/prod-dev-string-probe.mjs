#!/usr/bin/env node
// 生产产物零 DEV 分支字符串闸。默认只认真实 apps/web/dist；--dist 仅供捕获率夹具传临时目录。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distArg = process.argv.find((arg) => arg.startsWith("--dist="));
const DIST = distArg
  ? path.resolve(distArg.slice("--dist=".length))
  : path.join(ROOT, "apps", "web", "dist");

const FORBIDDEN = [
  "dev-local",
  "DEV_AUTO_AUTH",
  "DEV_WALLET_PK",
  "VITE_DEV_AUTO_AUTH",
  "VITE_DEV_WALLET_PK",
  "[dev-wallet]",
  "sigla-dev-agent",
  "DevAutoOnboard",
];

function listFiles(directory) {
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .flatMap((entry) => {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) return listFiles(absolute);
      return entry.isFile() ? [absolute] : [];
    })
    .sort();
}

if (!fs.existsSync(DIST) || !fs.statSync(DIST).isDirectory()) {
  console.error(`❌ 找不到 production 构建产物目录：${DIST}\n请先运行 pnpm build:web。`);
  process.exit(1);
}

// 私钥形态（0x + 64 hex）扫描（SIGLA-1398 包 K3）：`VITE_DEV_WALLET_PK` 的注入只靠 NODE_ENV，变量名闸抓不到
// key 本身。已知合法常量（曲线参数 / topic / bytecode 片段）显式列在 allowlist，其余命中即红。
const KEY_SHAPE = /(?<![0-9a-fA-F])0x[0-9a-fA-F]{64}(?![0-9a-fA-F])/g;
const KEY_ALLOWLIST = new Set(
  JSON.parse(
    fs.readFileSync(path.join(ROOT, "scripts", "prod-private-key-allowlist.json"), "utf8"),
  ).allowed.map((value) => value.toLowerCase()),
);
const TEXT_FILE = /\.(?:js|mjs|cjs|html|json|css|map)$/;

const matches = [];
const needles = FORBIDDEN.map((text) => ({ text, bytes: Buffer.from(text) }));
const files = listFiles(DIST);
if (files.length === 0) {
  console.error(`❌ production 构建产物目录为空：${DIST}\n请重新运行 pnpm build:web。`);
  process.exit(1);
}

for (const file of files) {
  const content = fs.readFileSync(file);
  for (const needle of needles) {
    if (content.includes(needle.bytes)) {
      matches.push({ file: path.relative(DIST, file), text: needle.text });
    }
  }
  if (TEXT_FILE.test(file)) {
    const seen = new Set();
    for (const hit of content.toString("latin1").matchAll(KEY_SHAPE)) {
      const value = hit[0].toLowerCase();
      if (KEY_ALLOWLIST.has(value) || seen.has(value)) continue;
      seen.add(value);
      // 只打印前后各 4 位，不把疑似私钥整串写进 CI 日志。
      matches.push({
        file: path.relative(DIST, file),
        text: `私钥形态 ${value.slice(0, 6)}…${value.slice(-4)}`,
      });
    }
  }
}

if (matches.length > 0) {
  console.error("❌ production 构建产物含 DEV 分支字符串：\n");
  for (const match of matches) console.error(`  ${match.file}  命中 ${JSON.stringify(match.text)}`);
  console.error(
    "\nDEV-only 分支未被 tree-shake；请从 production 组合根移除运行时 DEV 接线。\n若命中「私钥形态」：确认是合法常量才可加进 scripts/prod-private-key-allowlist.json，否则就是泄漏。\n",
  );
  process.exit(1);
}

console.log(
  `✅ production 构建产物不含 DEV 分支字符串：扫描 ${files.length} 个文件，禁词 ${FORBIDDEN.length} 项。`,
);
