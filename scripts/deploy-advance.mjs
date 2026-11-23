#!/usr/bin/env node
// deploy-advance.mjs — 部署门：只部署 CI 绿的提交（ADR-0308 §6，SIGLA-2508）。
//
//   node scripts/deploy-advance.mjs verify  --sha <sha> --trusted origin/develop   目标须在受信分支历史上
//   node scripts/deploy-advance.mjs plan    --branch deploy/testnet --sha <sha>   判定推进方式（只读）
//   node scripts/deploy-advance.mjs apply   --branch deploy/testnet --sha <sha>   重新判定后快进分支
//   node scripts/deploy-advance.mjs migrate <testnet|mainnet> [--root <dir>] [--dry-run]
//                                       远端 D1 迁移（wrangler；--root = 被部署提交的 checkout，缺省本仓库）
//   node scripts/deploy-advance.mjs --self-test                                   判定逻辑红绿环（CI fixtures 自动发现）
//
// 由 .github/workflows/deploy-mainnet.yml 在 GitHub 托管 runner 上调用（testnet 已换发布管线 release.yml，只复用 verify）：
// verify（目标在受信分支上）→ ci-ok 绿（scripts/ci-baseline.mjs）→ plan → migrate → apply。
// 本脚本与 ci-baseline 一律从受信分支（develop / main）的 checkout 跑，被推进的 sha 只作数据。Workers Builds 只监听 deploy/*，
// 分支前进 = 部署；推 develop / main 本身不部署任何东西。
//
// 推进只许快进：apply 走 GitHub REST 改 ref（force=false，服务端同样拒绝非快进），不经本地 git，
// 浅 checkout 也能用。部署分支落后于 / 等于目标是正常的（并发下旧 run 晚到），跳过不报错；
// 分叉（有人手推过 deploy/*）才是事故，退出 1 让 workflow 红。
//
// 退出码：0 正常（含跳过）/ 1 分叉或目标不在受信分支上，拒绝推进 / 2 用法错 / 4 GitHub / wrangler 调用失败。
// 依赖：gh CLI（GH_TOKEN 由 workflow 注入）；migrate 需 CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID。
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { writeOutput } from "./ci-io.mjs";
import { d1DatabasesOf } from "./d1-pending.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

/** plan 的结论；只有 create / advance 需要迁移 + 推进。 */
export const ACTION = {
  create: "create",
  advance: "advance",
  noop: "noop",
  stale: "stale",
  diverged: "diverged",
};

/**
 * 判定部署分支怎么走到目标提交。
 * compareStatus = GitHub compare API `{current}...{target}` 的 status（target 相对 current）：
 * ahead / identical / behind / diverged；current 为 null（分支还不存在）时不看它。
 * @param {{ branch: string, target: string, current: string | null, compareStatus?: string }} input
 * @returns {{ action: string, message: string }}
 */
export function planAdvance({ branch, target, current, compareStatus }) {
  const t = target.slice(0, 9);
  if (current === null) return { action: ACTION.create, message: `${branch} 不存在：以 ${t} 新建` };
  const c = current.slice(0, 9);
  if (current === target || compareStatus === "identical")
    return { action: ACTION.noop, message: `${branch} 已在 ${t}：无需推进` };
  if (compareStatus === "ahead")
    return { action: ACTION.advance, message: `${branch} 快进 ${c} → ${t}` };
  if (compareStatus === "behind")
    return {
      action: ACTION.stale,
      message: `${branch} 已在更新的 ${c}，${t} 是它的祖先（旧 run 晚到）：跳过，不回退`,
    };
  return {
    action: ACTION.diverged,
    message:
      `${branch}（${c}）与 ${t} 分叉（compare=${compareStatus}）：拒绝推进。` +
      `deploy/* 只许由部署 workflow 快进——查是谁手推了 ${branch}，确认后把它重置到 ${t} 的祖先再重跑。`,
  };
}

/**
 * 被推进的提交必须在受信分支（testnet = origin/develop，mainnet = origin/main）的历史上。
 * 手动补推的 sha 是任意输入：不在受信历史上的提交（别的分支 / fork / 改过闸脚本的提交）一律拒绝。
 * 闸脚本本身从受信分支的 checkout 跑，sha 只作数据（见 release.yml）。
 * @param {{ sha: string, trustedRef: string, isAncestor: (sha: string, ref: string) => boolean }} input
 * @returns {{ ok: boolean, message: string }}
 */
