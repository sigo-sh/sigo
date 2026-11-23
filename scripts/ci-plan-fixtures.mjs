#!/usr/bin/env node
// ci-plan-fixtures.mjs — CI 判定逻辑的**红绿环**（ADR-0308 §4 / SIGLA-2503）。
//
// 覆盖三个纯函数 seam（IO 留在各脚本的 CLI 段，以真实 CI run 为证据）：
//   - scripts/ci-plan.mjs        pickBase：test / react-doctor 的 affected 基准怎么选
//   - scripts/ci-plan.mjs        needsMobileExport：build 要不要加 expo export
//   - scripts/ci-react-doctor.mjs judgeReport：react-doctor JSON 报告怎么判红
//   - scripts/ci-react-doctor.mjs renameAwareBase：在「CI runner 那样没有 git 身份」的环境里真跑一遍（临时仓库）
//   - scripts/ci-io.mjs          parseTurboLs：`turbo ls --output=json` 解析成 affected 包名（ci-plan / check 共用）
// 这些判定一旦写反就会静默变成哑闸（基准取错 = 漏测，判据放水 = 新问题溜过），所以每条
// 阳性样本都要求「必须红 / 必须取到对的提交」，并配阴性对照。
// 用法：node scripts/ci-plan-fixtures.mjs
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { parseTurboLs } from "./ci-io.mjs";
import { needsMobileExport, pickBase } from "./ci-plan.mjs";
import { judgeReport, parseRenames, renameAwareBase } from "./ci-react-doctor.mjs";

const failures = [];
const checks = [];

function record(label, ok, detail) {
  checks.push({ label, ok });
  if (!ok) failures.push(`${label} — ${detail}`);
}

function eq(label, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  record(label, a === e, `期望 ${e}，实际 ${a}`);
}

// ── pickBase ────────────────────────────────────────────────────────────
// 祖先关系用一条线性历史模拟：c1 ← c2 ← c3 ← HEAD；x9 是别的分支（force-push 前的旧提交）。
const LINE = ["c1", "c2", "c3", "head"];
// 与 `git merge-base --is-ancestor X HEAD` 同语义：HEAD 是它自己的祖先。
const isAncestor = (sha) => LINE.includes(sha);

eq(
  "PR：基准 = 与目标分支的 merge-base",
  pickBase({ event: "pull_request", head: "head", mergeBase: "c2", greenShas: [], isAncestor })
    .base,
  "c2",
);
eq(
  "PR：merge-base 算不出 → 全量（null），不许瞎猜",
  pickBase({ event: "pull_request", head: "head", mergeBase: null, greenShas: [], isAncestor })
    .base,
  null,
);
eq(
  "push：基准 = 最近一个 ci-ok 绿、且是 HEAD 祖先的提交",
  pickBase({ event: "push", head: "head", mergeBase: null, greenShas: ["c3", "c1"], isAncestor })
    .base,
  "c3",
);
eq(
  "push：跳过不在 HEAD 历史上的绿提交（force-push 掉的）",
  pickBase({ event: "push", head: "head", mergeBase: null, greenShas: ["x9", "c2"], isAncestor })
    .base,
  "c2",
);
eq(
  "push：HEAD 自己绿过（重跑）不能当基准（否则 affected 为空 = 假绿）",
  pickBase({
    event: "push",
    head: "head",
    mergeBase: null,
    greenShas: ["head", "c1"],
    isAncestor,
  }).base,
  "c1",
);
eq(
  "push：没有任何绿提交 → 全量（null）",
  pickBase({ event: "push", head: "head", mergeBase: null, greenShas: [], isAncestor }).base,
  null,
);
eq(
  "其他事件（workflow_dispatch 等）→ 全量（null）",
  pickBase({
    event: "workflow_dispatch",
    head: "head",
    mergeBase: "c2",
    greenShas: ["c3"],
    isAncestor,
  }).base,
  null,
);

