#!/usr/bin/env node
// ci-required.mjs — CI「闸存在性」登记表与检查（ADR-0333 §6，SIG-123）。
//
// 背景：f2bf05459 删光 workflow 后空转约 18 天无人发现。清单必须在仓内、由闸比对：
// workflow 文件被删 / job 被删 / 聚合 job 漏 needs / 触发条件被删 / 新增 job 没登记，全部红。
// `.github/workflows/*.yml` 每个文件必须在 REQUIRED 或 UNMANAGED（带理由）里二选一，新增文件没登记也红。
//
// 新增 / 删除 CI job 与 workflow 须同提交改下面的 REQUIRED（或 UNMANAGED）。
// 用法：node scripts/ci-required.mjs              检查当前树
//       node scripts/ci-required.mjs --self-test  红绿环（每种退化都必须红）
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { parse } from "yaml";

const REPO_ROOT = resolve(import.meta.dirname, "..");

/**
 * 登记表：workflow 文件 → { jobs, aggregator?, triggers }。
 * - jobs：该文件的**全部** job（未登记的 job 红）。字符串 = 进聚合；`{ name, aggregate: false }` = 显式不进聚合。
 *   聚合 job 自身也要列在 jobs 里（自动视为不进自己的 needs）。
 * - aggregator：汇总 job 名；其 `needs` 必须 ⊇ 登记的进聚合 job，且 ⊆ 该 workflow 的 job 集合。
 * - triggers：`on:` 下必须存在的事件名。
 */
export const REQUIRED = {
  ".github/workflows/ci.yml": {
    jobs: [
      "gates",
      "typecheck",
      "lint",
      "build",
      "react-doctor",
      "contract-compat",
      "fixtures",
      "changes",
      "key-vault-rust",
      "workers",
      "ci-ok",
      // 只在 develop push 且 ci-ok 绿后调 release.yml，本身依赖 ci-ok，不进聚合。
      { name: "release-testnet", aggregate: false },
    ],
    aggregator: "ci-ok",
    triggers: ["push", "pull_request"],
  },
  ".github/workflows/nightly.yml": {
    // weights 进 needs 只为在结果表里可见；判决（nightly-verdict）不算它，见 nightly.yml。
    jobs: ["test-plan", "test", "weights", "e2e", "nightly-ok"],
    aggregator: "nightly-ok",
    triggers: ["schedule", "workflow_dispatch"],
  },
  ".github/workflows/key-vault-rust.yml": {
    jobs: ["rust"],
    triggers: ["workflow_call", "schedule", "workflow_dispatch"],
  },
  // 定时审计（ADR-0333 §7）：红了只发通知，不进任何聚合闸，故没有 aggregator。
  ".github/workflows/security-audit.yml": {
    jobs: ["audit"],
    triggers: ["schedule", "workflow_dispatch"],
  },
  // 有序发布管线（ADR-0318）：ci.yml 的 release-testnet 经 workflow_call 调它；手动补发 / mainnet 渐进 / 回退走 workflow_dispatch。
  ".github/workflows/release.yml": {
    jobs: ["bundle", "deploy", "deploy-mainnet", "rollback-testnet", "rollback-mainnet"],
    triggers: ["workflow_call", "workflow_dispatch"],
  },
  // mainnet 部署门（ADR-0308 §6）：只人工触发，Run = 审批。
  ".github/workflows/deploy-mainnet.yml": {
    jobs: ["advance"],
    triggers: ["workflow_dispatch"],
  },
  // 线上漂移对账（ADR-0318 §7）：每 30 分钟对比公开探针与最近一条成功 Deployment。
  ".github/workflows/release-drift.yml": {
    jobs: ["drift"],
    triggers: ["schedule", "workflow_dispatch"],
  },
  // Polymarket 常量 / 响应形状漂移（ADR-0308 §5）：定时 + 相关 PR，不进 ci-ok。
  ".github/workflows/polymarket-drift.yml": {
    jobs: ["drift", "contract-gates"],
    triggers: ["schedule", "workflow_dispatch", "pull_request"],
  },
  // 桌面壳冒烟（ADR-0210 §8）：按 paths 过滤的 push / PR + 每周定时。
  ".github/workflows/desktop.yml": {
    jobs: ["smoke"],
    triggers: ["schedule", "workflow_dispatch", "pull_request", "push"],
  },
  // 桌面发版（ADR-0210 §7）：只手动触发，plan → renderer → package → publish → record-release（登记 releases.json 开 PR，ADR-0357）。
  ".github/workflows/desktop-release.yml": {
    jobs: ["plan", "renderer", "package", "publish", "record-release"],
    triggers: ["workflow_dispatch"],
  },
};