export function verifyTarget({ sha, trustedRef, isAncestor }) {
  const t = sha.slice(0, 9);
  if (isAncestor(sha, trustedRef)) return { ok: true, message: `${t} 在 ${trustedRef} 历史上` };
  return {
    ok: false,
    message:
      `${t} 不在 ${trustedRef} 的历史上：拒绝部署。` +
      `部署门只推进已合入受信分支、CI 绿的提交——先把它合进 ${trustedRef.replace(/^origin\//, "")} 再补推。`,
  };
}

/**
 * 某网全部 D1 的 wrangler 迁移命令（顺序 = apps 目录序 × 配置内顺序）。
 * testnet = 各 wrangler.jsonc 顶层（`--env=""` 显式选顶层），mainnet = `env.mainnet`。
 * `--env=` 已用钉住的 wrangler 4.105.0 对 testnet 实测（2026-11-17，只读 `d1 migrations list USER_DB --remote --env=`）：
 * 被接受、解析到顶层的 sigla-users-testnet（29c9c1ac…），空串不会被当成某个具名 env。
 * @param {"testnet" | "mainnet"} network
 * @param {Array<{ app: string, binding: string, name: string }>} databases
 * @param {string} wranglerVersion
 */
export function migrationCommands(network, databases, wranglerVersion) {
  return databases.map((db) => ({
    label: `${db.app} ${db.binding}（${db.name}）`,
    cwd: path.join("apps", db.app),
    argv: [
      "dlx",
      `wrangler@${wranglerVersion}`,
      "d1",
      "migrations",
      "apply",
      db.binding,
      "--remote",
      network === "testnet" ? "--env=" : "--env=mainnet",
    ],
  }));
}

/** pnpm-lock.yaml 里 importer 解析到的 wrangler 精确版本（与本地 / Builds 同一份，不用 latest）。 */
export function lockedWranglerVersion(lockText, importer) {
  const lines = lockText.split("\n");
  const start = lines.indexOf(`  ${importer}:`);
  if (start < 0) throw new Error(`pnpm-lock.yaml 里没有 importer ${importer}`);
  for (let i = start + 1; i < lines.length && !/^ {2}\S/.test(lines[i]); i++) {
    if (lines[i] !== "      wrangler:") continue;
    const version = lines[i + 2]?.match(/^ {8}version: (\d+\.\d+\.\d+)/)?.[1];
    if (version) return version;
  }
  throw new Error(`pnpm-lock.yaml 的 ${importer} 没有解析到 wrangler 版本`);
}

// ── IO 段 ───────────────────────────────────────────────────────────────

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function repoSlug() {
  if (process.env.GITHUB_REPOSITORY) return process.env.GITHUB_REPOSITORY;
  return gh(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]).trim();
}

/** 部署分支当前 HEAD；分支不存在回 null。 */
function branchHead(repo, branch) {
  try {
    return gh(["api", `repos/${repo}/git/ref/heads/${branch}`, "--jq", ".object.sha"]).trim();
  } catch (error) {
    if (String(error.stderr).includes("HTTP 404")) return null;
    throw error;
  }
}

function plan(repo, branch, target) {
  const current = branchHead(repo, branch);
  const compareStatus =
    current === null || current === target
      ? undefined
      : gh(["api", `repos/${repo}/compare/${current}...${target}`, "--jq", ".status"]).trim();
  return planAdvance({ branch, target, current, compareStatus });
}

function parseFlags(argv) {
  const flag = (name) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const branch = flag("--branch");
  const sha = flag("--sha");
  if (!branch?.startsWith("deploy/") || !/^[0-9a-f]{40}$/.test(sha ?? "")) {
    console.error("用法：--branch deploy/<网> --sha <40 位提交>");
    process.exit(2);
  }
  return { branch, sha };
}

