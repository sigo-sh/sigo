// ci-io.mjs — CI 脚本共用的小块 IO（ADR-0308，SIGLA-2499）。
//
//   writeOutput(key, value)          写 GitHub Actions 的 step output（GITHUB_OUTPUT 存在才写；本地是空操作）
//   affectedPackages(base, options)  `turbo ls --filter=...[base]` 选出的 affected 包名
//   parseTurboLs(raw)                上一条的纯解析段（红绿环在 scripts/ci-plan-fixtures.mjs）
//
// 使用方：scripts/ci-plan.mjs（CI build job 判 mobile）、scripts/check.mjs（本地同一判定）、
// scripts/deploy-advance.mjs（plan 的 action 输出）。
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

/** 写 step output；不在 Actions 里（无 GITHUB_OUTPUT）时什么都不做。 */
export function writeOutput(key, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

/**
 * 解析 `turbo ls --output=json`：turbo 可能在 JSON 前先打横幅 / 警告，从第一个 `{` 起解析。
 * 不是 JSON 即抛错——宁可红，不把坏输出当成「0 个包受影响」静默放过。
 * @param {string} raw
 * @returns {string[]}
 */
export function parseTurboLs(raw) {
  const start = raw.indexOf("{");
  if (start < 0) throw new Error(`turbo ls 输出里没有 JSON：${raw.slice(0, 200)}`);
  return JSON.parse(raw.slice(start)).packages.items.map((item) => item.name);
}

/**
 * affected 包名（含依赖它们的下游，`...[base]`）。
 * @param {string} base
 * @param {{ cwd?: string }} [options]
 */
export function affectedPackages(base, { cwd } = {}) {
  const raw = execFileSync(
    "pnpm",
    ["exec", "turbo", "ls", `--filter=...[${base}]`, "--output=json"],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] },
  );
  return parseTurboLs(raw);
}