/**
 * 显式不管的 workflow 文件 → 理由（非空）。`.github/workflows/` 下的文件要么进 REQUIRED，要么进这里；
 * 两边都没有 = 新增了没人盯的 workflow，红。现有文件全部进了 REQUIRED，故为空。
 * @type {Record<string, string>}
 */
export const UNMANAGED = {};

export const WORKFLOWS_DIR = ".github/workflows";

/** `on:` 在 YAML 1.1 里会被解析成布尔 true，yaml@2 默认 1.2 不会；两种键都认。 */
function triggerNames(doc) {
  const on = doc?.on ?? doc?.[true];
  if (typeof on === "string") return [on];
  if (Array.isArray(on)) return on;
  if (on && typeof on === "object") return Object.keys(on);
  return [];
}

const jobName = (entry) => (typeof entry === "string" ? entry : entry.name);

/**
 * 纯函数：对着 `readWorkflow(file)`（返回 YAML 文本，文件不存在返回 null）逐项比对，返回红项列表。
 */
export function checkRegistry(registry, readWorkflow) {
  const problems = [];
  for (const [file, spec] of Object.entries(registry)) {
    const text = readWorkflow(file);
    if (text == null) {
      problems.push(
        `${file}：workflow 文件不存在（被删？恢复它，或同提交改 scripts/ci-required.mjs 登记表）`,
      );
      continue;
    }
    let doc;
    try {
      doc = parse(text);
    } catch (error) {
      problems.push(`${file}：YAML 解析失败（${error.message.split("\n")[0]}）`);
      continue;
    }
    const jobs = doc?.jobs && typeof doc.jobs === "object" ? doc.jobs : {};
    const actual = new Set(Object.keys(jobs));
    const registered = spec.jobs.map(jobName);

    for (const name of registered) {
      if (!actual.has(name)) problems.push(`${file}：登记的 job「${name}」不存在`);
    }
    for (const name of actual) {
      if (!registered.includes(name))
        problems.push(
          `${file}：出现未登记的 job「${name}」（同提交加进 scripts/ci-required.mjs 登记表）`,
        );
    }

    if (spec.aggregator) {
      const aggregator = spec.aggregator;
      if (!actual.has(aggregator)) {
        problems.push(`${file}：聚合 job「${aggregator}」不存在`);
      } else {
        const rawNeeds = jobs[aggregator]?.needs;
        const needs = new Set(
          rawNeeds == null ? [] : Array.isArray(rawNeeds) ? rawNeeds : [rawNeeds],
        );
        const mustAggregate = spec.jobs
          .filter((entry) => typeof entry === "string" || entry.aggregate !== false)
          .map(jobName)
          .filter((name) => name !== aggregator);
        for (const name of mustAggregate) {
          if (actual.has(name) && !needs.has(name))
            problems.push(
              `${file}：聚合 job「${aggregator}」的 needs 漏了「${name}」（它红了也挡不住部署）`,
            );
        }
        for (const name of needs) {
          if (!actual.has(name))
            problems.push(`${file}：聚合 job「${aggregator}」的 needs 里有不存在的 job「${name}」`);
        }
      }
    }

    const triggers = new Set(triggerNames(doc));
    for (const trigger of spec.triggers) {
      if (!triggers.has(trigger)) problems.push(`${file}：触发条件缺「${trigger}」`);
    }
  }
  return problems;
}

/**
 * 纯函数：目录里的 workflow 文件 × 登记表 × UNMANAGED → 红项。
 * @param {string[]} files  `.github/workflows/` 下的 `*.yml` / `*.yaml`（仓库相对路径）
 */
export function checkCoverage(registry, unmanaged, files) {
  const problems = [];
  const present = new Set(files);
  for (const file of files) {
    const inRequired = Object.hasOwn(registry, file);
    const inUnmanaged = Object.hasOwn(unmanaged, file);
    if (!inRequired && !inUnmanaged)
      problems.push(
        `${file}：未登记的 workflow 文件（同提交加进 scripts/ci-required.mjs 的 REQUIRED，或带理由进 UNMANAGED）`,
      );
    if (inRequired && inUnmanaged)
      problems.push(`${file}：同时在 REQUIRED 与 UNMANAGED 里，二选一`);
  }
  for (const [file, reason] of Object.entries(unmanaged)) {
    if (typeof reason !== "string" || reason.trim() === "")
      problems.push(`${file}：UNMANAGED 缺理由`);
    if (!present.has(file)) problems.push(`${file}：UNMANAGED 里的文件不存在（删掉这行）`);
  }
  return problems;
}

function listWorkflowFiles() {
  const dir = resolve(REPO_ROOT, WORKFLOWS_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => `${WORKFLOWS_DIR}/${name}`)
    .sort();
}

