#!/usr/bin/env node
// 映射函数测试：scripts/linear-to-multica-plan.mjs（ADR-0309 D4 / D5 / D10 P1，SIG-13）。
// 期望值来自 docs/agents/triage-labels.md 映射表，不照实现重算。
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  BLOCKED_HEADING,
  indexMigrated,
  linearIdOf,
  missingLabelIds,
  pendingComments,
  planMigration,
} from "./linear-to-multica-plan.mjs";

// Linear GraphQL 节点的最小形状；缺省字段按「无」处理
function issue(identifier, overrides = {}) {
  return {
    identifier,
    title: `title ${identifier}`,
    description: `body ${identifier}`,
    url: `https://linear.app/x/issue/${identifier}`,
    priority: 0,
    state: { name: "Backlog", type: "backlog" },
    assignee: null,
    creator: { email: "creator@example.com", name: "Creator" },
    labels: { nodes: [] },
    parent: null,
    relations: { nodes: [] },
    comments: { nodes: [] },
    ...overrides,
  };
}
const labels = (...names) => ({ nodes: names.map((name) => ({ name })) });
const parentRef = (identifier, type = "backlog", parent = null) => ({
  identifier,
  state: { type },
  parent,
});
const blocks = (identifier, type = "backlog") => ({
  type: "blocks",
  relatedIssue: { identifier, state: { type } },
});

const OPTIONS = {
  excludeRoots: ["SIGLA-2438", "SIGLA-2479", "SIGLA-2499"],
  memberIdByEmail: new Map([["creator@example.com", "member-creator"]]),
  defaultAssigneeId: "member-default",
};
const plan = (issues) => planMigration(issues, OPTIONS);
const entryOf = (result, id) => result.entries.find((e) => e.linearId === id);

test("Linear 状态按 key 映射到 Multica 状态", () => {
  const result = plan([
    issue("SIGLA-1", { state: { name: "Backlog", type: "backlog" } }),
    issue("SIGLA-2", { state: { name: "Todo", type: "unstarted" } }),
    issue("SIGLA-3", { state: { name: "In Progress", type: "started" } }),
    issue("SIGLA-4", { state: { name: "In Review", type: "started" } }),
    issue("SIGLA-5", { state: { name: "Testing", type: "started" } }),
    issue("SIGLA-6", { state: { name: "Triage", type: "triage" } }),
  ]);
  assert.deepEqual(
    result.entries.map((e) => [e.linearId, e.status]),
    [
      ["SIGLA-1", "backlog"],
      ["SIGLA-2", "todo"],
      ["SIGLA-3", "in_progress"],
      ["SIGLA-4", "in_review"],
      ["SIGLA-5", "started_2"],
      ["SIGLA-6", "unstarted_2"],
    ],
  );
});

test("needs-triage 标签落到待分诊状态，不留标签", () => {
  const e = entryOf(plan([issue("SIGLA-1", { labels: labels("needs-triage", "Bug") })]), "SIGLA-1");
  assert.equal(e.status, "unstarted_2");
  assert.deepEqual(e.labels, ["Bug"]);
  assert.equal(e.needsInfo, false);
});

test("needs-info：待分诊 + 负责人改为提出者", () => {
  const e = entryOf(
    plan([
      issue("SIGLA-1", {
        labels: labels("needs-info"),
        assignee: { email: "someone@example.com", name: "Someone" },
      }),
    ]),
    "SIGLA-1",
  );
  assert.equal(e.status, "unstarted_2");
  assert.equal(e.needsInfo, true);
  assert.equal(e.assigneeId, "member-creator");
  assert.deepEqual(e.labels, []);
});

test("已开工票上的 needs-triage 不把票拉回待分诊，只记一条备注", () => {
  const e = entryOf(
    plan([
      issue("SIGLA-1", {
        state: { name: "In Progress", type: "started" },
        labels: labels("needs-triage"),
      }),
    ]),
    "SIGLA-1",
  );
  assert.equal(e.status, "in_progress");
  assert.ok(e.notes.some((n) => n.includes("needs-triage")));
});

test("Bug / Feature / Improvement 映射到 Bug / enhancement，执行模式与 wayfinder 原样", () => {
  const result = plan([
    issue("SIGLA-1", { labels: labels("Bug", "ready-for-agent") }),
    issue("SIGLA-2", { labels: labels("Feature", "ready-for-human") }),
    issue("SIGLA-3", { labels: labels("Improvement", "Feature") }),
    issue("SIGLA-4", { labels: labels("wayfinder:map") }),
  ]);
  assert.deepEqual(entryOf(result, "SIGLA-1").labels, ["Bug", "ready-for-agent"]);
  assert.deepEqual(entryOf(result, "SIGLA-2").labels, ["enhancement", "ready-for-human"]);
  assert.deepEqual(entryOf(result, "SIGLA-3").labels, ["enhancement"]);
  assert.deepEqual(entryOf(result, "SIGLA-4").labels, ["wayfinder:map"]);
  assert.equal(entryOf(result, "SIGLA-1").labelIds[0], "d23b74b9-7b1f-41f5-85de-81b5e5947eb6");
});

