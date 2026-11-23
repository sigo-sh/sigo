#!/usr/bin/env node
// nightly-gate-fixtures.mjs — `scripts/nightly-gate.mjs`（nightly 红挡部署）的红绿环（SIG-102）。
//
// 临时 git 仓库造一条 develop 线 c1←c2←c3←c4 与一条 side 分支（不在 develop 上），
// 用 `--verdict-file` 钉死判定矩阵；再用 PATH 上的假 `gh` 走一遍 API 路径（看全部受信判决、
// 跳过没有 artifact / 不在 develop 上 / 不受信触发的 run、gh 失败 fail-closed）。
//   红 + 目标在其后 → 拒；红 + 目标就是红的提交 → 拒；红 + 目标早于它 → 放；绿 → 放；
//   无判决 → 放；判决 sha 不在 develop 上 → 忽略；畸形判决 / result 不明 → 不放行；
//   新红 + 旧提交上的绿（指定 SHA 重跑）→ 拒；红后其后代（≤ 目标）绿 → 放；同 sha 新红盖旧绿 → 拒；
//   dispatch 只认默认分支 / develop 上的 nightly.yml。
// 用法：node scripts/nightly-gate-fixtures.mjs（经根脚本 `ci:nightly-gate:fixtures` 被 ci-fixtures.mjs 自动发现）
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const GATE = resolve(import.meta.dirname, "nightly-gate.mjs");
const failures = [];
let total = 0;

function record(label, ok, detail = "") {
  total += 1;
  if (!ok) failures.push(`${label}${detail ? ` — ${detail}` : ""}`);
}

const root = mkdtempSync(join(tmpdir(), "nightly-gate-fixtures-"));
const repo = join(root, "repo");
mkdirSync(repo);

