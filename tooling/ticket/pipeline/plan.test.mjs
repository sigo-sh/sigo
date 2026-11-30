import assert from "node:assert/strict";

import { test } from "vitest";

import { buildPlan } from "./plan.mjs";

function issue(
  identifier,
  status,
  { description = "## 阻塞于\n无", labels = ["ready-for-agent"] } = {},
) {
  return {
    identifier,
    number: Number(identifier.split("-")[1]),
    status,
    status_category: status,
    description,
    labels: labels.map((name) => ({ name })),
  };
}

function verdict(plan, identifier) {
  return plan.rows.find((row) => row.identifier === identifier)?.verdict;
}

test("阶段屏障：下一阶段在上一阶段完成后放行，in_review 视为实现完成", () => {
  const plan = buildPlan({
    stages: [
      { stage: 1, issues: [issue("SIGO-101", "in_review")] },
      { stage: 2, issues: [issue("SIGO-102", "todo")] },
    ],
    unstaged: [],
  });

  assert.equal(verdict(plan, "SIGO-101"), "review");
  assert.equal(verdict(plan, "SIGO-102"), "ready");
});

test("阶段屏障：上一阶段仍有 blocked 时，下一阶段等待", () => {
  const plan = buildPlan({
    stages: [
      { stage: 1, issues: [issue("SIGO-201", "blocked")] },
      { stage: 2, issues: [issue("SIGO-202", "todo")] },
    ],
    unstaged: [],
  });

  assert.equal(verdict(plan, "SIGO-201"), "blocked");
  assert.equal(verdict(plan, "SIGO-202"), "waiting");
  assert.match(plan.rows[1].notes, /更早阶段/);
});

test("review 显示部分验收和未验证数量", () => {
  const plan = buildPlan({
    stages: [
      {
        stage: 1,
        issues: [
          issue("SIGO-201", "in_review", {
            description: "- [x] 已验\n- [x] 部分（部分：见偏差 1）\n- [ ] 未验",
          }),
        ],
      },
    ],
    unstaged: [],
  });
  assert.match(plan.rows[0].notes, /部分 1，未验证 1/);
});

test("票面阻塞：同阶段内引用未完成的 SIGO 票时等待", () => {
  const plan = buildPlan({
    stages: [
      {
        stage: 1,
        issues: [
          issue("SIGO-301", "todo"),
          issue("SIGO-302", "todo", {
            description: "## 阻塞于\nSIGO-301 完成后开工。",
          }),
        ],
      },
    ],
    unstaged: [],
  });

  assert.equal(verdict(plan, "SIGO-301"), "ready");
  assert.equal(verdict(plan, "SIGO-302"), "waiting");
  assert.match(plan.rows[1].notes, /SIGO-301/);
});

test("外部依赖：未核实则等待，--resolved 只放行显式核实的票", () => {
  const data = {
    stages: [
      {
        stage: 1,
        issues: [issue("SIGO-401", "todo", { description: "## 阻塞于\nSIGO-99。" })],
      },
    ],
    unstaged: [],
  };

  assert.equal(verdict(buildPlan(data), "SIGO-401"), "waiting");
  assert.equal(verdict(buildPlan(data, { resolved: ["SIGO-99"] }), "SIGO-401"), "ready");
});

test("缺少 ready-for-agent 或无阶段子票按票号稳定排序", () => {
  const plan = buildPlan({
    total: 3,
    stages: [],
    unstaged: [
      issue("SIGO-503", "todo", { labels: [] }),
      issue("SIGO-501", "todo"),
      issue("SIGO-502", "todo", { description: "## 阻塞于\nSIGO-501。" }),
    ],
  });

  assert.deepEqual(
    plan.rows.map((row) => row.identifier),
    ["SIGO-501", "SIGO-502", "SIGO-503"],
  );
  assert.equal(verdict(plan, "SIGO-501"), "ready");
  assert.equal(verdict(plan, "SIGO-502"), "waiting");
  assert.equal(verdict(plan, "SIGO-503"), "triage");
});

test("阶段屏障：编排者跳过的票不挡下一阶段，但仍挡显式阻塞于它的票", () => {
  const plan = buildPlan(
    {
      stages: [
        { stage: 1, issues: [issue("SIGO-601", "done"), issue("SIGO-602", "todo")] },
        {
          stage: 2,
          issues: [
            issue("SIGO-603", "todo"),
            issue("SIGO-604", "todo", { description: "## 阻塞于\nSIGO-602 的结论。" }),
          ],
        },
      ],
      unstaged: [],
    },
    { skipped: ["SIGO-602"] },
  );

  assert.equal(verdict(plan, "SIGO-603"), "ready");
  assert.equal(verdict(plan, "SIGO-604"), "waiting");
  assert.match(plan.rows[3].notes, /SIGO-602/);
});
