import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { test } from "vitest";

import { buildPlan } from "./plan.mjs";

const here = dirname(fileURLToPath(import.meta.url));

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

test("命令行只读输出计划，不发任何 tracker 写操作", () => {
  const output = execFileSync(
    process.execPath,
    [join(here, "plan.mjs"), join(here, "fixtures", "SIGO-23-like.children.json")],
    { encoding: "utf8" },
  );

  assert.match(output, /SIGO-901\s+todo\s+ready/);
  assert.match(output, /SIGO-902\s+todo\s+waiting/);
  assert.match(output, /SIGO-903\s+todo\s+triage/);
  assert.match(output, /next: SIGO-901/);
});
