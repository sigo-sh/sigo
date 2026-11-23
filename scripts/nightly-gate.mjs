#!/usr/bin/env node
// nightly-gate.mjs — nightly 红挡下一次部署（SIG-102，ADR-0316 §6）。
//
//   node scripts/nightly-gate.mjs <sha>                       查 nightly.yml 最近的判决，红则 exit 1
//   node scripts/nightly-gate.mjs <sha> --verdict-file <path> 跳过 API，直接用本地判决 JSON（fixtures / 本地演练；
//                                                             对象 = 一条判决，数组 = 多条，新在前）
//
// 判决 = nightly-ok 上传的 artifact `nightly-verdict`：{"sha","ref","result","run_url"?,"failed"?}。
// `sha` 是 nightly 实际检出验过的提交（不是 run 的 head_sha：schedule / dispatch 的 head_sha 是默认分支，不能拿来判）。
//
// 取哪些判决：nightly.yml 最近 RUN_LIMIT 条 completed run，只认受信触发——`schedule`，或 `workflow_dispatch` 且
// headBranch 是默认分支 / 受信分支（dispatch 用所选 ref 上的 nightly.yml，别的分支上的 workflow 文件可被改成恒绿）。
// 逐条取 `nightly-verdict`，sha 不在 `<trusted>`（默认 origin/develop）历史上的、没出判决的 run 忽略。
//
// 放行 / 拒绝（看全部有效判决，不只最近一条——否则指定旧 SHA 重跑出的绿能盖掉更新提交的红）：
//   - 存在红判决 R（result 非 success 都按红），R.sha 是 <sha> 的祖先（含相等），且没有绿判决 G 解除它 → exit 1
//     G 解除 R：G.sha 是 R.sha 的后代、同时是 <sha> 的祖先（修复在 <sha> 里）；同一 sha 时 G 须比 R 新。
//   - 其余（全绿 / <sha> 早于所有红，回滚到红之前的提交永远放行 / 没有任何判决）→ exit 0
// 解除红只有一条路：修好后 Actions → Nightly → Run workflow 跑绿，不设绕过开关。
//
// 退出码：0 放行 · 1 拒绝 · 2 查询失败（gh / 网络 / 权限；fail-closed，修好环境重跑——部署本身也依赖同一个 GitHub）。
//
// 🔒 在受信分支的 checkout 里跑，<sha> 与 artifact 内容只作数据（ADR-0308 §6）：sha 经 `git rev-parse --verify`
// 校验为 40 位提交才进任何命令，判决字段同样校验后才使用。
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const EXIT = { pass: 0, block: 1, error: 2 };

const SHA_RE = /^[0-9a-f]{40}$/;
const RUN_LIMIT = 30;

/**
 * 纯判定。
 * @param {{ target: string,
 *           verdicts: Array<{ sha: string, result: string, run_url?: string, failed?: string[] }>,
 *           isAncestor: (older: string, newer: string) => boolean }} input  verdicts 新在前
 * @returns {{ code: number, message: string }}
 */
export function judge({ target, verdicts, isAncestor }) {
  const short = target.slice(0, 9);
  if (verdicts.length === 0)
    return { code: EXIT.pass, message: `放行：没有任何 nightly 判决（${short}）。` };
  const where = (v) => `nightly @ ${v.sha.slice(0, 9)}${v.run_url ? `（${v.run_url}）` : ""}`;
  const blocking = verdicts.filter((red, i) => {
    if (red.result === "success" || !isAncestor(red.sha, target)) return false;
    const cleared = verdicts.some(
      (green, j) =>
        green.result === "success" &&
        isAncestor(green.sha, target) &&
        (green.sha === red.sha ? j < i : isAncestor(red.sha, green.sha)),
    );
    return !cleared;
  });
  if (blocking.length === 0) {
    const reds = verdicts.filter((v) => v.result !== "success").length;
    return {
      code: EXIT.pass,
      message:
        reds === 0
          ? `放行：最近 ${verdicts.length} 条判决全绿，最近一条 ${where(verdicts[0])}。`
          : `放行：${reds} 条红判决都已被其后的绿解除，或 ${short} 早于它们（回到红之前的版本不拦）。`,
    };
  }
  const red = blocking[0];
  const kind =
    red.result === "failure"
      ? "红"
      : `result=${JSON.stringify(red.result)}（不是 success / failure，按红处理）`;
  const jobs = red.failed?.length ? `红的 job：${red.failed.join("、")}。` : "";
  const more = blocking.length > 1 ? `另有 ${blocking.length - 1} 条未解除的红。` : "";
  return {
    code: EXIT.block,
    message:
      `拒绝：nightly 判决${kind}，${where(red)}，待部署 ${short} 不早于它，且没有覆盖它的绿判决。${jobs}${more}\n` +
      "解除：修好后 Actions → Nightly → Run workflow（可指定 SHA）跑绿；没有绕过开关。",
  };
}

