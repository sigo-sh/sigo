#!/usr/bin/env node
// check.mjs — `pnpm check`：本地跑一遍 CI 清单（ADR-0308 §2，SIGLA-2507）。
//
//   pnpm check                     全部 job（gates / typecheck / lint / test / build / react-doctor / contract-compat / fixtures）
//   pnpm check --only gates,lint   只跑点名的 job
//   pnpm check --base <ref>        affected 基准（默认 HEAD 与 origin/develop 的 merge-base）
//   pnpm check --full              typecheck / lint / test 不按 affected 收窄、不按路径省 job，与 CI 同口径全量
//   node scripts/check.mjs --self-test   编排逻辑红绿环（进 CI fixtures job，自动发现）
//
// 不强制：本地钩子只做不可逆检查（pre-commit 防泄密 + lint-staged / pre-push 防泄密 + Node 版本），
// 质量门在 CI（.github/workflows/ci.yml，判官是 `ci-ok`）。这里是「推之前想先知道 CI 会不会红」的自查入口。
//
// 与 ci.yml 同一批脚本、同一条命令，差别只在：
//   - 基准：CI push develop 用上一个 ci-ok 绿的提交（scripts/ci-plan.mjs），本地没有 run 历史，用与
//     origin/develop 的分叉点 = 这次推上去会被 CI 当作增量的全部提交。react-doctor 只看已提交（同 CI 的
//     `BASE...HEAD`），改到一半自查用 `pnpm react-doctor --scope changed`。
//   - 🔸 typecheck / lint / test 本地默认只跑 affected 包（`--filter=...[基准]`），`--full` 恢复与 CI 同口径
//     全量；CI 不变，仍全量 + 远程缓存（SIG-95）。理由（SIG-35 复盘，实测见该提交正文）：CI 全量靠远程缓存
//     回放未改动的包，本地回放不了的恰是最重的那批——web / mobile / server / bot 的 test 键含本机才有的
//     `.env.local` / `.dev.vars`，永远 miss；develop 尖端的 CI 还没跑完时 typecheck / lint 也 miss。于是每次
//     本地全套都把与本分支无关的大包真跑一遍（高负载下一张票 ~70–90 分钟）。affected 之外的包本分支没碰，
//     它们的红只可能来自 develop 本身，归 develop 上的 CI 与专职修复 agent（ADR-0308 §10）。
//     `...[基准]` 只认「文件落在哪个包目录」，看不见 turbo.json 用 `$TURBO_ROOT$/` 声明的包外输入，补两条
//     （narrowTurboTask）：命中根 turbo.json 该任务的根输入（lockfile / tsconfig / eslint.config…）或改了
//     turbo.json 本身 → 退回全量；命中某包 turbo.json 覆盖里的根输入（如 compiler-coverage 读 apps/web）
//     → 把该包及其下游加进过滤。
//   - 并发：本机核多，typecheck / lint 用 --concurrency=3（CI 单 runner 5G 只能 1）。test 照 CI 包级串行。
//   - 按路径触发的 job（workers / key-vault-rust）不在这里跑，见结尾提示。
//   - turbo 远程缓存：存在 ~/.sigla/ci/turbo.env 就自动加载（docs/agents/ci-runner.md「turbo 远程缓存」），
//     不存在静默走本地缓存。shell 里已导出的同名变量优先。
//     🔒 本地对远程缓存只读（TURBO_CACHE=local:rw,remote:r，强制、不让 shell 覆盖）：turbo 的哈希不含 OS，
//     本机 macOS 跑出的结果若写进远程，会被 Linux CI 当命中回放（假绿 / 假红）。写远程只归 CI。
//
//   - 🔸 本地按改动路径省 job（`--full` 不省）：没碰闸脚本 / 工具链（TOOLING_PATHS）时，闸自身的红绿环省掉；
//     web / mobile 都不在 affected 里时 build 省掉、fixtures 整个省掉，否则 fixtures 只跑内容闸（i18n 等）。
//   - job 并发跑，先后见 JOB_AFTER（turbo 三件套一条线；读写源码树的 fixtures 最后独占）。每个 job 的完整输出写
//     node_modules/.cache/sigla-check/<时间>/<job>.log，终端只打进度、汇总（含每步耗时）与红 job 的尾部输出。
//
// 任一红 → 退出 1。
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { BUILD_WEB_ENV, buildWebEnv } from "./build-web-ci.mjs";
import { toCheckRecord, writeCheckRecord } from "./check-record.mjs";
import { affectedPackages } from "./ci-io.mjs";
import { needsMobileExport } from "./ci-plan.mjs";

export const JOBS = [
  "gates",
  "typecheck",
  "lint",
  "test",
  "build",
  "react-doctor",
  "contract-compat",
  "fixtures",
];

/**
 * 解析 turbo.env（KEY=VALUE 行；# 注释、空行、`export ` 前缀、成对引号）。
 * @param {string} text
 * @returns {Record<string, string>}
 */
export function parseEnvFile(text) {
  const env = {};
  for (const raw of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(raw);
    if (!match) continue;
    let value = match[2].trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    env[match[1]] = value;
  }
  return env;
}

