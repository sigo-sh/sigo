#!/usr/bin/env node
/**
 * `pnpm react-doctor` 入口：固定 `--no-telemetry`，并在增量 scope 下补默认基准。
 *
 * react-doctor 不传 `--base` 时自动探测成 main，而 main 长期落后 develop 数百提交，
 * `--scope changed` 会把 develop 上全部存量当「新问题」报出、退出码恒 1，闸形同失效。
 * 这里与 `pnpm check`（scripts/check.mjs 的 localBase）同口径：基准 = HEAD 与 origin/develop 的分叉点，
 * 即推上 develop 后 CI react-doctor job 会当作增量的全部提交（ADR-0308 §4；CI 侧见 scripts/ci-react-doctor.mjs）。
 * 不再跟随 @{u}：功能 / 集成分支不触发 CI，只看「未推部分」会漏掉已推但还没进 develop 的提交。
 * 工作区有未提交改动时（改到一半、收尾前自查），基准改为 HEAD：只报这次改动引入的问题，
 * 不把同一条长功能分支上前几张票的存量算进来。显式传了 `--base` 则原样透传。
 *
 * react-doctor 的增量 scope 只看 git diff，看不到未跟踪的新文件。这里在扫描期间把未跟踪文件临时标成
 * intent-to-add，扫完（含被中断）一律撤回，退出后它们仍是未跟踪——不留 `git add -N` 残余
 * （残余会让 lint-staged 报 not uptodate、拆不开提交）。
 */
import { execFileSync, spawnSync } from "node:child_process";

import { localBase } from "./check.mjs";

const args = process.argv.slice(2);
const INCREMENTAL_SCOPES = new Set(["changed", "files", "lines"]);

function scopeOf(argv) {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--scope") return argv[i + 1];
    if (arg.startsWith("--scope=")) return arg.slice("--scope=".length);
  }
  return undefined;
}

function git(...gitArgs) {
  return execFileSync("git", gitArgs, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

/** 只取会被扫描的源码（别把未 ignore 的 .wrangler 状态之类也标进索引）。 */
function untrackedFiles() {
  const out = git("ls-files", "--others", "--exclude-standard", "-z");
  return out === "" ? [] : out.split("\0").filter((file) => /\.(?:[cm]?[jt]sx?)$/.test(file));
}

const incremental = INCREMENTAL_SCOPES.has(scopeOf(args));
const hasBase = args.some((arg) => arg === "--base" || arg.startsWith("--base="));
const untracked = incremental ? untrackedFiles() : [];
const finalArgs = ["--no-telemetry", ...args];
if (incremental && !hasBase) {
  const dirty = untracked.length > 0 || git("status", "--porcelain", "--untracked-files=no") !== "";
  const base = dirty ? git("rev-parse", "HEAD") : localBase();
  console.error(
    dirty
      ? `[react-doctor] --base HEAD（${base.slice(0, 9)}，工作区有未提交改动：只看这次改动）`
      : `[react-doctor] --base ${base}（HEAD 与 origin/develop 的分叉点）`,
  );
  finalArgs.push("--base", base);
}

function releaseUntracked() {
  if (untracked.length === 0) return;
  // 只撤这批路径的 intent-to-add 索引项；工作区文件不动。
  execFileSync("git", ["rm", "--cached", "--quiet", "--", ...untracked], { stdio: "ignore" });
  untracked.length = 0;
}

if (untracked.length > 0) {
  execFileSync("git", ["add", "--intent-to-add", "--", ...untracked], { stdio: "ignore" });
  console.error(`[react-doctor] 未跟踪文件 ${untracked.length} 个临时纳入扫描（扫完撤回）`);
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
    process.on(signal, () => {
      releaseUntracked();
      process.exit(130);
    });
}

let status = 1;
try {
  status = spawnSync("react-doctor", finalArgs, { stdio: "inherit" }).status ?? 1;
} finally {
  releaseUntracked();
}
process.exit(status);