/** 判决 JSON 的字段校验：sha 40 位小写十六进制，result 字符串；其余可选字段只保留已知形状。 */
export function parseVerdict(text) {
  return checkVerdict(JSON.parse(text));
}

/** 本地判决文件：对象 = 一条，数组 = 多条（新在前）。 */
export function parseVerdictFile(text) {
  const raw = JSON.parse(text);
  return Array.isArray(raw) ? raw.map(checkVerdict) : [checkVerdict(raw)];
}

function checkVerdict(raw) {
  if (!raw || typeof raw !== "object") throw new Error("判决不是对象");
  if (typeof raw.sha !== "string" || !SHA_RE.test(raw.sha))
    throw new Error("判决 sha 不是 40 位提交");
  if (typeof raw.result !== "string") throw new Error("判决缺 result");
  return {
    sha: raw.sha,
    result: raw.result,
    ref: typeof raw.ref === "string" ? raw.ref : undefined,
    run_url:
      typeof raw.run_url === "string" && /^https:\/\//.test(raw.run_url) ? raw.run_url : undefined,
    failed: Array.isArray(raw.failed) ? raw.failed.filter((x) => typeof x === "string") : undefined,
  };
}

function git(args) {
  return spawnSync("git", args, { encoding: "utf8" });
}

/** older 是 newer 的祖先（含相等）。任何错误（提交不在本地 clone 里等）按「不是」。 */
function gitIsAncestor(older, newer) {
  return git(["merge-base", "--is-ancestor", older, newer]).status === 0;
}

/** 祖先判断两两成对调 git，最多 RUN_LIMIT² 次：按 (older, newer) 缓存。 */
function memo(isAncestor) {
  const cache = new Map();
  return (older, newer) => {
    const key = `${older}..${newer}`;
    if (!cache.has(key)) cache.set(key, isAncestor(older, newer));
    return cache.get(key);
  };
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
}

/**
 * 受信触发：schedule（只用默认分支上的 nightly.yml），或 workflow_dispatch 且 headBranch 在 allowedBranches 里
 * （dispatch 用所选 ref 上的 workflow 文件，别的分支可以改 nightly.yml 造假判决）。
 */
export function isTrustedRun(run, allowedBranches) {
  if (run.event === "schedule") return true;
  return run.event === "workflow_dispatch" && allowedBranches.includes(run.headBranch);
}