// ── needsMobileExport ───────────────────────────────────────────────────
eq("mobile 在 affected 包里 → 要 export", needsMobileExport(["@sigla/perps", "mobile"]), true);
eq("affected 包不含 mobile → 不跑 export", needsMobileExport(["web", "@sigla/uikit"]), false);
eq("affected 为空 → 不跑 export", needsMobileExport([]), false);
eq("affected 未知（全量）→ 要 export", needsMobileExport(null), true);

// ── judgeReport（react-doctor --json 报告）──────────────────────────────
const report = (over = {}) => ({
  schemaVersion: 2,
  mode: "baseline",
  ok: true,
  projects: [{ directory: "apps/web", diagnostics: [], skippedChecks: [] }],
  summary: { errorCount: 0, warningCount: 0 },
  error: null,
  ...over,
});

record("阴性对照：增量无新问题 → 绿", !judgeReport(report()).red, "干净报告被判红");
record(
  "阴性对照：没有任何 project 被扫（改动不涉及 React 包）→ 绿",
  !judgeReport(report({ projects: [] })).red,
  "空报告被判红",
);
record(
  "新增 error → 红",
  judgeReport(report({ summary: { errorCount: 1, warningCount: 0 } })).red,
  "放过了新 error",
);
record(
  "新增 warning（= 分数下降的离线等价）→ 红",
  judgeReport(report({ summary: { errorCount: 0, warningCount: 2 } })).red,
  "放过了新 warning",
);
record(
  "退回全仓扫描（mode=full）→ 红，不许拿存量冒充增量",
  judgeReport(report({ mode: "full", schemaVersion: 1 })).red,
  "full 模式没被拦",
);
record(
  "baseline 退化（对照不出新旧）→ 红",
  judgeReport(report({ baselineDegraded: true })).red,
  "baselineDegraded 没被拦",
);
record(
  "lint / dead-code 没跑成（skippedChecks）→ 红，不许假「全清」",
  judgeReport(
    report({ projects: [{ directory: "apps/web", diagnostics: [], skippedChecks: ["lint"] }] }),
  ).red,
  "skippedChecks 没被拦",
);
record(
  "报告 ok=false / 有 error 字段 → 红",
  judgeReport(report({ ok: false, error: { message: "boom" } })).red,
  "失败报告被放行",
);
record("报告缺失 / 非对象 → 红", judgeReport(null).red, "null 报告被放行");
const nested = (rootDiagnostics, mobileDiagnostics) =>
  report({
    projects: [
      { directory: "/repo", diagnostics: rootDiagnostics, skippedChecks: [] },
      { directory: "/repo/apps/mobile", diagnostics: mobileDiagnostics, skippedChecks: [] },
    ],
    summary: {
      errorCount: 0,
      warningCount: rootDiagnostics.length + mobileDiagnostics.length,
    },
  });
const warn = (filePath) => ({ filePath, severity: "warning" });
record(
  "根 project 重扫子 project 的文件 → 只认子 project 那份（子 project 无新增则绿）",
  !judgeReport(nested([warn("apps/mobile/src/A.tsx")], [])).red,
  "根 project 的重复诊断被计入",
);
record(
  "子 project 自己报新增 → 红（去重不吞真新增）",
  judgeReport(nested([warn("apps/mobile/src/A.tsx")], [warn("src/A.tsx")])).red,
  "子 project 的新增被去重吞掉",
);
record(
  "根 project 自有文件（不属任何子 project）的新增 → 红",
  judgeReport(nested([warn("scripts/x.tsx")], [])).red,
  "根 project 自有文件被误丢",
);
eq(
  "parseRenames：-z name-status 解析为旧→新路径对",
  parseRenames("R098\0apps/a/X.tsx\0apps/b/X.tsx\0R100\0p/Y.ts\0q/Y.ts\0"),
  [
    { from: "apps/a/X.tsx", to: "apps/b/X.tsx" },
    { from: "p/Y.ts", to: "q/Y.ts" },
  ],
);