/** 本地 turbo 的缓存读写：本机缓存照常读写，远程只读（写远程只归 CI 的 Linux runner）。 */
export const LOCAL_TURBO_CACHE = "local:rw,remote:r";

/**
 * 给本地子进程的环境套上只读远程缓存；shell 里已设的 TURBO_CACHE 也被覆盖（防误把 remote:w 带进来）。
 * @param {Record<string, string | undefined>} env
 */
export function withLocalTurboCache(env) {
  return { ...env, TURBO_CACHE: LOCAL_TURBO_CACHE };
}

const step = (label, cmd, args, env) => ({ label, cmd, args, ...(env ? { env } : {}) });

const TURBO_ROOT_PREFIX = "$TURBO_ROOT$/";

/** 任务 inputs 里用 `$TURBO_ROOT$/` 声明的包外输入（去前缀后的仓库根相对 glob）。 */
function rootGlobs(taskConfig) {
  return (taskConfig?.inputs ?? [])
    .filter((input) => input.startsWith(TURBO_ROOT_PREFIX))
    .map((input) => input.slice(TURBO_ROOT_PREFIX.length));
}

/**
 * 本地 turbo 任务按 affected 收窄（见头注释 🔸）。`...[base]` 只按「文件落在哪个包目录」判 affected，
 * 这里补上 turbo.json 声明的包外输入。
 * @param {{
 *   task: string,
 *   base: string,
 *   changed: string[],
 *   rootConfig: { tasks?: Record<string, { inputs?: string[] }> },
 *   packageConfigs: { name: string, config: { tasks?: Record<string, { inputs?: string[] }> } }[],
 * }} input changed = 相对基准改动的文件（仓库根相对路径，含未提交 / 未跟踪）
 * @returns {{ full: true, reason: string } | { full: false, filters: string[] }}
 */
export function narrowTurboTask({ task, base, changed, rootConfig, packageConfigs }) {
  if (changed.includes("turbo.json"))
    return { full: true, reason: "改了 turbo.json（任务定义本身）" };

  const hit = (globs) => changed.find((file) => globs.some((glob) => path.matchesGlob(file, glob)));
  const globalHit = hit(rootGlobs(rootConfig.tasks?.[task]));
  if (globalHit) return { full: true, reason: `改了 ${task} 的根层输入 ${globalHit}` };

  const scoped = [
    // 根 turbo.json 里的 `<包>#<任务>` 专属配置
    ...Object.entries(rootConfig.tasks ?? {})
      .filter(([key]) => key.endsWith(`#${task}`))
      .map(([key, config]) => ({ name: key.slice(0, -`#${task}`.length), config })),
    // 包内 turbo.json 覆盖（数组不继承根配置，SIG-95）
    ...packageConfigs.map(({ name, config }) => ({ name, config: config.tasks?.[task] })),
  ];
  const extra = [
    ...new Set(scoped.filter(({ config }) => hit(rootGlobs(config))).map(({ name }) => name)),
  ].sort();
  return {
    full: false,
    filters: [`--filter=...[${base}]`, ...extra.map((name) => `--filter=...${name}`)],
  };
}

/**
 * 闸脚本 / 工具链所在路径：改到这些 → 本地不按路径省 job（闸自身的红绿环、build、fixtures 全跑）。
 * 前缀匹配仓库根相对路径；`/` 结尾 = 目录。
 */
export const TOOLING_PATHS = [
  "scripts/",
  "tooling/",
  ".github/",
  ".husky/",
  "patches/",
  "apps/web/scripts/",
  "apps/mobile/scripts/",
  "turbo.json",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "eslint.config.mjs",
  "lint-staged.config.mjs",
  "tsconfig.json",
  "tsconfig.base.json",
];

/** 改动里有没有闸脚本 / 工具链。 */
export function touchesTooling(changed) {
  return changed.some((file) =>
    TOOLING_PATHS.some((prefix) =>
      prefix.endsWith("/") ? file.startsWith(prefix) : file === prefix,
    ),
  );
}

/** 整个 job 省掉：带理由的空步骤表（planChecks 收成 `skipped`）。 */
const skip = (reason) => Object.assign([], { skipped: reason });

/**
 * 编排：返回要跑的 job 列表，每个 job 是一串步骤 { label, cmd, args, env? }。
 * 命令逐条照 .github/workflows/ci.yml 对应 job 的 `run:`；改 ci.yml 时同步这里（红绿环钉住入口清单）。
 * narrow(task) 给出该 turbo 任务的 affected 收窄；`--full` 时传 null（不收窄）。惰性调用，没点名的 job 不算。
 * relevance：本地按改动路径省掉与本次无关的 job / 步骤（见 {@link TOOLING_PATHS}）；null = 不省（`--full`，同 CI）。
 * @param {{
 *   base: string,
 *   only?: string[],
 *   mobileAffected: () => boolean,
 *   narrow: ((task: string) => ReturnType<typeof narrowTurboTask>) | null,
 *   relevance?: { tooling: boolean, ui: () => boolean } | null,
 * }} input
 */