function cliPlanOrApply(command, argv) {
  const { branch, sha } = parseFlags(argv);
  const repo = repoSlug();
  const result = plan(repo, branch, sha);
  writeOutput("action", result.action);
  if (result.action === ACTION.diverged) {
    console.error(`✗ ${result.message}`);
    process.exit(1);
  }
  console.log(`${command === "plan" ? "判定" : "推进"}：${result.message}`);
  if (command === "plan") return;
  if (result.action === ACTION.create) {
    gh([
      "api",
      "-X",
      "POST",
      `repos/${repo}/git/refs`,
      "-f",
      `ref=refs/heads/${branch}`,
      "-f",
      `sha=${sha}`,
    ]);
  } else if (result.action === ACTION.advance) {
    // force=false：服务端只接受快进，plan 之后有人插队也推不过去（422）。
    gh([
      "api",
      "-X",
      "PATCH",
      `repos/${repo}/git/refs/heads/${branch}`,
      "-f",
      `sha=${sha}`,
      "-F",
      "force=false",
    ]);
  } else {
    return;
  }
  console.log(`✓ ${branch} → ${sha}`);
}

function cliVerify(argv) {
  const sha = argv[argv.indexOf("--sha") + 1];
  const trustedRef = argv[argv.indexOf("--trusted") + 1];
  if (!/^[0-9a-f]{40}$/.test(sha ?? "") || !trustedRef?.startsWith("origin/")) {
    console.error("用法：verify --sha <40 位提交> --trusted origin/<分支>");
    process.exit(2);
  }
  const isAncestor = (target, ref) => {
    try {
      execFileSync("git", ["merge-base", "--is-ancestor", target, ref], { stdio: "ignore" });
      return true;
    } catch {
      return false;
    }
  };
  const result = verifyTarget({ sha, trustedRef, isAncestor });
  if (!result.ok) {
    console.error(`✗ ${result.message}`);
    process.exit(1);
  }
  console.log(`✓ ${result.message}`);
}

function cliMigrate(argv) {
  const network = argv[0];
  const rootIndex = argv.indexOf("--root");
  if (
    (network !== "testnet" && network !== "mainnet") ||
    (rootIndex >= 0 && !argv[rootIndex + 1])
  ) {
    console.error("用法：migrate <testnet|mainnet> [--root <目标提交的 checkout>] [--dry-run]");
    process.exit(2);
  }
  const dryRun = argv.includes("--dry-run");
  // 迁移文件 / wrangler 配置 / 锁文件取被部署提交那一版（--root），本脚本取受信分支那一版。
  const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1]) : ROOT;
  const lock = fs.readFileSync(path.join(root, "pnpm-lock.yaml"), "utf8");
  const databases = d1DatabasesOf(network, root);
  if (databases.length === 0) {
    console.log(`${network}：没有 d1_databases，跳过迁移`);
    return;
  }
  for (const db of databases) {
    const [command] = migrationCommands(
      network,
      [db],
      lockedWranglerVersion(lock, `apps/${db.app}`),
    );
    console.log(`::group::迁移 ${command.label}`);
    console.log(`$ (cd ${command.cwd} && pnpm ${command.argv.join(" ")})`);
    if (!dryRun) {
      // CI=true 时 wrangler 不弹确认；任何一个库失败即停，不推进部署分支。
      execFileSync("pnpm", command.argv, { cwd: path.join(root, command.cwd), stdio: "inherit" });
    }
    console.log("::endgroup::");
  }
  console.log(dryRun ? `${network}：dry-run，未执行` : `✓ ${network} 全部 D1 迁移完成`);
}

// ── 红绿环 ──────────────────────────────────────────────────────────────