// ── parseTurboLs ────────────────────────────────────────────────────────
// turbo 在 JSON 前可能先打横幅 / 警告（如远程缓存 WARNING），解析须跳到第一个 `{`。
eq(
  "turbo ls：跳过 JSON 前的横幅，取 packages.items 的包名",
  parseTurboLs(
    'WARNING  Remote caching unavailable\n{"packageManager":"pnpm","packages":{"count":2,"items":[{"name":"mobile","path":"apps/mobile"},{"name":"@sigla/perps","path":"contexts/perps"}]}}',
  ),
  ["mobile", "@sigla/perps"],
);
eq(
  "turbo ls：affected 为空 → 空数组（不是全量）",
  parseTurboLs('{"packages":{"count":0,"items":[]}}'),
  [],
);
let threwOnGarbage = false;
try {
  parseTurboLs("turbo crashed");
} catch {
  threwOnGarbage = true;
}
record("turbo ls 输出不是 JSON → 抛错，不静默当作 0 个包", threwOnGarbage, "垃圾输出被当成空集");

// ── renameAwareBase：CI runner 没有 git 身份（SIG-53 复盘：本地绿、CI 报 Author identity unknown） ──
// 本机总有全局 user.name，单靠本地跑看不出来；这里在临时仓库里剥掉全局 / 系统配置并禁用身份自动推断，
// 复现 CI 环境。阴性对照：同环境下裸 commit-tree 必须失败，证明环境真的没身份。
{
  const repo = mkdtempSync(path.join(tmpdir(), "ci-plan-fixtures-git-"));
  const setup = (...args) =>
    execFileSync(
      "git",
      ["-c", "user.name=fixture", "-c", "user.email=fixture@localhost", ...args],
      {
        cwd: repo,
        encoding: "utf8",
      },
    ).trim();
  setup("init", "-q");
  writeFileSync(path.join(repo, "Old.tsx"), "export const A = 1;\n");
  setup("add", ".");
  setup("commit", "-q", "-m", "base");
  const base = setup("rev-parse", "HEAD");

  const IDENTITY_VARS = [
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
    "EMAIL",
  ];
  const saved = Object.fromEntries(
    [
      "HOME",
      "XDG_CONFIG_HOME",
      "GIT_CONFIG_GLOBAL",
      "GIT_CONFIG_NOSYSTEM",
      "GIT_CONFIG_COUNT",
      "GIT_CONFIG_KEY_0",
      "GIT_CONFIG_VALUE_0",
      ...IDENTITY_VARS,
    ].map((k) => [k, process.env[k]]),
  );
  for (const k of IDENTITY_VARS) delete process.env[k];
  Object.assign(process.env, {
    HOME: repo,
    XDG_CONFIG_HOME: repo,
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "user.useConfigOnly",
    GIT_CONFIG_VALUE_0: "true",
  });
  try {
    let bareFailed = false;
    try {
      execFileSync("git", ["commit-tree", `${base}^{tree}`, "-m", "x"], {
        cwd: repo,
        stdio: "pipe",
      });
    } catch {
      bareFailed = true;
    }
    record(
      "无身份环境：裸 commit-tree 必须失败（阴性对照）",
      bareFailed,
      "环境仍能推断出身份，复现不了 CI",
    );

    let synthetic = null;
    let error = "";
    try {
      synthetic = renameAwareBase(base, [{ from: "Old.tsx", to: "New.tsx" }], { cwd: repo });
    } catch (e) {
      error = String(e.stderr ?? e.message).split("\n")[0];
    }
    const tree = synthetic
      ? execFileSync("git", ["ls-tree", "--name-only", synthetic], {
          cwd: repo,
          encoding: "utf8",
        }).trim()
      : null;
    record(
      "renameAwareBase：无 git 身份也能合成基准，旧 blob 落到新路径",
      tree === "New.tsx",
      synthetic ? `树内容 ${JSON.stringify(tree)}` : `抛错：${error}`,
    );
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

for (const c of checks) console.log(`${c.ok ? "✓" : "✗"} ${c.label}`);

if (failures.length > 0) {
  console.error(`\n❌ CI 判定逻辑红绿环失败（${failures.length}/${checks.length} 项）：\n`);
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}

console.log(`\n✅ CI 判定逻辑红绿环 OK：${checks.length}/${checks.length} 项。`);