function readFromRepo(file) {
  const path = resolve(REPO_ROOT, file);
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

// ── 红绿环 ───────────────────────────────────────────────────────────────
function selfTest() {
  const registry = {
    "a.yml": {
      jobs: ["build", "test", "ok", { name: "deploy", aggregate: false }],
      aggregator: "ok",
      triggers: ["push", "pull_request"],
    },
    "b.yml": { jobs: ["rust"], triggers: ["schedule"] },
  };
  const a = `
on:
  push:
  pull_request:
jobs:
  build: { runs-on: x }
  test: { runs-on: x }
  ok: { needs: [build, test] }
  deploy: { needs: [ok] }
`;
  const b = `
on:
  schedule:
    - cron: "0 0 * * *"
jobs:
  rust: { runs-on: x }
`;
  const unmanaged = { "c.yml": "人工演练用，不进任何闸" };
  const sample = { "a.yml": a, "b.yml": b, "c.yml": "on: workflow_dispatch\njobs: {}\n" };
  const cases = [
    ["完整样本 → 必须绿", {}, false, null],
    ["删 workflow 文件 → 必须红", { "b.yml": undefined }, true, "不存在"],
    [
      "删登记 job → 必须红",
      { "b.yml": b.replace("rust: { runs-on: x }", "other: { runs-on: x }") },
      true,
      "「rust」不存在",
    ],
    [
      "聚合 needs 漏 job → 必须红",
      { "a.yml": a.replace("needs: [build, test]", "needs: [build]") },
      true,
      "漏了「test」",
    ],
    [
      "聚合 needs 指向不存在的 job → 必须红",
      { "a.yml": a.replace("needs: [build, test]", "needs: [build, test, ghost]") },
      true,
      "ghost",
    ],
    [
      "多出未登记 job → 必须红",
      { "a.yml": `${a}  extra: { runs-on: x }\n` },
      true,
      "未登记的 job「extra」",
    ],
    [
      "触发条件被删 → 必须红",
      { "a.yml": a.replace("  pull_request:\n", "") },
      true,
      "「pull_request」",
    ],
    [
      "新增未登记 workflow 文件 → 必须红",
      { "d.yml": "on: push\njobs:\n  x: { runs-on: x }\n" },
      true,
      "d.yml：未登记的 workflow 文件",
    ],
    [
      "UNMANAGED 的文件被删 → 必须红",
      { "c.yml": undefined },
      true,
      "c.yml：UNMANAGED 里的文件不存在",
    ],
    [
      "聚合 job 被删 → 必须红",
      { "a.yml": a.replace("  ok: { needs: [build, test] }\n", "") },
      true,
      "聚合 job「ok」不存在",
    ],
  ];
  const failures = [];
  for (const [label, override, expectRed, needle] of cases) {
    // 值为 undefined 表示该文件不存在
    const files = { ...sample };
    for (const [k, v] of Object.entries(override)) {
      if (v === undefined) delete files[k];
      else files[k] = v;
    }
    const problems = [
      ...checkRegistry(registry, (file) => files[file] ?? null),
      ...checkCoverage(registry, unmanaged, Object.keys(files)),
    ];
    const red = problems.length > 0;
    const ok = red === expectRed && (!needle || problems.some((p) => p.includes(needle)));
    process.stdout.write(`${ok ? "✓" : "✗"} ${label}\n`);
    if (!ok) failures.push(`${label}：${red ? problems.join(" | ") : "闸没红（哑闸）"}`);
  }
  if (failures.length > 0) {
    console.error(
      `\n✗ ci-required self-test ${failures.length}/${cases.length} 失败：\n${failures.join("\n")}`,
    );
    process.exit(1);
  }
  process.stdout.write(`\n✓ ci-required self-test ${cases.length}/${cases.length} 绿\n`);
}

if (import.meta.filename === process.argv[1]) {
  if (process.argv.includes("--self-test")) {
    selfTest();
  } else {
    const problems = [
      ...checkRegistry(REQUIRED, readFromRepo),
      ...checkCoverage(REQUIRED, UNMANAGED, listWorkflowFiles()),
    ];
    if (problems.length > 0) {
      console.error(
        `✗ ci-required：CI 闸存在性 ${problems.length} 项红\n${problems.map((p) => `  - ${p}`).join("\n")}`,
      );
      process.exit(1);
    }
    const jobCount = Object.values(REQUIRED).reduce((n, s) => n + s.jobs.length, 0);
    process.stdout.write(
      `✓ ci-required：${Object.keys(REQUIRED).length} 个 workflow / ${jobCount} 个 job 登记齐全\n`,
    );
  }
}