function selfTest() {
  const failures = [];
  // 每条断言都过 expect 计数：汇总行报的是实际跑过的断言数，加减用例不必手改数字
  let checks = 0;
  const expect = (label, ok, detail = "") => {
    checks += 1;
    if (!ok) failures.push(`${label}${detail ? `：${detail}` : ""}`);
  };
  const A = "a".repeat(40);
  const B = "b".repeat(40);
  const branch = "deploy/testnet";
  const planCases = [
    ["分支不存在 → 新建", { current: null }, ACTION.create],
    ["已在目标 → 不动", { current: B }, ACTION.noop],
    ["目标领先 → 快进", { current: A, compareStatus: "ahead" }, ACTION.advance],
    [
      "compare identical（不同写法同一提交）→ 不动",
      { current: A, compareStatus: "identical" },
      ACTION.noop,
    ],
    [
      "目标是部署分支的祖先（旧 run 晚到）→ 跳过不回退",
      { current: A, compareStatus: "behind" },
      ACTION.stale,
    ],
    ["分叉 → 拒绝", { current: A, compareStatus: "diverged" }, ACTION.diverged],
    ["compare 结论未知 → 按分叉拒绝", { current: A, compareStatus: undefined }, ACTION.diverged],
  ];
  for (const [label, input, expected] of planCases) {
    const got = planAdvance({ branch, target: B, ...input });
    expect(label, got.action === expected, `期望 ${expected}，实际 ${got.action}`);
    expect(`${label}：提示点名目标提交`, got.message.includes(B.slice(0, 9)));
  }

  // 目标提交必须在受信分支历史上（手动补推可填任意 sha，不能让分支外的提交上 testnet）
  const trusted = verifyTarget({ sha: B, trustedRef: "origin/develop", isAncestor: () => true });
  expect("目标在 develop 历史上 → 放行", trusted.ok === true, JSON.stringify(trusted));
  const foreign = verifyTarget({ sha: B, trustedRef: "origin/develop", isAncestor: () => false });
  expect(
    "目标不在 develop 历史上 → 拒绝，提示点名提交与受信分支",
    foreign.ok === false &&
      foreign.message.includes(B.slice(0, 9)) &&
      foreign.message.includes("origin/develop"),
    JSON.stringify(foreign),
  );

  const dbs = [
    { app: "server", binding: "USER_DB", name: "sigla-users-testnet" },
    { app: "server", binding: "BILLING_DB", name: "sigla-billing-testnet" },
  ];
  const testnet = migrationCommands("testnet", dbs, "4.105.0");
  const expectArgv = (label, got, want) =>
    expect(
      label,
      JSON.stringify(got) === JSON.stringify(want),
      `期望 ${JSON.stringify(want)}，实际 ${JSON.stringify(got)}`,
    );
  expectArgv("testnet 迁移选顶层配置、远端、钉版本", testnet[0].argv, [
    "dlx",
    "wrangler@4.105.0",
    "d1",
    "migrations",
    "apply",
    "USER_DB",
    "--remote",
    "--env=",
  ]);
  expectArgv(
    "每个库一条、按配置顺序",
    testnet.map((c) => c.label),
    ["server USER_DB（sigla-users-testnet）", "server BILLING_DB（sigla-billing-testnet）"],
  );
  expectArgv(
    "在 app 目录下跑（wrangler 读该目录的 wrangler.jsonc）",
    testnet[0].cwd,
    path.join("apps", "server"),
  );
  expectArgv(
    "mainnet 迁移选 env.mainnet",
    migrationCommands("mainnet", dbs.slice(0, 1), "4.105.0")[0].argv.at(-1),
    "--env=mainnet",
  );

  const lock = [
    "importers:",
    "  apps/bot:",
    "    devDependencies:",
    "      wrangler:",
    "        specifier: 4.148.0",
    "        version: 4.148.0",
    "  apps/server:",
    "    dependencies:",
    "      hono:",
    "        specifier: ^4.0.0",
    "        version: 4.9.0",
    "    devDependencies:",
    "      wrangler:",
    "        specifier: ^4.101.0",
    "        version: 4.105.0(bufferutil@4.1.0)",
    "  apps/web:",
  ].join("\n");
  expectArgv(
    "锁文件取 importer 自己的 wrangler 版本（去掉 peer 后缀）",
    lockedWranglerVersion(lock, "apps/server"),
    "4.105.0",
  );
  expectArgv("不串到别的 importer", lockedWranglerVersion(lock, "apps/bot"), "4.148.0");
  let threw = false;
  try {
    lockedWranglerVersion(lock, "apps/web");
  } catch {
    threw = true;
  }
  expect("importer 没有 wrangler 时必须报错，不能静默用别的版本", threw);

  if (failures.length > 0) {
    console.error(`✗ deploy-advance --self-test：${failures.length} 条不符`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`✓ deploy-advance --self-test：${checks} 条全符`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  try {
    if (command === "--self-test") selfTest();
    else if (command === "plan" || command === "apply") cliPlanOrApply(command, rest);
    else if (command === "verify") cliVerify(rest);
    else if (command === "migrate") cliMigrate(rest);
    else {
      console.error(
        "用法：verify --sha <sha> --trusted origin/<分支> · plan | apply --branch deploy/<网> --sha <sha> · " +
          "migrate <testnet|mainnet> [--root <dir>] [--dry-run] · --self-test",
      );
      process.exit(2);
    }
  } catch (error) {
    const detail = error.stderr?.toString().trim() || error.message;
    console.error(`✗ deploy-advance ${command}：${detail}`);
    process.exit(4);
  }
}
