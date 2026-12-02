import assert from "node:assert/strict";

import { test } from "vitest";

import { auditTicket } from "./audit.mjs";
import { checkEvidence, evidenceTemplate, renderEvidence, unverified } from "./evidence.mjs";
import { criteriaOf } from "./issue.mjs";

const criteria = criteriaOf("- [ ] 能跑\n- [ ] A → B 能连上\n- [ ] 真机\n");
const options = { id: "SIGO-9", criteria, siblings: ["SIGO-9", "SIGO-10"] };

const filled = `## 验收证据 SIGO-9

- 命令与结果：
  - \`pnpm exec vitest run x\` → 3 passed
- 验收对照：
  - [x] 能跑 → vitest 3 passed
  - [x] A → B 能连上 → 日志 .scratch/ticket/SIGO-9/ab.log
  - [~] 真机 → 只在模拟器上跑过（偏差 1）
- 偏差：
  1. 没有真机
- 过渡物：
  - 兼容 hook，由 SIGO-10 删除
- 未验证：
  无
`;

test("模板原样提交会被拦下：占位、未填结果", () => {
  const { problems } = checkEvidence(evidenceTemplate("SIGO-9", criteria), options);
  assert.ok(problems.includes("「命令与结果」还是模板占位"));
  assert.ok(problems.includes("验收对照没写结果：能跑"));
});

test("填好的证据通过，原文里的 → 不影响匹配", () => {
  const { problems, verdicts } = checkEvidence(filled, options);
  assert.deepEqual(problems, []);
  assert.deepEqual(verdicts.get("A → B 能连上"), { mark: "x", deviation: null });
  assert.deepEqual(verdicts.get("真机"), { mark: "~", deviation: "1" });
  assert.deepEqual(unverified(verdicts), []);
});

test("对不上原文、漏项、重复、部分验证缺偏差编号都报出", () => {
  const broken = filled
    .replace("  - [x] 能跑 → vitest 3 passed\n", "  - [x] 能跑起来 → ok\n")
    .replace("（偏差 1）", "（偏差 3）");
  const { problems } = checkEvidence(broken, options);
  assert.ok(problems.includes("验收对照行对不上票面原文：- [x] 能跑起来 → ok"));
  assert.ok(problems.includes("验收对照缺：能跑"));
  assert.ok(problems.includes("「偏差」小节没有编号 3：真机"));
  const twice = filled.replace("- 偏差：", "  - [ ] 能跑 → 没验\n- 偏差：");
  assert.ok(checkEvidence(twice, options).problems.includes("验收对照重复：能跑"));
});

test("过渡物必须指向同父票子票；没有父票不能留", () => {
  assert.deepEqual(checkEvidence(filled, { ...options, siblings: [] }).problems, [
    "没有父票时不能留过渡物，当场删除：兼容 hook，由 SIGO-10 删除",
  ]);
  const stray = filled.replace("由 SIGO-10 删除", "以后再删");
  assert.deepEqual(checkEvidence(stray, options).problems, [
    "过渡物要写明由哪张同父票子票删除：兼容 hook，以后再删",
  ]);
});

test("未验证项单独列出", () => {
  const open = filled.replace("[~] 真机 → 只在模拟器上跑过（偏差 1）", "[ ] 真机 → 没有设备");
  assert.deepEqual(unverified(checkEvidence(open, options).verdicts), ["真机"]);
});

test("渲染的评论带机器事实，并能通过复核", () => {
  const comment = renderEvidence(filled, {
    id: "SIGO-9",
    branch: "feat/sigo-9",
    commits: [{ sha: "a1b2c3d", subject: "feat: x (SIGO-9)" }],
    check: {
      tree: "f".repeat(40),
      durationMs: 61_000,
      finishedAt: "2026-11-25T12:00:00.000Z",
      playwright: { workers: 1, retries: 2, flaky: ["web › resize.spec.ts › 调整尺寸"] },
    },
  });
  assert.match(comment, /^## 验收证据 SIGO-9\n\n- 提交：\n {2}- `a1b2c3d` feat: x \(SIGO-9\)$/m);
  assert.match(comment, /- 质量门：`pnpm check:full` 通过（tree `ffffffffff`，61s/);
  assert.match(comment, /Playwright：1 个 worker，项目重试上限 2 次/);
  assert.match(comment, /重试后通过：\n {4}- web › resize\.spec\.ts › 调整尺寸/);
  assert.equal(comment.match(/## 验收证据/g).length, 1);
  const result = auditTicket({
    id: "SIGO-9",
    issue: { status: "done", description: "- [x] 能跑\n- [x] 真机（部分：见偏差 1）" },
    comments: [{ created_at: "x", content: comment }],
    commits: [{ sha: "a1b2c3d", subject: "feat: x (SIGO-9)" }],
    dirty: [],
    siblings: options.siblings,
  });
  assert.ok(result.checks.every((check) => check.level === "ok"));
});

test("大写 [X] 视同已验证", () => {
  const upper = filled.replace("[x] 能跑", "[X] 能跑");
  const { problems, verdicts } = checkEvidence(upper, options);
  assert.deepEqual(problems, []);
  assert.equal(verdicts.get("能跑").mark, "x");
});

test("票面验收标准原文重复时直接报出", () => {
  const twice = criteriaOf("- [ ] 能跑\n- [ ] 能跑\n");
  assert.ok(
    checkEvidence(filled, { ...options, criteria: twice }).problems.includes(
      "票面验收标准原文重复，先改票面让每条可区分：能跑",
    ),
  );
});
