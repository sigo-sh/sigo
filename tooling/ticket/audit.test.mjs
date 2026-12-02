import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { test } from "vitest";

import { auditTicket, formatAudit } from "./audit.mjs";
import { sectionOf } from "./evidence.mjs";

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

const evidence = `## 验收证据 SIGO-901

- 提交：\`a1b2c3d\`（\`feat: x (SIGO-901)\`）
- 质量门：\`pnpm check\` → 通过
- 偏差：
  1. 只验到模拟器
- 过渡物：
  - \`.pnpmfile.cjs\` 给 typescript-eslint 用 TS 6，由 SIGO-903 删除
- 未验证：
  - 真机
`;

function input(overrides = {}) {
  return {
    id: "SIGO-901",
    issue: { status: "done", description: "## 验收\n\n- [x] 能跑\n- [x] 真机（部分：见偏差 1）\n" },
    comments: [{ created_at: "2026-11-24T10:00:00Z", content: evidence }],
    commits: [{ sha: "a1b2c3d", subject: "feat: x (SIGO-901)" }],
    dirty: [],
    siblings: ["SIGO-901", "SIGO-902", "SIGO-903"],
    ...overrides,
  };
}

const levels = (result) =>
  Object.fromEntries(result.checks.map((check) => [check.label, check.level]));

test("完整收尾全部通过，并交出偏差与过渡物去向", () => {
  const result = auditTicket(input());
  assert.deepEqual(levels(result), {
    提交: "ok",
    工作区: "ok",
    验收框: "ok",
    证据: "ok",
    过渡物: "ok",
    状态: "ok",
  });
  assert.deepEqual(result.deviations, ["只验到模拟器"]);
  assert.deepEqual(result.carry[0].to, ["SIGO-903"]);
});

test("缺提交、脏工作区、空验收框、状态未推进都给出补发", () => {
  const result = auditTicket(
    input({
      commits: [],
      dirty: ["apps/web/src/x.ts"],
      issue: { status: "in_progress", description: "- [ ] 能跑" },
    }),
  );
  const failed = result.checks.filter((check) => check.level === "fail");
  assert.deepEqual(
    failed.map((check) => check.label),
    ["提交", "工作区", "验收框", "证据", "状态"],
  );
  assert.ok(failed.every((check) => check.fix.length > 0));
});

test("部分勾选必须对上证据里的偏差编号", () => {
  const result = auditTicket(
    input({ issue: { status: "done", description: "- [x] 真机（部分：见偏差 2）" } }),
  );
  assert.equal(levels(result).验收框, "fail");
});

test("in_review 记为提醒，不算失败", () => {
  assert.equal(
    levels(auditTicket(input({ issue: { ...input().issue, status: "in_review" } }))).状态,
    "warn",
  );
});

test("过渡物没有指向同父票的后续子票时失败", () => {
  const content = evidence.replace("由 SIGO-903 删除", "以后再删");
  assert.equal(
    levels(auditTicket(input({ comments: [{ created_at: "x", content }] }))).过渡物,
    "fail",
  );
});

test("证据缺小节、缺提交 sha、缺 pnpm check 时失败；取最新一条证据", () => {
  const stale = {
    created_at: "2026-11-24T09:00:00Z",
    content: "## 验收证据 SIGO-901\n- 偏差：\n  无",
  };
  assert.equal(levels(auditTicket(input({ comments: [stale] }))).证据, "fail");
  assert.equal(levels(auditTicket(input({ comments: [stale, input().comments[0]] }))).证据, "ok");
});

test("小节解析支持行内值和缩进正文，「无」不算条目", () => {
  assert.deepEqual(sectionOf("- 未验证：无\n- 偏差：\n  1. a\n  2. b\n- 其他", "偏差"), [
    "1. a",
    "2. b",
  ]);
  assert.deepEqual(sectionOf("- 未验证：无", "未验证"), ["无"]);
  assert.equal(sectionOf("- 偏差：x", "过渡物"), null);
});

test("真实快照 SIGO-53：旧版证据没有「过渡物」小节，按新约定会被拦下", () => {
  const result = auditTicket({
    id: "SIGO-53",
    issue: fixture("SIGO-53.issue.json"),
    comments: fixture("SIGO-53.comments.json"),
    commits: [
      { sha: "2c33693c", subject: "build: add oxfmt format gate and drop prettier (SIGO-53)" },
    ],
    dirty: [],
    siblings: ["SIGO-53", "SIGO-54"],
  });
  assert.deepEqual(levels(result), {
    提交: "ok",
    工作区: "ok",
    验收框: "ok",
    证据: "fail",
    状态: "ok",
  });
  assert.match(result.checks.find((check) => check.label === "证据").detail, /缺「过渡物」小节/);
});

test("渲染：✗ 项给出编号补发，退出码 1", () => {
  const report = formatAudit(auditTicket(input({ commits: [] })));
  assert.equal(report.exitCode, 1);
  assert.match(report.text, /✗ 提交/);
  assert.match(report.text, /补发：\n1\. /);
  assert.equal(formatAudit(auditTicket(input())).exitCode, 0);
});

test("后台进程：本 worktree 还有残留进程时打 ✗，补发要求停掉", () => {
  const clean = auditTicket(input({ leftovers: [] }));
  assert.equal(levels(clean)["后台进程"], "ok");
  assert.equal(levels(auditTicket(input()))["后台进程"], undefined);

  const fakeToken = "fake-runner-registration-token";
  const result = auditTicket(
    input({ leftovers: [{ pid: 20, command: `node --token ${fakeToken}` }] }),
  );
  assert.equal(levels(result)["后台进程"], "fail");
  const { text, exitCode } = formatAudit(result);
  assert.equal(exitCode, 1);
  assert.match(text, /后台进程：PID 20/);
  assert.equal(text.includes(fakeToken), false);
  assert.match(text, /核对进程归属（20），只停止本会话启动的残留进程/);
});
