#!/usr/bin/env node
// 产物落盘后的 source map 上传（ADR-0317；SIG-58 偏差 3 → SIG-45 review #6）。web 与桌面渲染层共用。
//
//   node scripts/sentry-sourcemaps.mjs <sigla-web|sigla-desktop> <产物目录> [清 .map 的根目录]
//
// 不用 `@sentry/vite-plugin`：它在 `generateBundle` 暂存 chunk 与 map，之后 chunk 还会被改写（桌面实测 AppRoot chunk
// 比落盘的大 435 字节），Sentry 拿旧 map 还原出错位的栈。改为在**最终落盘**的产物上：
//   1. `sentry-cli sourcemaps inject`：往 chunk 与 map 写同一个 debug id（按 debug id 匹配，与 release 名无关）；
//   2. `sentry-cli sourcemaps upload`：传 chunk + map；
//   3. 删掉全部 `.map`——发布产物里永远没有 map（vite 出的是 `hidden` map，产物不带 sourceMappingURL 注释）。
// `SENTRY_AUTH_TOKEN` + `SENTRY_ORG` 缺任一 = 跳过（vite.config 此时也不出 map）；mainnet 缺凭据由 vite.config 的
// fail-closed 闸先拦下。
import { spawnSync } from "node:child_process";
import { readdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** 目录下全部 `.map` 文件（递归）。 */
export function sourceMapFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".map"))
    .map((entry) => join(entry.parentPath, entry.name));
}

/**
 * 要跑的 sentry-cli 参数（纯函数，供单测）。凭据不全返回 null。
 * @param {{ project: string, dir: string, env: Record<string, string | undefined> }} input
 * @returns {string[][] | null}
 */
export function sentryCliSteps({ project, dir, env }) {
  if (!env.SENTRY_AUTH_TOKEN || !env.SENTRY_ORG) return null;
  return [
    ["sourcemaps", "inject", dir],
    ["sourcemaps", "upload", "--org", env.SENTRY_ORG, "--project", project, dir],
  ];
}

/**
 * 注入 debug id → 上传 → 删 map。凭据不全时只删 map（防御：不让 map 漏进产物）。
 * @param {{ project: string, dir: string, cleanRoot?: string, env?: Record<string, string | undefined> }} input
 */
export function uploadSourceMaps({ project, dir, cleanRoot = dir, env = process.env }) {
  const steps = sentryCliSteps({ project, dir, env });
  for (const args of steps ?? []) {
    const run = spawnSync("pnpm", ["exec", "sentry-cli", ...args], {
      cwd: webRoot,
      env: { ...env, SENTRY_PROJECT: project },
      stdio: "inherit",
    });
    if (run.status !== 0)
      throw new Error(`[sentry-sourcemaps] sentry-cli ${args[0]} ${args[1]} 失败`);
  }
  for (const file of sourceMapFiles(cleanRoot)) rmSync(file);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [project, dir, cleanRoot] = process.argv.slice(2);
  if (!project || !dir) {
    console.error(
      "用法：node scripts/sentry-sourcemaps.mjs <sigla-web|sigla-desktop> <产物目录> [清 .map 的根目录]",
    );
    process.exit(1);
  }
  uploadSourceMaps({
    project,
    dir: resolve(webRoot, dir),
    cleanRoot: resolve(webRoot, cleanRoot ?? dir),
  });
}