function git(...args) {
  const r = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}：${r.stderr}`);
  return r.stdout.trim();
}

function commit(name) {
  writeFileSync(join(repo, name), name);
  git("add", name);
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", name);
  return git("rev-parse", "HEAD");
}

function run(args, { env = {}, summary } = {}) {
  const summaryFile = join(root, "summary.md");
  writeFileSync(summaryFile, "");
  const r = spawnSync("node", [GATE, ...args], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, GITHUB_STEP_SUMMARY: summary ?? summaryFile, ...env },
  });
  return {
    code: r.status,
    out: `${r.stdout}${r.stderr}`,
    summary: readFileSync(summaryFile, "utf8"),
  };
}

try {
  git("init", "-q", "-b", "develop");
  const c1 = commit("c1");
  const c2 = commit("c2");
  const c3 = commit("c3");
  const c4 = commit("c4");
  git("checkout", "-q", "-b", "side", c2);
  const s1 = commit("s1"); // 只在临时分支上
  git("checkout", "-q", "develop");

  let n = 0;
  const verdictFile = (v) => {
    const file = join(root, `verdict-${(n += 1)}.json`);
    writeFileSync(file, typeof v === "string" ? v : JSON.stringify(v));
    return file;
  };
  const gate = (target, v, extra = []) =>
    run([target, "--verdict-file", verdictFile(v), "--trusted", "develop", ...extra]);

  // ── 判定矩阵（--verdict-file）
  const red = {
    sha: c2,
    ref: "develop",
    result: "failure",
    run_url: "https://example.test/run/1",
    failed: ["e2e", "test"],
  };
  let r = gate(c4, red);
  record("红 + 目标在其后 → 拒", r.code === 1, r.out);
  record(
    "拒绝：summary 写 run 链接与红的 job",
    r.summary.includes("https://example.test/run/1") &&
      r.summary.includes("e2e") &&
      r.summary.includes("拒绝"),
    r.summary,
  );
  r = gate(c2, red);
  record("红 + 目标就是红的提交 → 拒", r.code === 1, r.out);
  r = gate(c1, red);
  record("红 + 目标早于它 → 放", r.code === 0, r.out);
  r = gate(c4, { sha: c3, ref: "develop", result: "success" });
  record("绿 → 放", r.code === 0, r.out);
  r = run([c4, "--trusted", "develop", "--verdict-file", join(root, "不存在.json")]);
  record("verdict 文件读不到 → 不放行（fail-closed）", r.code === 2, r.out);

  // 判决 sha 不在 develop 上：红的临时分支 dispatch 被忽略，等同无判决 → 放
  r = gate(c4, { sha: s1, ref: "side", result: "failure" });
  record("判决 sha 不在 develop 上 → 忽略放行", r.code === 0 && r.out.includes("忽略判决"), r.out);

  // 畸形 / 不明判决不放行
  r = gate(c4, "not json");
  record("畸形判决（非 JSON）→ 不放行", r.code === 2, r.out);
  r = gate(c4, { sha: "abc", result: "failure" });
  record("判决 sha 不是 40 位 → 不放行", r.code === 2, r.out);
  r = gate(c4, { sha: c3, result: "cancelled" });
  record("result 不是 success / failure → 按红拒", r.code === 1, r.out);

  // 多条判决（数组，新在前）：不能只看最近一条
  const R = (sha) => ({ sha, result: "failure" });
  const G = (sha) => ({ sha, result: "success" });
  r = gate(c4, [G(c1), R(c3)]);
  record(
    "新红 + 旧提交上的绿（重跑旧 SHA）→ 拒",
    r.code === 1 && r.out.includes(c3.slice(0, 9)),
    r.out,
  );
  r = gate(c4, [G(c4), R(c3)]);
  record("红后其后代绿（= 目标）→ 放", r.code === 0, r.out);
  r = gate(c4, [G(c3), R(c3)]);
  record("红后同 sha 跑绿 → 放", r.code === 0, r.out);
  r = gate(c4, [R(c3), G(c3)]);
  record("同 sha 新红盖旧绿 → 拒", r.code === 1, r.out);
  r = gate(c3, [G(c4), R(c2)]);
  record("绿在目标之后（修复不在目标里）→ 拒", r.code === 1, r.out);
  r = gate(c4, [G(c4), R(c3), R(c1)]);
  record("多条红都被其后代绿解除 → 放", r.code === 0, r.out);
  r = gate(c4, [R(c3), G(c2), R(c1)]);
  record("旧红已解除、新红未解除 → 拒", r.code === 1 && r.out.includes(c3.slice(0, 9)), r.out);
  r = gate(c4, [G(s1), R(c3)]);
  record("临时分支上的绿不解除 develop 上的红 → 拒", r.code === 1, r.out);

  // 目标 sha 校验：不是本地提交不进任何命令
  r = run(["--trusted", "develop", "$(touch pwned)"]);
  record(
    "目标不是提交 → 报错且不执行",
    r.code === 2 && !readFileSyncSafe(join(repo, "pwned")),
    r.out,
  );

  // ── API 路径（假 gh）
  const bin = join(root, "bin");
  mkdirSync(bin);
  const ghDir = join(root, "gh-data");
  mkdirSync(ghDir);
  // repo view → 默认分支 main；run list → runs.json；run download <id> → 拷 <id>.json 为 nightly-verdict.json（缺文件模拟「no valid artifacts」）；FAIL=1 → 失败
  writeFileSync(
    join(bin, "gh"),
    `#!/bin/sh
