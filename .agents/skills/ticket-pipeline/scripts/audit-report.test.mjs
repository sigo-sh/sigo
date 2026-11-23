// audit 五项：提交 · 工作区 · AC · 证据 comment · 状态（fixture = 真实 Linear 输出经适配层规整）
import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

import { auditReport, isUiFile } from "./audit-report.mjs";
import { normalizeLinearIssue, normalizeMulticaIssue } from "./tracker.mjs";

// 旧前缀用字符拼出，免得测试文件成为品牌残留（同 commits.mjs）
const LEGACY_PREFIX = ["B", "E", "R", "T", "H"].join("");

const issueFixture = (name) =>
  normalizeLinearIssue(
    JSON.parse(fs.readFileSync(new URL(`./fixtures/linear/${name}`, import.meta.url), "utf8")),
  );

const COMMIT_2417 = {
  short: "4d756ff9c",
  full: "4d756ff9c8c3f106184aee55cd9631c7713d491c",
  subject: `feat(bot,server,mobile,tooling): testnet sigla 基础设施预置：新资源 id、内部密钥重生、secret wizard 与新旧对照脚本 (${LEGACY_PREFIX}-2417)`,
};
const COMMIT_2488 = {
  short: "8d2cdc0b8",
  full: "8d2cdc0b8" + "0".repeat(31),
  subject: "feat(bot): 在场 skill 确认卡 (SIGLA-2488)",
};

const base = { trackerName: "Linear", gitOnly: false, dirty: [] };