export function planChecks({ base, only, mobileAffected, narrow, relevance = null }) {
  const wanted = only ?? JOBS;
  const unknown = wanted.filter((name) => !JOBS.includes(name));
  if (unknown.length > 0)
    throw new Error(`未知 job：${unknown.join(", ")}（可选：${JOBS.join(", ")}）`);
  // 闸自身的红绿环：只在碰了闸脚本 / 工具链时才有意义
  const rings = (steps) => (relevance && !relevance.tooling ? [] : steps);

  const build = () => {
    if (relevance && !relevance.tooling && !relevance.ui())
      return skip("web / mobile 都不在 affected 里，也没碰工具链");
    const steps = [
      // 构建变量单一来源：与 ci.yml build job 调同一条命令（scripts/build-web-ci.mjs）
      step("build:web", "node", ["scripts/build-web-ci.mjs"]),
      step("build:prod-dev-strings", "pnpm", ["build:prod-dev-strings"]),
      // 交易首屏 gzip 预算 + bot 线程模块不进首屏（ADR-0331 §6），读上一步产出的 manifest / bundle-stats
      step("arch:bundle-budget", "node", ["scripts/arch-bundle-budget.mjs"]),
    ];
    // ci.yml 每轮走 turbo 缓存；本机 mobile 有 .env.local（键与 CI 不同、命中不了远程），先按 affected 省掉无关 export。
    if (mobileAffected())
      steps.push(
        step(
          "expo export --platform ios",
          "pnpm",
          ["turbo", "run", "export:ios", "--filter=mobile"],
          {
            EXPO_PUBLIC_HL_NETWORK: "testnet",
          },
        ),
      );
    return steps;
  };

  // typecheck / lint / test 的 turbo 步：默认 affected 收窄，--full 或命中根层输入时全量
  const turboStep = (task, flags) => {
    const scope = narrow ? narrow(task) : { full: true, reason: "--full" };
    return step(
      `turbo run ${task}（${scope.full ? `全量：${scope.reason}` : "affected"}）`,
      "pnpm",
      ["turbo", "run", task, ...flags, ...(scope.full ? [] : scope.filters)],
    );
  };

  const define = {
    gates: () => [
      step("秒级闸", "sh", ["scripts/ci-gates.sh"]),
      ...rings([step("ci-ok 汇总闸红绿环", "node", ["scripts/ci-ok-fixtures.mjs"])]),
      step("tsconfig 覆盖审计 + workspace task 一致性", "node", ["scripts/typecheck.mjs"]),
      ...rings([
        step("turbo 缓存键审计红绿环", "node", ["scripts/turbo-cache-audit-fixtures.mjs"]),
      ]),
      step("turbo 缓存键审计 test", "node", ["scripts/turbo-cache-audit.mjs", "test"]),
      step("turbo 缓存键审计 check-types", "node", [
        "scripts/turbo-cache-audit.mjs",
        "check-types",
      ]),
      step("turbo 缓存键审计 lint", "node", ["scripts/turbo-cache-audit.mjs", "lint"]),
      step("turbo 缓存键审计 i18n:check", "node", ["scripts/turbo-cache-audit.mjs", "i18n:check"]),
      step("turbo 缓存键审计 export:ios", "node", ["scripts/turbo-cache-audit.mjs", "export:ios"]),
      ...rings([step("CI 判定逻辑红绿环", "node", ["scripts/ci-plan-fixtures.mjs"])]),
    ],
    typecheck: () => [turboStep("check-types", ["--concurrency=3", "--continue"])],
    lint: () => [turboStep("lint", ["--concurrency=3", "--continue"])],
    // CI 全量（SIG-95）；本地默认 affected，--full 同 CI
    test: () => [turboStep("test", ["--concurrency=1"])],
    build,
    "react-doctor": () => [
      step("react-doctor（增量）", "node", ["scripts/ci-react-doctor.mjs"], { BASE: base }),
    ],
    // 本提交的契约对线上 testnet 版本跑兼容（ADR-0319 §5，SIG-79）；CI 里 PR 到 main 比 mainnet，本地恒比 testnet。
    // 需要 `gh auth login`（读 GitHub Deployments）。
    "contract-compat": () => [
      step("契约兼容（对线上 testnet 版本）", "node", [
        "scripts/release/contract-compat.mjs",
        "--network",
        "testnet",
      ]),
    ],
    fixtures: () => {
      if (!relevance || relevance.tooling)
        return [step("闸的红绿环", "node", ["scripts/ci-fixtures.mjs"])];
      if (relevance.ui())
        return [
          step("内容闸（没碰闸脚本，红绿环省掉）", "node", [
            "scripts/ci-fixtures.mjs",
            "--extra-only",
          ]),
        ];
      return skip("没碰闸脚本，web / mobile 也不在 affected 里");
    },
  };

  return JOBS.filter((name) => wanted.includes(name)).map((name) => {
    const steps = define[name]();
    return steps.skipped ? { name, steps: [], skipped: steps.skipped } : { name, steps };
  });
}

// ── CLI（IO 段）─────────────────────────────────────────────────────────

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TURBO_ENV_FILE = path.join(homedir(), ".sigla", "ci", "turbo.env");

