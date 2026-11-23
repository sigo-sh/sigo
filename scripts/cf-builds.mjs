#!/usr/bin/env node
// Workers Builds（git 晋升自动部署）的查看与重触发，薄封装 `cf builds`。
//
//   node scripts/cf-builds.mjs status [sha] [--branch=develop]   该分支自动部署的全部 Worker，各看该提交的构建
//   node scripts/cf-builds.mjs status <worker> [sha]      单个 Worker 最近构建（给 sha 前缀则只看该提交）
//   node scripts/cf-builds.mjs wait <sha> [--branch=develop]     阻塞到该提交在全部 Worker 的构建进终态；有失败 exit 1 并打印日志摘要 + retrigger 命令
//   node scripts/cf-builds.mjs logs <worker> <sha>        该提交最近一次构建的报错行 + 末尾日志
//   node scripts/cf-builds.mjs retrigger <worker> <sha> [--dry-run]   按该提交重跑部署（branch 取 trigger 的 branch_includes）
//   node scripts/cf-builds.mjs deployed <sha>                      testnet 上线判据：最近一条成功 testnet 发布（GitHub Deployments）
//                                                                  的提交以 <sha> 为祖先 → exit 0，否则 1（`--worker` 兼容旧用法、忽略）
//   node scripts/cf-builds.mjs --self-test                         deployed 判定的红绿环（CI fixtures 自动发现）
//
// 推完 develop 验 staging：`wait <sha>` 一条命令等齐所有 testnet Worker（不必知道 Worker 名）。
// 判上线用 `deployed <sha>`，不比 sha 相等：develop 推得快、部署门只推进 CI 绿的提交、旧 run 常被取消，
// 我们那条精确提交可能永远不单独上线，后续提交带着它上线即算（SIG-35 复盘，SIG-40 卡过）。
// <worker> 是 Worker 名（如 sigla-bot-testnet / sigla-api-testnet），脚本自己解析成 builds API 要的 tag。
// 典型用途：bot 部署因 CF 容器镜像推送超时失败 → retrigger 同一提交。
//
// 鉴权：固定走 cf 的 `default` profile（cf 自动刷新 OAuth）。仓库目录绑定的 `sigla-ro` 只读 profile
// 没有 builds 权限（报 403 [12004]）；zshrc 里的 CLOUDFLARE_API_TOKEN 会盖过 profile，这里剥掉。
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