test("未知标签丢弃并记备注", () => {
  const e = entryOf(plan([issue("SIGLA-1", { labels: labels("mystery") })]), "SIGLA-1");
  assert.deepEqual(e.labels, []);
  assert.ok(e.notes.some((n) => n.includes("mystery")));
});

test("Linear 优先级 0–4 映射到 none/urgent/high/medium/low", () => {
  const result = plan([0, 1, 2, 3, 4].map((p) => issue(`SIGLA-${p + 1}`, { priority: p })));
  assert.deepEqual(
    result.entries.map((e) => e.priority),
    ["none", "urgent", "high", "medium", "low"],
  );
});

test("负责人按邮箱找 Multica 成员，找不到落默认负责人", () => {
  const result = plan([
    issue("SIGLA-1", { assignee: { email: "creator@example.com", name: "C" } }),
    issue("SIGLA-2", { assignee: { email: "nobody@example.com", name: "N" } }),
    issue("SIGLA-3"),
  ]);
  assert.deepEqual(
    result.entries.map((e) => e.assigneeId),
    ["member-creator", "member-default", "member-default"],
  );
});

test("在途三条流水线的父票及其任意深度子孙全部排除", () => {
  const result = plan([
    issue("SIGLA-2438", { state: { name: "In Progress", type: "started" } }),
    issue("SIGLA-2439", { parent: parentRef("SIGLA-2438", "started") }),
    // 中间层已关闭、不在开放集合里：靠祖先链认出
    issue("SIGLA-2600", {
      parent: parentRef("SIGLA-2599", "completed", { identifier: "SIGLA-2479", parent: null }),
    }),
    issue("SIGLA-2500", { parent: parentRef("SIGLA-2499", "started") }),
    issue("SIGLA-10"),
  ]);
  assert.deepEqual(
    result.entries.map((e) => e.linearId),
    ["SIGLA-10"],
  );
  assert.deepEqual(result.excluded.map((x) => x.linearId).sort(), [
    "SIGLA-2438",
    "SIGLA-2439",
    "SIGLA-2500",
    "SIGLA-2600",
  ]);
});

test("父子：父票在迁移集合内才挂父，且父票排在子票前", () => {
  const result = plan([
    issue("SIGLA-2", { parent: parentRef("SIGLA-1") }),
    issue("SIGLA-1"),
    issue("SIGLA-3", { parent: parentRef("SIGLA-99", "completed") }),
  ]);
  assert.deepEqual(
    result.entries.map((e) => e.linearId),
    ["SIGLA-1", "SIGLA-3", "SIGLA-2"],
  );
  assert.equal(entryOf(result, "SIGLA-2").parent, "SIGLA-1");
  assert.equal(entryOf(result, "SIGLA-3").parent, null);
  assert.ok(entryOf(result, "SIGLA-3").notes.some((n) => n.includes("SIGLA-99")));
});

test("同父兄弟间的开放阻塞边折成 stage（拓扑层），无父票不给 stage", () => {
  // 4 ← 2 ← 1（4 被 2 挡，2 被 1 挡）；3 独立
  const result = plan([
    issue("SIGLA-10"),
    issue("SIGLA-1", { parent: parentRef("SIGLA-10"), relations: { nodes: [blocks("SIGLA-2")] } }),
    issue("SIGLA-2", { parent: parentRef("SIGLA-10"), relations: { nodes: [blocks("SIGLA-4")] } }),
    issue("SIGLA-3", { parent: parentRef("SIGLA-10") }),
    issue("SIGLA-4", { parent: parentRef("SIGLA-10") }),
  ]);
  assert.equal(entryOf(result, "SIGLA-10").stage, null);
  assert.equal(entryOf(result, "SIGLA-1").stage, 1);
  assert.equal(entryOf(result, "SIGLA-2").stage, 2);
  assert.equal(entryOf(result, "SIGLA-3").stage, 1);
  assert.equal(entryOf(result, "SIGLA-4").stage, 3);
});

test("已关闭的阻塞方不算；跨父票的开放阻塞记成外部阻塞", () => {
  const result = plan([
    issue("SIGLA-10"),
    issue("SIGLA-20"),
    issue("SIGLA-1", { parent: parentRef("SIGLA-10") }),
    issue("SIGLA-2", { parent: parentRef("SIGLA-20"), relations: { nodes: [blocks("SIGLA-1")] } }),
    issue("SIGLA-3", {
      parent: parentRef("SIGLA-10"),
      relations: { nodes: [blocks("SIGLA-1", "backlog")] },
      state: { name: "Done", type: "completed" },
    }),
  ]);
  const e = entryOf(result, "SIGLA-1");
  assert.equal(e.stage, 1);
  assert.deepEqual(e.externalBlockers, ["SIGLA-2"]);
});