function gitOut(...args) {
  return execFileSync("git", args, {
    cwd: REPO_ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/** 本地 affected 基准：显式 --base 优先，否则 HEAD 与 origin/develop 的分叉点。 */
export function localBase(explicit) {
  if (explicit) return gitOut("rev-parse", "--verify", `${explicit}^{commit}`);
  return gitOut("merge-base", "HEAD", "origin/develop");
}

/** 加载 turbo 远程缓存凭据；返回加载了的变量名（不打印值）。 */
function loadTurboEnv() {
  if (!existsSync(TURBO_ENV_FILE)) return [];
  const loaded = [];
  for (const [key, value] of Object.entries(parseEnvFile(readFileSync(TURBO_ENV_FILE, "utf8")))) {
    if (process.env[key] !== undefined) continue;
    process.env[key] = value;
    loaded.push(key);
  }
  return loaded;
}

/** 跑 check 这一刻的代码树（含未提交的已跟踪改动）：先跑 check 再 commit 时，两者 tree 相等。 */
function worktreeTree() {
  try {
    const stash = gitOut("stash", "create"); // 干净时为空
    return gitOut("rev-parse", `${stash || "HEAD"}^{tree}`);
  } catch {
    return "";
  }
}

/** 相对基准改动的文件：已跟踪（含未提交）+ 未跟踪未忽略。 */
function changedSince(base) {
  const lines = (text) => text.split("\n").filter(Boolean);
  return [
    ...lines(gitOut("diff", "--name-only", base)),
    ...lines(gitOut("ls-files", "--others", "--exclude-standard")),
  ];
}

/** 根 turbo.json + 各包 turbo.json（包名取同目录 package.json）。 */
function loadTurboConfigs() {
  const readJson = (rel) => JSON.parse(readFileSync(path.join(REPO_ROOT, rel), "utf8"));
  const packageConfigs = gitOut("ls-files", "--", "*/turbo.json")
    .split("\n")
    .filter(Boolean)
    .map((rel) => ({
      name: readJson(path.join(path.dirname(rel), "package.json")).name,
      config: readJson(rel),
    }));
  return { rootConfig: readJson("turbo.json"), packageConfigs };
}

function argValue(argv, flag) {
  const i = argv.indexOf(flag);
  if (i < 0) return undefined;
  const value = argv[i + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} 缺参数`);
  return value;
}

function cli(argv) {
  const stale = liveTurboInRepo();
  if (stale.length > 0) {
    console.error(
      `✗ check：本检出还有 ${stale.length} 个 turbo 进程在跑（${stale.join(", ")}）。` +
        `上一轮被 kill 时子进程会留下，和新一轮抢端口/CPU（实测会让 strategy 测试挂死）。\n` +
        `  先结束它们：kill ${stale.join(" ")}，再重跑。`,
    );
    process.exit(2);
  }
  let jobs;
  let base;
  try {
    base = localBase(argValue(argv, "--base"));
    const only = argValue(argv, "--only")?.split(",").filter(Boolean);
    let scopeInput;
    const narrow = argv.includes("--full")
      ? null
      : (task) => {
          scopeInput ??= { changed: changedSince(base), ...loadTurboConfigs() };
          return narrowTurboTask({ task, base, ...scopeInput });
        };
    const full = argv.includes("--full");
    let affected;
    const affectedOnce = () => (affected ??= affectedPackages(base, { cwd: REPO_ROOT }));
    jobs = planChecks({
      base,
      only,
      mobileAffected: () => needsMobileExport(affectedOnce()),
      narrow,
      relevance: full
        ? null
        : {
            tooling: touchesTooling(changedSince(base)),
            ui: () => affectedOnce().some((name) => name === "web" || name === "mobile"),
          },
    });
  } catch (error) {
    console.error(`✗ check：${error.stderr?.toString().trim() || error.message}`);
    process.exit(2);
  }

  const loaded = loadTurboEnv();
  console.error(
    loaded.length > 0
      ? `[check] 已加载 ${TURBO_ENV_FILE}（${loaded.join(" / ")}）：turbo 走远程缓存`
      : `[check] 未加载远程缓存凭据（${existsSync(TURBO_ENV_FILE) ? "shell 已导出同名变量" : "无 ~/.sigla/ci/turbo.env"}）`,
  );
  console.error(`[check] turbo 缓存 TURBO_CACHE=${LOCAL_TURBO_CACHE}（远程只读，写远程只归 CI）`);
  console.error(`[check] affected 基准 ${base}`);
  console.error(
    argv.includes("--full")
      ? "[check] --full：typecheck / lint / test 全量（同 CI 口径）"
      : "[check] typecheck / lint / test 只跑 affected 包（--full 恢复 CI 同口径全量）",
  );

  const logDir = path.join(
    REPO_ROOT,
    "node_modules/.cache/sigla-check",
    new Date().toISOString().replaceAll(":", "-").slice(0, 19),
  );
  mkdirSync(logDir, { recursive: true });
  console.error(
    `[check] 各 job 并发跑（依赖见 JOB_AFTER），完整输出在 ${path.relative(REPO_ROOT, logDir)}/<job>.log`,
  );
  for (const job of jobs)
    if (job.skipped) console.error(`[check] ${job.name} 省掉：${job.skipped}（CI 照跑）`);

  // 机读结果（tick-gate 据此核对「这个提交上 pnpm check 全绿」，见 check-record.mjs）；跑前取，跑中提交不改它。
  // tree = 跑这一刻的代码树（含未提交的已跟踪改动）：先跑 check 再 commit 时，提交的 tree 与它相等即可放行。
  const sha = gitOut("rev-parse", "HEAD");
  const tree = worktreeTree();
  const dirty = gitOut("status", "--porcelain", "--untracked-files=no") !== "";
  const only = argValue(argv, "--only")?.split(",").filter(Boolean) ?? null;

  runJobs(jobs, logDir).then((results) => {
    writeCheckRecord(
      REPO_ROOT,
      logDir,
      toCheckRecord({
        sha,
        tree,
        dirty,
        only,
        full: argv.includes("--full"),
        results,
        finishedAt: new Date().toISOString(),
      }),
    );
    console.error("\n── pnpm check 汇总（秒）");
    for (const r of results) {
      const mark = r.skipped ? "  — 省掉" : r.failedStep ? `  ✗ ${r.failedStep}` : "";
      console.error(`  ${String(r.secs).padStart(6)}s  ${r.name}${mark}`);
      for (const t of r.steps) console.error(`  ${String(t.secs).padStart(8)}s    · ${t.label}`);
    }
    console.error("  （未覆盖：按路径触发的 workers / key-vault-rust——推上去由 CI 按路径跑）");
    const red = results.filter((r) => r.failedStep);
    if (red.length > 0) {
      for (const r of red) {
        console.error(`\n── ✗ ${r.name} 尾部输出（全文 ${path.relative(REPO_ROOT, r.log)}）`);
        console.error(tailOf(r.log, 40));
      }
      console.error(`\n✗ ${red.length} 个 job 红：${red.map((r) => r.name).join(", ")}`);
      process.exit(1);
    }
    console.error(
      `✓ 全绿（与 CI 同一清单${argv.includes("--full") ? "" : "，typecheck / lint / test 为 affected 口径，无关 job 按路径省掉"}；判官仍是 CI 的 ci-ok）`,
    );
  });
}

/**
 * job 间的先后（本地并发编排）：某 job 只在列出的 job 都结束（红绿不论）后才开跑；列出的 job 没在本次计划里就不等。
 * - typecheck → lint → test 一条线：三个 turbo 任务各自吃满核，叠着跑只会互相拖慢。
 * - gates / react-doctor 是轻量脚本，与 turbo 那条线并行。
 * - build 等 lint 跑完再起：与 test 并行，避开 typecheck / lint 读源码时被构建改写生成文件。
 * - fixtures 等其余全部结束：部分红绿环往真实源码树写临时样本（lingui / arch fixtures 写 apps/web/src），
 *   i18n:check 跑 lingui extract 会临时改写 .po，与读源码的 job 并发会互相看到。
 */
export const JOB_AFTER = {
  gates: [],
  typecheck: [],
  lint: ["typecheck"],
  test: ["lint"],
  "react-doctor": ["gates"],
  "contract-compat": ["gates"],
  build: ["lint", "react-doctor"],
  fixtures: ["gates", "typecheck", "lint", "test", "build", "react-doctor", "contract-compat"],
};

/** 按 JOB_AFTER 并发跑；每个 job 的输出写 `<logDir>/<job>.log`，结果按 JOBS 顺序回。 */
async function runJobs(jobs, logDir) {
  const planned = new Set(jobs.map((job) => job.name));
  const done = new Map();
  const finished = (name) => {
    let resolve;
    const promise = new Promise((r) => (resolve = r));
    done.set(name, { promise, resolve });
  };
  for (const job of jobs) finished(job.name);

  const runOne = async (job) => {
    const log = path.join(logDir, `${job.name}.log`);
    const result = {
      name: job.name,
      secs: 0,
      failedStep: null,
      steps: [],
      log,
      skipped: job.skipped,
    };
    if (job.skipped) return result;
    await Promise.all(
      (JOB_AFTER[job.name] ?? [])
        .filter((dep) => planned.has(dep))
        .map((dep) => done.get(dep).promise),
    );
    const start = Date.now();
    console.error(`▶ ${job.name}`);
    for (const s of job.steps) {
      appendFileSync(log, `\n── [${job.name}] ${s.label}\n`);
      const stepStart = Date.now();
      const status = await spawnToLog(s, log);
      result.steps.push({ label: s.label, secs: Math.round((Date.now() - stepStart) / 1000) });
      if (status !== 0) {
        result.failedStep = s.label;
        break; // 同 CI：一个 job 内步骤串行，红即停；其余 job 照跑
      }
    }
    result.secs = Math.round((Date.now() - start) / 1000);
    console.error(`${result.failedStep ? "✗" : "✓"} ${job.name}（${result.secs}s）`);
    return result;
  };

  return Promise.all(
    jobs.map((job) =>
      runOne(job).then((result) => {
        done.get(job.name).resolve();
        return result;
      }),
    ),
  );
}

/** 起子进程，stdout / stderr 追加进日志文件；回退出码。子进程独立进程组，编排者被 kill 时整组收掉。 */
const liveChildren = new Set();
let shuttingDown = false;

function killChildren(signal) {
  for (const child of liveChildren) {
    try {
      process.kill(-child.pid, signal);
    } catch {
      // 已经退出
    }
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    killChildren("SIGTERM");
    const timer = setTimeout(() => {
      killChildren("SIGKILL");
      process.exit(130);
    }, 5_000);
    timer.unref?.();
  });
}
process.on("exit", () => killChildren("SIGKILL"));

function spawnToLog(s, log) {
  return new Promise((resolve) => {
    const fd = openSync(log, "a");
    const child = spawn(s.cmd, s.args, {
      cwd: REPO_ROOT,
      detached: true,
      stdio: ["ignore", fd, fd],
      env: withLocalTurboCache({ ...process.env, ...s.env }),
    });
    liveChildren.add(child);
    child.on("error", (error) => {
      appendFileSync(log, `\n${error.message}\n`);
    });
    child.on("close", (code) => {
      liveChildren.delete(child);
      closeSync(fd);
      resolve(code ?? 1);
    });
  });
}

/** 本检出里还活着的 turbo 进程（kill 掉 check.mjs 后子进程会留下，见 cli 的 preflight）。 */
function liveTurboInRepo() {
  let lines;
  try {
    lines = execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" }).split("\n");
  } catch {
    return [];
  }
  const hits = [];
  for (const line of lines) {
    const match = line.match(/^\s*(\d+)\s+(.*)$/);
    if (!match) continue;
    const [, pid, command] = match;
    // 只认可执行文件是 turbo 的进程（直接起 / node 起的 .bin/turbo）；排除命令行里只是提到它的 shell。
    const tokens = command.split(/\s+/);
    const isTurbo = tokens
      .slice(0, 2)
      .some((token) => token === "turbo" || token.endsWith("/turbo"));
    if (!isTurbo || !/\brun\b/.test(command)) continue;
    try {
      const out = execFileSync("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      const cwd = out
        .split("\n")
        .find((entry) => entry.startsWith("n"))
        ?.slice(1);
      if (cwd === REPO_ROOT) hits.push(pid);
    } catch {
      // 进程刚退出 / lsof 不可用
    }
  }
  return hits;
}

function tailOf(file, lines) {
  if (!existsSync(file)) return "（无输出）";
  return readFileSync(file, "utf8").trimEnd().split("\n").slice(-lines).join("\n");
}

// ── 红绿环 ──────────────────────────────────────────────────────────────

function selfTest() {
  const failures = [];
  const expect = (label, ok, detail = "") => {
    if (!ok) failures.push(`${label}${detail ? `：${detail}` : ""}`);
  };
  const flat = (jobs) => jobs.flatMap((job) => job.steps.map((s) => [s.cmd, ...s.args].join(" ")));

  // parseEnvFile
  const env = parseEnvFile(
    [
      "# 注释",
      "",
      "TURBO_API=https://turbo-cache.example",
      "export TURBO_TEAM=sigla",
      'TURBO_TOKEN="a=b c"',
      "  BAD LINE",
    ].join("\n"),
  );
  expect(
    "parseEnvFile 取 KEY=VALUE、去 export / 引号、值里的 = 保留、跳过注释与坏行",
    JSON.stringify(env) ===
      JSON.stringify({
        TURBO_API: "https://turbo-cache.example",
        TURBO_TEAM: "sigla",
        TURBO_TOKEN: "a=b c",
      }),
    JSON.stringify(env),
  );

  // 远程缓存本地只读：本机 macOS 的结果绝不写进远程（turbo 哈希不含 OS，会被 Linux CI 回放）
  expect(
    "本地 turbo 一律 local 读写、remote 只读",
    LOCAL_TURBO_CACHE === "local:rw,remote:r",
    LOCAL_TURBO_CACHE,
  );
  for (const [label, given] of [
    ["没设 TURBO_CACHE", {}],
    ["shell 里设了可写远程", { TURBO_CACHE: "local:rw,remote:rw" }],
  ]) {
    const env = withLocalTurboCache(given);
    expect(`${label} → 强制 remote 只读`, env.TURBO_CACHE === "local:rw,remote:r", env.TURBO_CACHE);
  }

  // planChecks：全量 = CI 的 7 个 job，顺序固定（秒级闸先报）
  const all = planChecks({ base: "BASE0", mobileAffected: () => true, narrow: null });
  expect(
    "全量 job 顺序",
    JSON.stringify(all.map((j) => j.name)) === JSON.stringify(JOBS),
    JSON.stringify(all.map((j) => j.name)),
  );
  const cmds = flat(all);
  // 与 ci.yml 同一批入口：每条都是 CI 里实际调用的命令
  for (const needle of [
    "sh scripts/ci-gates.sh",
    "node scripts/ci-ok-fixtures.mjs",
    "node scripts/typecheck.mjs",
    "node scripts/turbo-cache-audit-fixtures.mjs",
    "node scripts/turbo-cache-audit.mjs test",
    "node scripts/turbo-cache-audit.mjs check-types",
    "node scripts/turbo-cache-audit.mjs lint",
    "node scripts/ci-plan-fixtures.mjs",
    "pnpm turbo run check-types --concurrency=3 --continue",
    "pnpm turbo run lint --concurrency=3 --continue",
    "pnpm turbo run test --concurrency=1",
    "node scripts/build-web-ci.mjs",
    "pnpm build:prod-dev-strings",
    "node scripts/ci-react-doctor.mjs",
    "node scripts/release/contract-compat.mjs --network testnet",
    "node scripts/ci-fixtures.mjs",
  ])
    expect(`全量含「${needle}」`, cmds.includes(needle));
  expect(
    "--full：typecheck / lint / test 与 ci.yml 同口径全量，不带 affected 过滤",
    !cmds.some((c) => c.startsWith("pnpm turbo run") && c.includes("--filter=...")),
  );
  const doctor = all.find((j) => j.name === "react-doctor").steps[0];
  expect("react-doctor 用同一基准（BASE 环境变量）", doctor.env?.BASE === "BASE0");
  // build:web 的构建变量单一来源（scripts/build-web-ci.mjs，ci.yml 调同一条命令）
  expect(
    "build:web 构建变量：公开值 + IPv4 优先（预渲染自取 localhost）",
    BUILD_WEB_ENV.NETWORK === "testnet" &&
      BUILD_WEB_ENV.SIGLA_PUBLIC_API_BASE_URL === "https://api.testnet.sigla.pro" &&
      buildWebEnv({}).NODE_OPTIONS === "--dns-result-order=ipv4first",
    JSON.stringify(buildWebEnv({})),
  );
  expect(
    "build:web 追加而不覆盖已有 NODE_OPTIONS",
    buildWebEnv({ NODE_OPTIONS: "--max-old-space-size=4096" }).NODE_OPTIONS ===
      "--max-old-space-size=4096 --dns-result-order=ipv4first",
  );
  expect(
    "mobile 受影响 → expo export",
    cmds.some((c) => c.startsWith("pnpm turbo run export:ios --filter=mobile")),
  );

  // mobile 不受影响 → 不跑 expo export；没点名 build 时连判定都不做（turbo ls 不白跑）
  const noMobile = flat(planChecks({ base: "B", mobileAffected: () => false, narrow: null }));
  expect(
    "mobile 不受影响 → 不跑 expo export",
    !noMobile.some((c) => c.startsWith("pnpm turbo run export:ios")),
  );
  let asked = false;
  planChecks({
    base: "B",
    only: ["lint"],
    mobileAffected: () => {
      asked = true;
      return true;
    },
    narrow: null,
  });
  expect("没点名 build 时不做 mobile 判定", !asked);

  // --only
  const only = planChecks({
    base: "B",
    only: ["lint", "gates"],
    mobileAffected: () => false,
    narrow: null,
  });
  expect(
    "--only 只留点名的 job，仍按固定顺序",
    JSON.stringify(only.map((j) => j.name)) === '["gates","lint"]',
  );
  let threw = false;
  try {
    planChecks({ base: "B", only: ["lnit"], mobileAffected: () => false, narrow: null });
  } catch {
    threw = true;
  }
  expect("--only 写错 job 名 → 抛错，不静默空跑", threw);

  // narrowTurboTask：本地 affected 收窄，补 `...[base]` 看不见的包外输入（turbo.json 的 $TURBO_ROOT$/）
  const rootConfig = {
    tasks: {
      test: {
        inputs: ["$TURBO_DEFAULT$", "$TURBO_ROOT$/pnpm-lock.yaml", "$TURBO_ROOT$/patches/**"],
      },
      lint: { inputs: ["$TURBO_DEFAULT$", "$TURBO_ROOT$/tooling/eslint-rules/*.{mjs,json}"] },
      "web#lint": { inputs: ["$TURBO_DEFAULT$", "$TURBO_ROOT$/scripts/web-only.mjs"] },
    },
  };
  const packageConfigs = [
    {
      name: "@sigla/compiler-coverage",
      config: { tasks: { test: { inputs: ["$TURBO_ROOT$/apps/web/src/pages/trade/**"] } } },
    },
    { name: "@sigla/no-test-override", config: { tasks: { lint: { inputs: [] } } } },
  ];
  const narrowOf = (task, changed) =>
    narrowTurboTask({ task, base: "B", changed, rootConfig, packageConfigs });
  const show = (r) => JSON.stringify(r);
  let r = narrowOf("test", ["contexts/perps/src/a.ts", "docs/adr/x.md"]);
  expect(
    "只改包内文件 → 只留 ...[base]",
    !r.full && show(r.filters) === show(["--filter=...[B]"]),
    show(r),
  );
  r = narrowOf("test", []);
  expect("没改动 → 仍按 ...[base] 收窄（turbo 空跑）", !r.full, show(r));
  r = narrowOf("test", ["patches/foo@1.0.0.patch"]);
  expect(
    "命中根 test 的根层输入（patches/**）→ 全量",
    r.full && r.reason.includes("patches/"),
    show(r),
  );
  r = narrowOf("lint", ["tooling/eslint-rules/no-x.mjs"]);
  expect("brace glob 根层输入（*.{mjs,json}）命中 → 全量", r.full, show(r));
  r = narrowOf("lint", ["pnpm-lock.yaml"]);
  expect("别的任务的根层输入不串（lint 不看 lockfile）", !r.full, show(r));
  r = narrowOf("test", ["turbo.json"]);
  expect("改 turbo.json 本身 → 全量", r.full, show(r));
  r = narrowOf("test", ["apps/web/src/pages/trade/Order.tsx"]);
  expect(
    "命中包内 turbo.json 覆盖的根层输入 → 加该包及下游",
    !r.full &&
      show(r.filters) === show(["--filter=...[B]", "--filter=...@sigla/compiler-coverage"]),
    show(r),
  );
  r = narrowOf("lint", ["scripts/web-only.mjs"]);
  expect(
    "命中根 turbo.json 的 <包>#<任务> 根层输入 → 加该包",
    !r.full && show(r.filters) === show(["--filter=...[B]", "--filter=...web"]),
    show(r),
  );
  const narrowed = flat(
    planChecks({
      base: "B",
      only: ["typecheck", "lint", "test"],
      mobileAffected: () => false,
      narrow: (task) => narrowOf(task, ["contexts/perps/src/a.ts"]),
    }),
  );
  for (const [task, flags] of [
    ["check-types", "--concurrency=3 --continue"],
    ["lint", "--concurrency=3 --continue"],
    ["test", "--concurrency=1"],
  ])
    expect(
      `默认（非 --full）${task} 带 affected 过滤`,
      narrowed.includes(`pnpm turbo run ${task} ${flags} --filter=...[B]`),
      show(narrowed),
    );
  const fullOnHit = flat(
    planChecks({
      base: "B",
      only: ["test"],
      mobileAffected: () => false,
      narrow: (task) => narrowOf(task, ["pnpm-lock.yaml"]),
    }),
  );
  expect(
    "命中根层输入时 test 步退回全量命令",
    fullOnHit.includes("pnpm turbo run test --concurrency=1"),
    show(fullOnHit),
  );

  // touchesTooling：闸脚本 / 工具链路径
  expect("改 scripts/ → 工具链", touchesTooling(["scripts/foo.mjs"]));
  expect("改根 package.json → 工具链", touchesTooling(["package.json"]));
  expect("改子包 package.json 不算工具链", !touchesTooling(["apps/web/package.json"]));
  expect("改 contexts 源码不算工具链", !touchesTooling(["contexts/bot/src/a.ts", "docs/x.md"]));

  // relevance：按改动路径省 job
  const plan = (relevance) =>
    planChecks({ base: "B", mobileAffected: () => false, narrow: null, relevance });
  const byName = (jobs) => Object.fromEntries(jobs.map((job) => [job.name, job]));
  let jobs = byName(plan({ tooling: false, ui: () => false }));
  expect(
    "没碰工具链、web/mobile 不受影响 → build 省掉",
    jobs.build.skipped && jobs.build.steps.length === 0,
  );
  expect("没碰工具链、web/mobile 不受影响 → fixtures 省掉", Boolean(jobs.fixtures.skipped));
  expect(
    "没碰工具链 → gates 不跑闸自身的红绿环，现状审计照跑",
    !flat([jobs.gates]).some((c) => c.includes("fixtures.mjs")) &&
      flat([jobs.gates]).includes("sh scripts/ci-gates.sh"),
    show(flat([jobs.gates])),
  );
  expect(
    "typecheck / lint / test 不受 relevance 影响",
    ["typecheck", "lint", "test"].every((n) => jobs[n].steps.length > 0),
  );
  jobs = byName(plan({ tooling: false, ui: () => true }));
  expect("web/mobile 受影响 → build 照跑", jobs.build.steps.length > 0 && !jobs.build.skipped);
  expect(
    "web/mobile 受影响但没碰工具链 → fixtures 只跑内容闸",
    flat([jobs.fixtures]).join() === "node scripts/ci-fixtures.mjs --extra-only",
    show(flat([jobs.fixtures])),
  );
  jobs = byName(plan({ tooling: true, ui: () => false }));
  expect(
    "碰了工具链 → build / fixtures / 红绿环全跑",
    jobs.build.steps.length > 0 &&
      flat([jobs.fixtures]).join() === "node scripts/ci-fixtures.mjs" &&
      flat([jobs.gates]).includes("node scripts/ci-plan-fixtures.mjs"),
  );
  expect(
    "relevance=null（--full）→ 与 CI 同一清单",
    flat(
      planChecks({ base: "BASE0", mobileAffected: () => true, narrow: null, relevance: null }),
    ).join("|") === cmds.join("|"),
  );

  // JOB_AFTER：覆盖全部 job、无环、fixtures 最后独占
  expect(
    "JOB_AFTER 覆盖每个 job",
    JOBS.every((name) => Array.isArray(JOB_AFTER[name])),
  );
  const order = [];
  const visit = (name, trail = []) => {
    if (trail.includes(name)) throw new Error(`环：${[...trail, name].join(" → ")}`);
    if (order.includes(name)) return;
    for (const dep of JOB_AFTER[name]) visit(dep, [...trail, name]);
    order.push(name);
  };
  let cyclic = false;
  try {
    for (const name of JOBS) visit(name);
  } catch {
    cyclic = true;
  }
  expect("JOB_AFTER 无环", !cyclic);
  expect(
    "fixtures 等其余全部 job（写源码树的红绿环独占）",
    JOBS.filter((name) => name !== "fixtures").every((name) => JOB_AFTER.fixtures.includes(name)),
  );

  if (failures.length > 0) {
    console.error(`✗ check --self-test：${failures.length} 条不符`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log("✓ check --self-test：全符");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--self-test")) selfTest();
  else cli(process.argv.slice(2));
}