function cf(args) {
  const env = { ...process.env };
  delete env.CLOUDFLARE_API_TOKEN;
  const output = execFileSync("cf", [...args, "--profile", "default"], {
    encoding: "utf8",
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  return JSON.parse(output);
}

function workerTag(name) {
  const match = cf(["workers", "scripts", "search", "--name", name]).find(
    (script) => script.script_name === name,
  );
  if (match === undefined) throw new Error(`找不到 Worker ${name}`);
  return match.id;
}

// 部署 trigger 的 branch_includes 含该分支的 Worker 即「推该分支会自动部署」的集合
function workersDeployedFrom(branch) {
  return cf(["workers", "scripts", "search", "--name", "sigla"])
    .filter((script) =>
      cf(["builds", "triggers", "list", "--external-script-id", script.id]).some((trigger) =>
        (trigger.branch_includes ?? []).includes(branch),
      ),
    )
    .map((script) => script.script_name);
}

function commitOf(build) {
  return build.build_trigger_metadata?.commit_hash ?? "";
}

// 最近 10 次构建里属于该提交的，新的在前
function buildsOf(worker, sha = "") {
  const builds = cf([
    "builds",
    "list",
    "--external-script-id",
    workerTag(worker),
    "--per-page",
    "10",
  ]);
  return builds.filter((build) => commitOf(build).startsWith(sha));
}

function formatBuild(worker, build) {
  const outcome = build.build_outcome ?? "-";
  return [
    worker,
    build.status,
    outcome,
    commitOf(build).slice(0, 9),
    build.created_on,
    build.build_uuid,
  ].join("  ");
}

function status(worker, sha = "") {
  const rows = buildsOf(worker, sha);
  if (rows.length === 0) {
    process.stdout.write(`${worker}：最近 10 次构建里没有 ${sha || "任何记录"}\n`);
    process.exitCode = 1;
    return;
  }
  for (const build of rows) process.stdout.write(`${formatBuild(worker, build)}\n`);
}

// 报错行（pnpm ERR_ / Builds 的 Failed: / wrangler [ERROR] / XxxError:）+ 末尾 10 行，去重保序
function logSummary(buildUuid) {
  const { lines } = cf(["builds", "logs", "get", buildUuid]);
  const texts = lines.map(([, text]) => text);
  const picked = new Set();
  texts.forEach((text, index) => {
    if (/ERR_|^\s*Failed\b|\[ERROR\]|\b\w*Error:/.test(text)) picked.add(index);
  });
  for (let index = Math.max(0, texts.length - 10); index < texts.length; index++) picked.add(index);
  return [...picked].sort((a, b) => a - b).map((index) => texts[index]);
}

function logs(worker, sha) {
  const [latest] = buildsOf(worker, sha);
  if (latest === undefined) throw new Error(`${worker} 最近 10 次构建里没有 ${sha}`);
  process.stdout.write(`${formatBuild(worker, latest)}\n`);
  for (const text of logSummary(latest.build_uuid)) process.stdout.write(`  ${text}\n`);
}

const POLL_MS = 30_000;
const WAIT_LIMIT_MS = 30 * 60_000;
// Builds 推送后通常 1 分钟内建出记录；全部 Worker 过了这个时限仍一条都没有 = 这次推送没触发构建，别空等满 30 分钟
const NO_RECORD_LIMIT_MS = 5 * 60_000;

// 每个 Worker 只看该提交最新一次构建（retrigger 后旧的失败记录不算）；status=stopped 即终态。
// 刚推完 Builds 可能还没建出记录，算未就绪继续等。
async function wait(sha) {
  const workers = workersDeployedFrom(branch);
  const started = Date.now();
  const deadline = started + WAIT_LIMIT_MS;
  let latest = new Map();
  for (;;) {
    latest = new Map(workers.map((name) => [name, buildsOf(name, sha)[0]]));
    const settled = [...latest.values()].every((build) => build?.status === "stopped");
    if (settled) break;
    const noRecord = [...latest.values()].every((build) => build === undefined);
    if (noRecord && Date.now() > started + NO_RECORD_LIMIT_MS) {
      process.stdout.write(
        `等了 ${NO_RECORD_LIMIT_MS / 60_000} 分钟，全部 Worker 都没有 ${sha} 的构建记录——Builds 可能没被这次推送触发。` +
          `看 ${branch} 最近的构建：node scripts/cf-builds.mjs status --branch=${branch}\n`,
      );
      break;
    }
    if (Date.now() > deadline) {
      process.stdout.write(`等满 ${WAIT_LIMIT_MS / 60_000} 分钟仍未全部结束：\n`);
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
  let failed = false;
  for (const [name, build] of latest) {
    if (build === undefined) {
      process.stdout.write(`${name}：没有 ${sha} 的构建记录\n`);
      failed = true;
      continue;
    }
    process.stdout.write(`${formatBuild(name, build)}\n`);
    if (build.status === "stopped" && build.build_outcome === "success") continue;
    failed = true;
    if (build.status !== "stopped") continue;
    for (const text of logSummary(build.build_uuid)) process.stdout.write(`    ${text}\n`);
    process.stdout.write(`  重跑：node scripts/cf-builds.mjs retrigger ${name} ${sha}\n`);
  }
  if (failed) process.exitCode = 1;
}

function retrigger(worker, sha) {
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    sha = execFileSync("git", ["rev-parse", sha], { encoding: "utf8" }).trim();
  }
  const triggers = cf(["builds", "triggers", "list", "--external-script-id", workerTag(worker)]);
  const deploy = triggers.find((trigger) => (trigger.branch_includes ?? []).length > 0);
  if (deploy === undefined) throw new Error(`${worker} 没有带分支的部署 trigger`);
  const branch = deploy.branch_includes[0];
  const body = JSON.stringify({ branch, commit_hash: sha });
  const createArgs = ["builds", "create", deploy.trigger_uuid, "--body", body];
  if (process.argv.includes("--dry-run")) {
    process.stdout.write(`dry-run：cf ${createArgs.join(" ")}\n`);
    return;
  }
  const build = cf(createArgs);
  process.stdout.write(
    `已重触发 ${worker} @ ${sha.slice(0, 9)}（${branch}）：build ${build.build_uuid}\n`,
  );
  process.stdout.write(`跟进：node scripts/cf-builds.mjs wait ${sha.slice(0, 9)}\n`);
}

// ── deployed：最近一条成功 testnet 发布的提交是否以我们的提交为祖先 ──────────────────────
//
// 上线记录 = GitHub Deployments（ADR-0318 §1，发布管线逐个 Worker 确认后才记 success）；整次发布原子，
// 不再按 Worker 分别看（`--worker` 仍接受、忽略）。/version 已不回 git sha（只回 versionId / release）。

/** 40 位 sha 或 null。 */
function asSha(value) {
  return typeof value === "string" && /^[0-9a-f]{40}$/.test(value) ? value : null;
}

/** 最近一条 state = success 的 testnet Deployment 的提交；没有 → null。 */
function latestDeployedSha() {
  const gh = (path) =>
    JSON.parse(
      execFileSync("gh", ["api", path], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }),
    );
  for (const deployment of gh("repos/{owner}/{repo}/deployments?environment=testnet&per_page=30")) {
    const [latest] = gh(`repos/{owner}/{repo}/deployments/${deployment.id}/statuses?per_page=1`);
    if (latest?.state === "success") return asSha(deployment.sha);
  }
  return null;
}

/**
 * `git merge-base --is-ancestor`：0 = 是祖先（含相等），1 = 不是，其它 = 本地没有该对象。
 * 部署的提交常比本地 origin/develop 新，没有对象时 fetch 一次再判；仍判不了 → "unknown"。
 */
function ancestry(ours, deployed, { cwd, refetch }) {
  const run = () =>
    spawnSync("git", ["merge-base", "--is-ancestor", ours, deployed], { cwd, stdio: "ignore" })
      .status;
  let code = run();
  if (code !== 0 && code !== 1) {
    refetch();
    code = run();
  }
  return code === 0 ? "yes" : code === 1 ? "no" : "unknown";
}

/** 纯判定：一个 Worker 的结论行与是否通过。 */
function deployedVerdict({ worker, ours, deployedSha, relation }) {
  const short = (sha) => sha.slice(0, 10);
  if (deployedSha === null)
    return { ok: false, line: `✗ ${worker}：没有成功的发布记录（GitHub Deployments）` };
  if (relation === "yes")
    return {
      ok: true,
      line: `✓ ${worker}：部署中 ${short(deployedSha)} 已含 ${short(ours)}`,
    };
  if (relation === "no")
    return {
      ok: false,
      line: `✗ ${worker}：部署中 ${short(deployedSha)} 不含 ${short(ours)}（还没上线，或部署落后）`,
    };
  return {
    ok: false,
    line: `✗ ${worker}：本地 fetch 后仍没有部署中的提交 ${short(deployedSha)}，判不了`,
  };
}

async function deployed(sha) {
  const ours = execFileSync("git", ["rev-parse", "--verify", `${sha}^{commit}`], {
    encoding: "utf8",
  }).trim();
  const fetchOrigin = () => spawnSync("git", ["fetch", "--quiet", "origin"], { stdio: "ignore" });
  const deployedSha = latestDeployedSha();
  const relation = deployedSha ? ancestry(ours, deployedSha, { refetch: fetchOrigin }) : null;
  const verdict = deployedVerdict({ worker: "testnet", ours, deployedSha, relation });
  process.stdout.write(`${verdict.line}\n`);
  if (!verdict.ok) process.exitCode = 1;
}

// ── 红绿环 ──────────────────────────────────────────────────────────────

function selfTest() {
  const failures = [];
  let checks = 0;
  const expect = (label, actual, expected) => {
    checks += 1;
    if (actual !== expected) failures.push(`${label}：期望 ${expected}，实际 ${actual}`);
  };

  const A40 = "a".repeat(40);
  expect("asSha 合法", asSha(A40), A40);
  expect("asSha 短 sha 拒", asSha("abc"), null);
  expect("asSha 非字符串拒", asSha(undefined), null);

  // 真 git 仓库：main 线 A → B → C，分叉 X 挂在 A 上
  const repo = mkdtempSync(join(tmpdir(), "cf-builds-self-test-"));
  try {
    const git = (...args) =>
      execFileSync("git", args, {
        cwd: repo,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@t",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@t",
        },
      }).trim();
    git("init", "--quiet", "-b", "main");
    const commit = (message) => {
      git("commit", "--quiet", "--allow-empty", "--no-verify", "-m", message);
      return git("rev-parse", "HEAD");
    };
    const A = commit("A");
    const B = commit("B");
    const C = commit("C");
    git("checkout", "--quiet", "-b", "side", A);
    const X = commit("X");
    let fetched = 0;
    const options = { cwd: repo, refetch: () => (fetched += 1) };

    expect("我们的提交 = 部署中提交 → 算上线", ancestry(B, B, options), "yes");
    expect("部署中提交是后续提交（带着我们上线）→ 算上线", ancestry(B, C, options), "yes");
    expect("部署落后（部署中是我们的祖先）→ 未上线", ancestry(C, A, options), "no");
    expect("分叉（部署中提交不含我们）→ 未上线", ancestry(X, C, options), "no");
    expect("判得了时不 fetch", fetched, 0);
    expect(
      "部署中提交本地没有 → fetch 后仍无 → unknown",
      ancestry(B, "f".repeat(40), options),
      "unknown",
    );
    expect("没有对象时 fetch 一次", fetched, 1);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }

  const ours = "b".repeat(40);
  const deployedSha = "c".repeat(40);
  const verdict = (relation, sha = deployedSha) =>
    deployedVerdict({ worker: "bot", ours, deployedSha: sha, relation });
  expect("yes → 通过", verdict("yes").ok, true);
  expect("no → 不通过", verdict("no").ok, false);
  expect("unknown → 不通过（不放行判不了的）", verdict("unknown").ok, false);
  expect("没有成功发布记录 → 不通过", verdict(null, null).ok, false);

  if (failures.length > 0) {
    for (const failure of failures) console.error(`  ✗ ${failure}`);
    console.error(`✗ cf-builds --self-test：${failures.length} 条不符`);
    process.exit(1);
  }
  console.log(`✓ cf-builds --self-test：${checks} 条全符`);
}

// --worker 带值（`--worker bot` / `--worker=bot`）：deployed 已不分 Worker，兼容旧用法先摘掉再取位置参数
const argv = process.argv.slice(2);
const workerAt = argv.indexOf("--worker");
if (workerAt >= 0) argv.splice(workerAt, 2);
const [command, worker, sha] = argv.filter((arg) => !arg.startsWith("--"));
const branch =
  process.argv.find((arg) => arg.startsWith("--branch="))?.slice("--branch=".length) ?? "develop";
// Worker 名不是纯 hex，据此区分「status <sha>」与「status <worker>」
if (process.argv.includes("--self-test")) selfTest();
else if (command === "status" && (worker === undefined || /^[0-9a-f]{4,40}$/.test(worker))) {
  const target = worker ?? "";
  for (const name of workersDeployedFrom(branch)) status(name, target);
} else if (command === "status") status(worker, sha);
else if (command === "wait" && worker) await wait(worker);
else if (command === "logs" && worker && sha) logs(worker, sha);
else if (command === "retrigger" && worker && sha) retrigger(worker, sha);
else if (command === "deployed" && worker) await deployed(worker);
else {
  process.stderr.write(
    "用法：cf-builds.mjs status [sha] [--branch=develop] | status <worker> [sha] | wait <sha> | logs <worker> <sha> | retrigger <worker> <sha> | deployed <sha> [--worker bot|api] | --self-test\n",
  );
  process.exit(2);
}