test("正文带原票指针、外部阻塞与评论摘要", () => {
  const result = plan([
    issue("SIGLA-5"),
    issue("SIGLA-1", {
      relations: { nodes: [] },
      comments: {
        nodes: [
          { body: "first\nline", createdAt: "2026-11-01T00:00:00Z", user: { name: "A" } },
          { body: "x".repeat(1000), createdAt: "2026-11-02T00:00:00Z", user: null },
        ],
      },
    }),
    issue("SIGLA-2", { relations: { nodes: [blocks("SIGLA-1")] } }),
  ]);
  const d = entryOf(result, "SIGLA-1").description;
  assert.ok(d.startsWith("body SIGLA-1"));
  assert.ok(d.includes("SIGLA-1"));
  assert.ok(d.includes("https://linear.app/x/issue/SIGLA-1"));
  assert.ok(d.includes("SIGLA-2"));
  assert.ok(d.includes("2026-11-01 A: first line"));
  assert.ok(!d.includes("x".repeat(400)));
});

test("已带 → SIG- 指针评论的 Linear 票标记为已迁移过", () => {
  const e = entryOf(
    plan([
      issue("SIGLA-1", {
        comments: { nodes: [{ body: "→ SIG-42", createdAt: "2026-11-16T00:00:00Z", user: null }] },
      }),
    ]),
    "SIGLA-1",
  );
  assert.equal(e.linearPointer, "SIG-42");
});

test("正文的「Linear 来源」节可被机器认回原票号；原正文里引用别的原票行不干扰", () => {
  const result = plan([
    issue("SIGLA-7", { description: "## Linear 来源\n\n- 原票：SIGLA-9（https://x）\n" }),
  ]);
  const d = entryOf(result, "SIGLA-7").description;
  assert.equal(linearIdOf(d), "SIGLA-7");
  assert.equal(linearIdOf("普通正文"), null);
  assert.equal(linearIdOf(""), null);
});

test("已迁票识别：metadata linear_id 或正文标记任一即算，缺 metadata 记待回填", () => {
  const index = indexMigrated([
    { identifier: "SIG-1", metadata: { linear_id: "SIGLA-1" }, description: "", labels: [] },
    {
      identifier: "SIG-2",
      metadata: {},
      description: entryOf(plan([issue("SIGLA-2")]), "SIGLA-2").description,
      labels: [{ name: "Bug" }],
    },
    { identifier: "SIG-3", metadata: null, description: "无关票", labels: [] },
  ]);
  assert.deepEqual([...index.keys()].sort(), ["SIGLA-1", "SIGLA-2"]);
  assert.deepEqual(index.get("SIGLA-1"), { identifier: "SIG-1", hasMetadata: true, labels: [] });
  assert.deepEqual(index.get("SIGLA-2"), {
    identifier: "SIG-2",
    hasMetadata: false,
    labels: ["Bug"],
  });
});

test("跨父票阻塞仍开放：目标状态 blocked + 点名 blocker 的评论", () => {
  const result = plan([
    issue("SIGLA-10"),
    issue("SIGLA-20"),
    issue("SIGLA-1", { parent: parentRef("SIGLA-10"), state: { name: "Todo", type: "unstarted" } }),
    issue("SIGLA-2", { parent: parentRef("SIGLA-20"), relations: { nodes: [blocks("SIGLA-1")] } }),
  ]);
  const e = entryOf(result, "SIGLA-1");
  assert.equal(e.status, "blocked");
  assert.equal(e.comments.length, 1);
  assert.ok(e.comments[0].startsWith(BLOCKED_HEADING));
  assert.ok(e.comments[0].includes("SIGLA-2"));
  assert.equal(entryOf(result, "SIGLA-2").status, "backlog");
  assert.deepEqual(entryOf(result, "SIGLA-2").comments, []);
});

test("待分诊优先于 blocked：未分诊票仍进待分诊，外部阻塞记备注不发 blocked 评论", () => {
  const result = plan([
    issue("SIGLA-1", { labels: labels("needs-triage") }),
    issue("SIGLA-2", { relations: { nodes: [blocks("SIGLA-1")] } }),
  ]);
  const e = entryOf(result, "SIGLA-1");
  assert.equal(e.status, "unstarted_2");
  assert.deepEqual(e.comments, []);
  assert.ok(e.notes.some((n) => n.includes("SIGLA-2")));
});

test("needs-info：额外发一条以 ## Triage Notes 开头的评论", () => {
  const e = entryOf(plan([issue("SIGLA-1", { labels: labels("needs-info") })]), "SIGLA-1");
  assert.equal(e.comments.length, 1);
  assert.ok(e.comments[0].startsWith("## Triage Notes"));
  assert.ok(e.comments[0].includes("SIGLA-1"));
});

test("重跑对账：只补缺的标签，已有评论标题不重发", () => {
  assert.deepEqual(missingLabelIds(["Bug", "ready-for-agent"], ["Bug"]), [
    "5ca49bc8-d5d8-4ca7-864e-761b87863d07",
  ]);
  assert.deepEqual(missingLabelIds(["Bug"], ["Bug", "enhancement"]), []);
  const body = `${BLOCKED_HEADING}\n\n- SIGLA-2`;
  assert.deepEqual(pendingComments([body], [{ content: `${BLOCKED_HEADING}\n\n- 旧` }]), []);
  assert.deepEqual(pendingComments([body], [{ content: "别的评论" }]), [body]);
});