dir="${ghDir}"
[ -n "$GH_FAKE_FAIL" ] && { echo "HTTP 502" >&2; exit 1; }
if [ "$1" = "repo" ] && [ "$2" = "view" ]; then echo main; exit 0; fi
if [ "$1" = "run" ] && [ "$2" = "list" ]; then cat "$dir/runs.json"; exit 0; fi
if [ "$1" = "run" ] && [ "$2" = "download" ]; then
  id="$3"; out=""
  while [ $# -gt 0 ]; do [ "$1" = "-D" ] && out="$2"; shift; done
  if [ -f "$dir/$id.json" ]; then cp "$dir/$id.json" "$out/nightly-verdict.json"; exit 0; fi
  echo "no valid artifacts found to download" >&2; exit 1
fi
exit 1
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  const api = (runs, verdicts, target, env = {}) => {
    writeFileSync(
      join(ghDir, "runs.json"),
      JSON.stringify(
        runs.map((run) => {
          const {
            id,
            event = "schedule",
            headBranch = "main",
          } = typeof run === "number" ? { id: run } : run;
          return { databaseId: id, url: `https://example.test/run/${id}`, event, headBranch };
        }),
      ),
    );
    for (const [id, v] of Object.entries(verdicts))
      writeFileSync(join(ghDir, `${id}.json`), JSON.stringify(v));
    return run([target, "--trusted", "develop"], {
      env: { PATH: `${bin}:${process.env.PATH}`, ...env },
    });
  };
  rmSync(ghDir, { recursive: true });
  mkdirSync(ghDir);

  r = api(
    [30, 20, 10],
    { 20: { sha: c3, result: "failure" }, 10: { sha: c1, result: "success" } },
    c4,
  );
  record(
    "API：跳过没有 artifact 的 run，红未被解除 → 拒",
    r.code === 1 && r.out.includes("example.test/run/20"),
    r.out,
  );
  rmSync(ghDir, { recursive: true });
  mkdirSync(ghDir);
  r = api([30, 20], { 30: { sha: s1, result: "failure" }, 20: { sha: c3, result: "success" } }, c4);
  record(
    "API：最新判决的 sha 不在 develop 上 → 忽略，其余全绿 → 放",
    r.code === 0 && r.out.includes("全绿"),
    r.out,
  );
  rmSync(ghDir, { recursive: true });
  mkdirSync(ghDir);
  r = api([30, 20], { 30: { sha: c1, result: "success" }, 20: { sha: c3, result: "failure" } }, c4);
  record(
    "API：新 run 重跑旧 SHA 出绿，盖不掉更新提交的红 → 拒",
    r.code === 1 && r.out.includes("example.test/run/20"),
    r.out,
  );
  rmSync(ghDir, { recursive: true });
  mkdirSync(ghDir);
  r = api(
    [40, 30, 20], // 30 没有 artifact
    { 40: { sha: c1, result: "success" }, 20: { sha: c3, result: "failure" } },
    c4,
  );
  record("API：中间夹没有 artifact 的 run，不回退到旧判决 → 拒", r.code === 1, r.out);
  rmSync(ghDir, { recursive: true });
  mkdirSync(ghDir);
  r = api(
    [
      { id: 30, event: "workflow_dispatch", headBranch: "evil" },
      { id: 20, event: "schedule" },
    ],
    { 30: { sha: c4, result: "success" }, 20: { sha: c3, result: "failure" } },
    c4,
  );
  record(
    "API：别的分支上 dispatch 的绿（改过的 nightly.yml）不认 → 拒",
    r.code === 1 && r.out.includes("不受信"),
    r.out,
  );
  r = api(
    [
      { id: 30, event: "workflow_dispatch", headBranch: "develop" },
      { id: 20, event: "schedule" },
    ],
    { 30: { sha: c4, result: "success" }, 20: { sha: c3, result: "failure" } },
    c4,
  );
  record("API：develop 上 dispatch 的绿解除红 → 放", r.code === 0, r.out);
  r = api(
    [
      { id: 30, event: "workflow_dispatch", headBranch: "main" },
      { id: 20, event: "schedule" },
    ],
    { 30: { sha: c4, result: "success" }, 20: { sha: c3, result: "failure" } },
    c4,
  );
  record("API：默认分支上 dispatch 的绿解除红 → 放", r.code === 0, r.out);
  r = api(
    [
      { id: 30, event: "push", headBranch: "develop" },
      { id: 20, event: "schedule" },
    ],
    { 30: { sha: c4, result: "success" }, 20: { sha: c3, result: "failure" } },
    c4,
  );
  record("API：非 schedule / dispatch 触发不认 → 拒", r.code === 1, r.out);
  rmSync(ghDir, { recursive: true });
  mkdirSync(ghDir);
  r = api([], {}, c4);
  record(
    "API：没有任何 run → 放行并在 summary 记一行",
    r.code === 0 && r.summary.includes("没有任何 nightly 判决"),
    r.summary,
  );
  r = api([5], {}, c4);
  record("API：run 都没有 artifact → 视同无判决 → 放", r.code === 0, r.out);
  r = api([5], {}, c4, { GH_FAKE_FAIL: "1" });
  record(
    "API：gh 失败 → fail-closed（exit 2）并写 summary",
    r.code === 2 && r.summary.includes("拒绝"),
    r.out,
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}

function readFileSyncSafe(file) {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

if (failures.length > 0) {
  console.error(`✗ nightly-gate-fixtures：${failures.length}/${total} 条不符`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.log(`✓ nightly-gate-fixtures：${total} 条全符`);
