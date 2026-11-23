#!/usr/bin/env node
// `pnpm -F web build:desktop`：给桌面壳（apps/desktop，ADR-0210 §2）出渲染产物到 `dist-desktop/`。
//
// `VITE_SIGLA_SHELL=desktop` 让 vite.config 走桌面构建目标：组合根挑桌面平台适配器、不预渲染任何页面
// （无 landing / 交易页 SEO 资产）、产物落 `dist-desktop-build/` 不碰 web 的 `dist/`。本脚本再把 client 产物
// 整理成 apps/desktop 认的那份契约——**`dist-desktop/` 根 `index.html` = SPA 壳**（`WEB_DESKTOP_BUILD_DIR`
// 与 electron-builder `extraResources` 都认它），根下 `DESKTOP_CSP_FILE` = 协议处理器 enforce 的 CSP
// （与 web `_headers` 同源生成，ADR-0210 §4）。不跑 cf-postbuild、不带 `worker.ts`：那两样只服务 CF 部署。
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  buildContentSecurityPolicy,
  chartingLibraryInlineScriptHashes,
  DESKTOP_CSP_FILE,
  htmlDocuments,
  inlineScriptHashes,
} from "./content-security-policy.mjs";
import { uploadSourceMaps } from "./sentry-sourcemaps.mjs";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const buildDir = join(webRoot, "dist-desktop-build");
const out = join(webRoot, "dist-desktop");

// 第一版只发 testnet App（ADR-0210 §8）；显式给值时以调用方为准。
const env = {
  ...process.env,
  NODE_ENV: "production",
  NETWORK: process.env.NETWORK ?? "testnet",
  SIGLA_PUBLIC_API_BASE_URL:
    process.env.SIGLA_PUBLIC_API_BASE_URL ?? "https://api.testnet.sigla.pro",
  VITE_SIGLA_SHELL: "desktop",
};

rmSync(buildDir, { recursive: true, force: true });
const build = spawnSync("pnpm", ["exec", "vite", "build"], { cwd: webRoot, env, stdio: "inherit" });
if (build.status !== 0) process.exit(build.status ?? 1);

const client = join(buildDir, "client");
// 渲染层 source map：落盘后注入 debug id 并传到 `sigla-desktop`（与 web 同一脚本，见 sentry-sourcemaps.mjs）
uploadSourceMaps({ project: "sigla-desktop", dir: client, env });
const shell = join(client, "_shell.html");
if (!existsSync(shell)) throw new Error(`[build-desktop] 缺 ${shell}：TanStack Start SPA 壳没产出`);

rmSync(out, { recursive: true, force: true });
// `.map` 一律不进 dist-desktop（electron-builder `files` 另有 `!**/*.map` 兜底）。
cpSync(client, out, { recursive: true, filter: (source) => !source.endsWith(".map") });
renameSync(join(out, "_shell.html"), join(out, "index.html"));
// public/ 里只服务公网站点的文件（爬虫 / 分享卡片）对 `app://` 无意义，不打进安装包。
for (const name of readdirSync(out)) {
  if (/^(sitemap.*\.xml|robots\.txt|og-image.*\.png)$/.test(name)) rmSync(join(out, name));
}

const policy = buildContentSecurityPolicy({
  shell: "desktop",
  network: env.NETWORK === "mainnet" ? "mainnet" : "testnet",
  apiBaseUrl: env.SIGLA_PUBLIC_API_BASE_URL,
  scriptHashes: [
    ...inlineScriptHashes(htmlDocuments(out).map((file) => readFileSync(file, "utf8"))),
    ...chartingLibraryInlineScriptHashes(out),
  ],
});
writeFileSync(join(out, DESKTOP_CSP_FILE), `${policy}\n`);

rmSync(buildDir, { recursive: true, force: true });
console.log(`[build-desktop] ${out}（index.html = SPA 壳）`);
