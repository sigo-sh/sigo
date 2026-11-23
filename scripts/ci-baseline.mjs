#!/usr/bin/env node
// ci-baseline.mjs — 查 develop / 指定提交的 CI 结论并给红灯出分诊汇总（ADR-0308；SIGLA-2507）。
// agent 流水线不依赖它（ADR-0308 §10，2026-11-18 修订）：它是排查工具与 CI 红接手 agent 的入口。
//
//   node scripts/ci-baseline.mjs              查 origin/develop 最新提交的 ci.yml run（= ci-ok 结论）
//   node scripts/ci-baseline.mjs --sha <sha>  查指定提交的任意 ci.yml run（不限分支 / 事件；演示 / 排查用）
//   node scripts/ci-baseline.mjs --self-test  判定逻辑红绿环（进 CI fixtures job，自动发现）
//
// 退出码：
//   0 绿
//   1 红：基线红
//   2 缺失：这个提交没有 ci.yml 的 push run（被取消 / 还没触发 / workflow 没跑）——不算绿
//   3 进行中：CI 还在跑
//   4 查询失败：gh 不可用 / 网络 / 权限——不算绿，修好环境再查
//
// 红时顺带打印失败 job 里闸自己写的汇总行（`✗` / `❌` 起头 + 其后几行细节），一次调用即可分诊；
// 整份日志（fixtures 单 job 可达数十万行）只在汇总不够时再 `gh run view <id> --log-failed` 去翻。
//
// 「run conclusion=success ⇔ ci-ok 绿」与 scripts/ci-plan.mjs 同口径：ci-ok 只在整条 run 被取消时跳过，
// 其余任何依赖 job 非 success 都会让 ci-ok（从而整条 run）红。
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const EXIT = { green: 0, red: 1, missing: 2, pending: 3, error: 4 };

/**
 * 判一个提交的基线。runs = 该提交在 develop 上 push 事件的 ci.yml run（GitHub API 顺序：新→旧）。
 * 返回 { code, message }。
 * @param {{ sha: string, ref?: string, runs: Array<{ status: string, conclusion: string | null, html_url: string }> }} input
 */
export function judgeBaseline({ sha, runs, ref = "develop" }) {
  const short = `${ref} ${sha.slice(0, 9)}`;
  const latest = runs[0];
  if (!latest)
    return {
      code: EXIT.missing,
      message: `${short} 没有 ci.yml 的 push run：CI 还没触发或没跑。不算绿，等它出现再查。`,
    };
  const link = latest.html_url;
  if (latest.status !== "completed")
    return {
      code: EXIT.pending,
      message: `${short} 的 CI 还在跑（${latest.status}）：${link}`,
    };
  if (latest.conclusion === "success")
    return { code: EXIT.green, message: `${short} 基线绿（ci-ok）：${link}` };
  if (latest.conclusion === "cancelled")
    return {
      code: EXIT.missing,
      message: `${short} 的 CI 被取消（ci-ok 跳过，不算绿）：${link}\n重跑这条 run 或等下一个提交的结论。`,
    };
  return {
    code: EXIT.red,
    message:
      `${short} 基线红（${latest.conclusion}）：${link}\n` +
      "按 push skill 分诊表修，修复提交挂引入红灯的原票号。",
  };
}

/** `gh run view --log-failed` 每行形如 `job\tstep\t<ISO 时间> 内容`，剥成 { job, text }。 */
function parseLogLine(line) {
  const parts = line.split("\t");
  if (parts.length < 3) return null;
  return {
    job: parts[0],
    text: parts
      .slice(2)
      .join("\t")
      .replace(/^\S+Z ?/, ""),
  };
}

/**
 * 从失败日志里挑出闸自己写的汇总：`✗` / `❌` 起头的行（阴性对照自报的「✗ …阴性…」不算）
 * 及每条 `❌` 后的 `context` 行细节（目录形态这类闸把点名放在 ❌ 下方）。按 job 分组、去重、限量。
 * @returns {string[]}
 */