/** 从 nightly.yml 最近的 completed run 里取全部受信、sha 在 trusted 历史上的判决（新在前）。 */
export function fetchVerdicts({ trusted, repo }) {
  const repoArgs = repo ? ["-R", repo] : [];
  const defaultBranch = gh([
    "repo",
    "view",
    ...(repo ? [repo] : []),
    "--json",
    "defaultBranchRef",
    "-q",
    ".defaultBranchRef.name",
  ]).trim();
  if (!defaultBranch) throw new Error("查不到仓库默认分支");
  const allowedBranches = [defaultBranch, trusted.replace(/^origin\//, "")];
  const runs = JSON.parse(
    gh([
      "run",
      "list",
      ...repoArgs,
      "-w",
      "nightly.yml",
      "--status",
      "completed",
      "-L",
      String(RUN_LIMIT),
      "--json",
      "databaseId,url,headBranch,event",
    ]),
  );
  const verdicts = [];
  for (const run of runs) {
    if (!isTrustedRun(run, allowedBranches)) {
      console.error(`忽略 run ${run.databaseId}：触发 ${run.event} @ ${run.headBranch} 不受信。`);
      continue;
    }
    const dir = mkdtempSync(join(tmpdir(), "nightly-verdict-"));
    try {
      try {
        gh([
          "run",
          "download",
          String(run.databaseId),
          ...repoArgs,
          "-n",
          "nightly-verdict",
          "-D",
          dir,
        ]);
      } catch (error) {
        // 被取消 / 提前失败的 run 没有判决 artifact，或 artifact 已过期：跳过这一条（不影响其余判决）。
        if (
          /no artifact|not found|expired|no valid artifacts/i.test(
            `${error.stderr ?? ""}${error.message}`,
          )
        )
          continue;
        throw error;
      }
      let verdict;
      try {
        verdict = parseVerdict(readFileSync(join(dir, "nightly-verdict.json"), "utf8"));
      } catch (error) {
        console.error(`忽略 run ${run.databaseId} 的畸形判决：${error.message}`);
        continue;
      }
      if (!gitIsAncestor(verdict.sha, trusted)) continue; // 临时分支 / SHA 上的 dispatch
      verdicts.push({ ...verdict, run_url: verdict.run_url ?? run.url });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  return verdicts;
}

function writeSummary(code, message) {
  const file = process.env["GITHUB_STEP_SUMMARY"];
  if (!file) return;
  appendFileSync(
    file,
    `### nightly gate ${code === EXIT.pass ? "✅ 放行" : "❌ 拒绝"}\n\n${message}\n`,
  );
}

function resolveTarget(arg) {
  if (!arg)
    throw new Error("用法：nightly-gate.mjs <sha> [--verdict-file <path>] [--trusted <ref>]");
  const r = git(["rev-parse", "--verify", `${arg}^{commit}`]);
  const sha = r.stdout.trim();
  if (r.status !== 0 || !SHA_RE.test(sha)) throw new Error(`${arg} 不是本地 clone 里的提交`);
  return sha;
}

function main(argv) {
  const opt = (name) => {
    const at = argv.indexOf(name);
    return at === -1 ? undefined : argv[at + 1];
  };
  const target = resolveTarget(
    argv.find((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--")),
  );
  const verdictFile = opt("--verdict-file");
  const trusted = opt("--trusted") ?? "origin/develop";
  let verdicts;
  try {
    if (verdictFile) {
      // 与 API 路径同口径：判决 sha 不在受信分支历史上（临时分支的 dispatch）一律忽略。
      verdicts = parseVerdictFile(readFileSync(resolve(verdictFile), "utf8")).filter((v) => {
        if (gitIsAncestor(v.sha, trusted)) return true;
        console.log(`忽略判决：${v.sha.slice(0, 9)} 不在 ${trusted} 历史上。`);
        return false;
      });
    } else {
      verdicts = fetchVerdicts({ trusted, repo: process.env["GITHUB_REPOSITORY"] });
    }
  } catch (error) {
    const message = `查询 nightly 判决失败（fail-closed，修好环境重跑）：${error.stderr?.trim?.() || error.message}`;
    console.error(`✗ nightly-gate：${message}`);
    writeSummary(EXIT.error, message);
    process.exit(EXIT.error);
  }
  const { code, message } = judge({ target, verdicts, isAncestor: memo(gitIsAncestor) });
  console.log(`${code === EXIT.pass ? "✓" : "✗"} nightly-gate：${message}`);
  writeSummary(code, message);
  process.exit(code);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`✗ nightly-gate：${error.message}`);
    process.exit(EXIT.error);
  }
}