describe("auditReport", () => {
  it("四项过、缺证据 comment → 退出 1，补发单行", () => {
    const report = auditReport({
      ...base,
      id: "SIGLA-2417",
      commits: [COMMIT_2417],
      issue: issueFixture("SIGLA-2417.view.json"),
    });
    assert.deepEqual(report, {
      text:
        `✓ 提交：4d756ff9c ${COMMIT_2417.subject}\n` +
        "✓ 工作区：干净\n" +
        "✓ AC：已勾 6 / 未勾 0\n" +
        "✗ 证据 comment：没找到含本票提交 sha 的 comment\n" +
        "✓ 状态：Done\n" +
        "\n补发（单行）：在 Linear SIGLA-2417 发证据 comment：提交 sha、测试结果、实测截图路径、偏差与未覆盖\n",
      exitCode: 1,
    });
  });

  it("证据 comment = 正文含提交短 sha，并转出偏差小节；唯一未勾的是合入闸 AC，不算缺项", () => {
    const report = auditReport({
      ...base,
      id: "SIGLA-2488",
      commits: [COMMIT_2488],
      issue: issueFixture("SIGLA-2488.view.json"),
    });
    assert.equal(report.exitCode, 0);
    const lines = report.text.split("\n");
    assert.equal(lines[2], "✓ AC：已勾 3 / 未勾 0（另有 1 条合入闸留到第 5 步 tick-gate）");
    assert.equal(lines[3], "✓ 证据 comment：有（2026-11-16T12:20:34.228Z）");
    assert.equal(lines[4], "✓ 状态：Done");
    assert.match(report.text, /\n--- 偏差 \/ 遗留（转下游票）---\n### 偏差（自拍，按最佳实践）\n/);
  });

  it("无提交、AC 未勾、状态非 Done、工作区脏 → 逐项 ✗ 并合并补发", () => {
    const report = auditReport({
      ...base,
      id: "SIGLA-2489",
      commits: [],
      dirty: [" M a.ts", "?? b.ts"],
      issue: issueFixture("SIGLA-2489.view.json"),
    });
    assert.equal(report.exitCode, 1);
    const lines = report.text.split("\n");
    assert.deepEqual(lines.slice(0, 5), [
      "✗ 提交：无（标题带票号的非 merge 提交）",
      "✗ 工作区：2 处未提交  M a.ts; ?? b.ts",
      "✗ AC：已勾 0 / 未勾 5（另有 1 条合入闸留到第 5 步 tick-gate）",
      "✗ 证据 comment：没找到含本票提交 sha 的 comment",
      "✗ 状态：Backlog",
    ]);
    assert.match(
      lines[6],
      /^补发（单行）：按票面完成后 commit（不 push），提交标题带 SIGLA-2489；工作区还有未提交改动/,
    );
    assert.match(lines[6], /Linear SIGLA-2489 还有 5 条 AC 没勾/);
    assert.match(lines[6], /；把 Linear SIGLA-2489 状态推到 Done$/);
  });

  it("AC 只数 AC 小节，其它小节的复选框不算", () => {
    const issue = issueFixture("SIGLA-2417.view.json");
    issue.description = `## What to build\n\n- [ ] 非 AC 的待办\n\n${issue.description}`;
    const report = auditReport({ ...base, id: "SIGLA-2417", commits: [COMMIT_2417], issue });
    assert.equal(report.text.split("\n")[2], "✓ AC：已勾 6 / 未勾 0");
  });

  it("证据拆成多条：截图写在第二条也算（扫所有含 sha 的 comment）", () => {
    const issue = issueFixture("SIGLA-2417.view.json");
    issue.comments = [
      { body: `## 收尾证据\n\n- commit：\`${COMMIT_2417.short}\`\n`, createdAt: "t1" },
      {
        body: `## 补充证据\n\n- commit：\`${COMMIT_2417.short}\`\n- 截图：.scratch/a.png\n\n### 偏差\n无\n`,
        createdAt: "t2",
      },
    ];
    const report = auditReport({
      ...base,
      id: "SIGLA-2417",
      commits: [COMMIT_2417],
      issue,
      touchesUi: true,
    });
    assert.equal(report.exitCode, 0);
    assert.match(report.text, /✓ 实测证据：有截图 \/ 录像/);
    assert.match(report.text, /\n--- 偏差 \/ 遗留（转下游票）---\n### 偏差\n无\n/);
  });

  it("--git-only 只核提交与工作区，不读 tracker", () => {
    assert.deepEqual(
      auditReport({
        ...base,
        gitOnly: true,
        id: "SIGLA-2417",
        commits: [COMMIT_2417],
        issue: null,
      }),
      { text: `✓ 提交：4d756ff9c ${COMMIT_2417.subject}\n✓ 工作区：干净\n`, exitCode: 0 },
    );
  });

  it("补发里的 tracker 名来自适配层", () => {
    const report = auditReport({
      ...base,
      trackerName: "Multica",
      id: "SIGLA-2417",
      commits: [COMMIT_2417],
      issue: issueFixture("SIGLA-2417.view.json"),
    });
    assert.match(report.text, /在 Multica SIGLA-2417 发证据 comment/);
  });
});

// ---- Multica：真实 `multica issue get` + `issue comment list --full` 输出经适配层规整 ----
const multicaIssue = (id) => {
  const read = (name) =>
    JSON.parse(fs.readFileSync(new URL(`./fixtures/multica/${name}`, import.meta.url), "utf8"));
  return normalizeMulticaIssue(read(`${id}.get.json`), read(`${id}.comments.json`));
};

const COMMIT_SIG7 = {
  short: "8fc5ee8e6",
  full: "8fc5ee8e60ba080783c3057db720b6634d9f57ef",
  subject: "feat(tooling): tracker 翻译层改写为 Multica + Multica 建票 hook (SIG-7)",
};

describe("auditReport：Multica 票", () => {
  it("已完成的 SIG-7：五项全绿", () => {
    const report = auditReport({
      ...base,
      trackerName: "Multica",
      id: "SIG-7",
      commits: [COMMIT_SIG7],
      issue: multicaIssue("SIG-7"),
    });
    assert.equal(report.exitCode, 0);
    assert.deepEqual(report.text.split("\n").slice(0, 5), [
      `✓ 提交：8fc5ee8e6 ${COMMIT_SIG7.subject}`,
      "✓ 工作区：干净",
      "✓ AC：已勾 7 / 未勾 0",
      "✓ 证据 comment：有（2026-11-16T13:56:28Z）",
      "✓ 状态：done",
    ]);
  });

  it("进行中的 SIG-10：AC 未勾、无证据评论、状态非 done", () => {
    const report = auditReport({
      ...base,
      trackerName: "Multica",
      id: "SIG-10",
      commits: [],
      issue: multicaIssue("SIG-10"),
    });
    assert.equal(report.exitCode, 1);
    assert.deepEqual(report.text.split("\n").slice(2, 5), [
      "✗ AC：已勾 0 / 未勾 5",
      "✗ 证据 comment：没找到含本票提交 sha 的 comment",
      "✗ 状态：in_progress",
    ]);
    assert.match(report.text, /把 Multica SIG-10 状态推到 Done/);
  });
});

describe("auditReport：界面票的实测证据与交人验收", () => {
  const COMMIT = {
    short: "abc1234",
    full: "abc1234" + "0".repeat(33),
    subject: "feat(mobile): x (SIG-1)",
  };
  const issue = (evidenceBody, statusCategory = "done") => ({
    id: "SIG-1",
    description: "## 验收\n- [x] 能用\n",
    stateName: statusCategory,
    statusCategory,
    comments: [{ body: evidenceBody, createdAt: "t" }],
  });
  const run = (body, opts = {}) =>
    auditReport({
      ...base,
      trackerName: "Multica",
      id: "SIG-1",
      commits: [COMMIT],
      touchesUi: true,
      ...opts,
      issue: issue(body, opts.statusCategory),
    });

  it("改了界面、证据只有文字 → ✗ 并补发实测指令", () => {
    const report = run("abc1234 模拟器上看过，正常");
    assert.equal(report.exitCode, 1);
    assert.match(report.text, /✗ 实测证据：改了界面，证据 comment 里没有截图或录像路径/);
    assert.match(report.text, /\/verify-mobile/);
  });

  it("证据带截图路径或 Pages 链接 → ✓", () => {
    assert.equal(run("abc1234 截图 /tmp/x/10-confirm.png").exitCode, 0);
    assert.equal(run("abc1234 https://pages.sigla.pro/p/abc").exitCode, 0);
  });

  it("没改界面不查实测证据", () => {
    const report = run("abc1234 单测全绿", { touchesUi: false });
    assert.equal(report.exitCode, 0);
    assert.doesNotMatch(report.text, /实测证据/);
  });

  it("tracker 停在 in_review → ⚠ 不算缺项", () => {
    const report = run("abc1234 shot.png", { statusCategory: "in_review" });
    assert.equal(report.exitCode, 0);
    assert.match(report.text, /⚠ 状态：in_review（交人验收：列进第 6 步人工验收清单）/);
  });
});

describe("isUiFile", () => {
  it("壳的 tsx / css 算界面，测试与 gallery 不算，内核包不算", () => {
    assert.equal(isUiFile("apps/mobile/src/screens/a/B.tsx"), true);
    assert.equal(isUiFile("apps/mobile/app/wallet/x.tsx"), true);
    assert.equal(isUiFile("apps/web/src/styles/app.css"), true);
    assert.equal(isUiFile("apps/mobile/src/screens/a/B.test.tsx"), false);
    assert.equal(isUiFile("apps/mobile/src/ui/B.gallery.tsx"), false);
    assert.equal(isUiFile("apps/mobile/src/platform/x.ts"), false);
    assert.equal(isUiFile("contexts/users/src/headless/useX.tsx"), false);
  });
});