export function summarizeFailedLog(text, { context = 4, limit = 40 } = {}) {
  const rows = text.split("\n").map(parseLogLine).filter(Boolean);
  const picked = [];
  const seen = new Set();
  rows.forEach((row, i) => {
    const t = row.text.trimEnd();
    if (!/^(✗|❌)/.test(t) || seen.has(row.job + t)) return;
    seen.add(row.job + t);
    picked.push(`[${row.job}] ${t}`);
    if (!t.startsWith("❌")) return;
    for (const next of rows.slice(i + 1, i + 1 + context)) {
      if (next.job === row.job && next.text.trim())
        picked.push(`[${row.job}]   ${next.text.trim()}`);
    }
  });
  return picked.slice(0, limit);
}

// ── CLI（IO 段）─────────────────────────────────────────────────────────

/** origin 上 develop 的最新提交：ls-remote 直读远端，不依赖本地 fetch 新旧。 */
function remoteDevelopSha() {
  const out = execFileSync("git", ["ls-remote", "origin", "refs/heads/develop"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const sha = out.split(/\s+/)[0];
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`ls-remote 没拿到 develop 提交：${out.trim()}`);
  return sha;
}

/** onlyDevelopPush=false（--sha 排查模式）时不限分支 / 事件，取该提交的全部 ci.yml run。 */
function fetchRuns(sha, onlyDevelopPush) {
  const filter = onlyDevelopPush ? "branch=develop&event=push&" : "";
  const out = execFileSync(
    "gh",
    [
      "api",
      `repos/{owner}/{repo}/actions/workflows/ci.yml/runs?${filter}head_sha=${sha}&per_page=20`,
      "--jq",
      "[.workflow_runs[] | {id, status, conclusion, html_url}]",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  return JSON.parse(out);
}

/** 红时的分诊汇总；取日志失败只提示、不改退出码。 */
function printFailureSummary(runId) {
  try {
    const log = execFileSync("gh", ["run", "view", String(runId), "--log-failed"], {
      encoding: "utf8",
      maxBuffer: 1024 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const lines = summarizeFailedLog(log);
    console.error("\n── 失败汇总（闸自报的 ✗ / ❌ 行）");
    console.error(lines.length > 0 ? lines.join("\n") : "  （没抓到汇总行，翻整份日志）");
  } catch (error) {
    console.error(`\n（取失败日志未成：${error.message.split("\n")[0]}）`);
  }
  console.error(`整份：gh run view ${runId} --log-failed`);
}

function cli(argv) {
  const shaFlag = argv.indexOf("--sha");
  let sha;
  let runs;
  try {
    if (shaFlag >= 0 && !argv[shaFlag + 1]) throw new Error("--sha 缺参数");
    // API 的 head_sha 只认完整 40 位
    sha =
      shaFlag >= 0
        ? execFileSync("git", ["rev-parse", "--verify", `${argv[shaFlag + 1]}^{commit}`], {
            encoding: "utf8",
            stdio: ["ignore", "pipe", "pipe"],
          }).trim()
        : remoteDevelopSha();
    runs = fetchRuns(sha, shaFlag < 0);
  } catch (error) {
    const detail = error.stderr?.toString().trim() || error.message;
    console.error(`✗ ci-baseline：查询失败，不算绿——${detail}`);
    console.error("  检查 gh auth status / 网络后重查；查不到结论时不当绿处理。");
    process.exit(EXIT.error);
  }
  const { code, message } = judgeBaseline({ sha, runs, ref: shaFlag >= 0 ? "提交" : "develop" });
  if (code === EXIT.green) console.log(`✓ ${message}`);
  else console.error(`✗ ${message}`);
  if (code === EXIT.red && runs[0]?.id) printFailureSummary(runs[0].id);
  process.exit(code);
}

// ── 红绿环 ──────────────────────────────────────────────────────────────

function selfTest() {
  const failures = [];
  const SHA = "abc1234def";
  const run = (status, conclusion, n = 1) => ({
    status,
    conclusion,
    html_url: `https://github.com/o/r/actions/runs/${n}`,
  });
  const cases = [
    ["成功 → 绿", [run("completed", "success")], EXIT.green],
    ["失败 → 红", [run("completed", "failure")], EXIT.red],
    ["超时 → 红", [run("completed", "timed_out")], EXIT.red],
    ["没有 run → 缺失", [], EXIT.missing],
    ["被取消（ci-ok 跳过）→ 缺失，不算绿", [run("completed", "cancelled")], EXIT.missing],
    ["排队中 → 进行中", [run("queued", null)], EXIT.pending],
    ["运行中 → 进行中", [run("in_progress", null)], EXIT.pending],
    // 同一提交多次 run（重跑 / 手动重推）：以最新那次为准
    [
      "最新绿、旧红 → 绿",
      [run("completed", "success", 2), run("completed", "failure", 1)],
      EXIT.green,
    ],
    [
      "最新红、旧绿 → 红",
      [run("completed", "failure", 2), run("completed", "success", 1)],
      EXIT.red,
    ],
    [
      "最新在跑、旧红 → 进行中",
      [run("in_progress", null, 2), run("completed", "failure", 1)],
      EXIT.pending,
    ],
  ];
  for (const [label, runs, expected] of cases) {
    let got;
    try {
      got = judgeBaseline({ sha: SHA, runs });
    } catch (error) {
      failures.push(`${label}：抛错 ${error.message}`);
      continue;
    }
    if (got.code !== expected) failures.push(`${label}：期望退出码 ${expected}，实际 ${got.code}`);
    // 提示必须点名提交；有 run 时必须带链接（流水线要把它贴进证据 / 暂停说明）
    if (!got.message.includes(SHA.slice(0, 9))) failures.push(`${label}：提示没点名提交`);
    if (runs.length > 0 && !got.message.includes(runs[0].html_url))
      failures.push(`${label}：提示没带最新 run 链接`);
  }
  // 失败日志汇总：挑 ✗ / ❌ 行，❌ 带下方细节，丢噪音行
  const log = [
    "gates\tstep\t2026-11-17T22:00:52.6511294Z ❌ 单层欠结构化：以下目录一层里堆的文件数超过了它的上限。",
    "gates\tstep\t2026-11-17T22:00:52.6512254Z ",
    "gates\tstep\t2026-11-17T22:00:52.6512685Z   apps/mobile/src/screens/trade",
    "gates\tstep\t2026-11-17T22:00:52.6513288Z     22 个文件平铺在同一层（上限 20）",
    "gates\tstep\t2026-11-17T22:01:09.8512932Z ✗ 架构审计 1/17 红：装配层目录形态",
    "fixtures\tstep\t2026-11-17T22:23:52.8144743Z ✅ 进程环境优先",
    "fixtures\tstep\t2026-11-17T22:24:19.0804762Z ✗ ci-fixtures 3/47 红：arch:rule-fixtures",
  ].join("\n");
  const summary = summarizeFailedLog(log).join("\n");
  for (const want of [
    "screens/trade",
    "22 个文件",
    "[gates] ✗ 架构审计",
    "[fixtures] ✗ ci-fixtures",
  ])
    if (!summary.includes(want)) failures.push(`失败汇总缺「${want}」`);
  if (summary.includes("进程环境优先")) failures.push("失败汇总混进了 ✅ 噪音行");
  if (failures.length > 0) {
    console.error(`✗ ci-baseline --self-test：${failures.length} 条不符`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  console.log(`✓ ci-baseline --self-test：${cases.length} 条全符`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes("--self-test")) selfTest();
  else cli(process.argv.slice(2));
}
