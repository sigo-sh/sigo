import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { test } from "vitest";

import { applyVerdicts, blockersOf, criteriaOf, parentWarnings, startProblems } from "./issue.mjs";

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));

const description = `## What to build

x

## Acceptance criteria

- [ ] 能跑
- [x] 真机能装（部分：见偏差 2）
  - [ ] 缩进的子项

## 阻塞于

SIGO-1、SIGO-2。
`;

const ready = (overrides = {}) => ({
  identifier: "SIGO-9",
  status: "todo",
  labels: [{ name: "ready-for-agent" }],
  description,
  ...overrides,
});

test("验收框解析：原文去掉部分后缀，保留行号", () => {
  assert.deepEqual(criteriaOf(description), [
    { index: 6, checked: false, text: "能跑", deviation: null },
    { index: 7, checked: true, text: "真机能装", deviation: "2" },
    { index: 8, checked: false, text: "缩进的子项", deviation: null },
  ]);
});

test("按证据回写验收框，其余正文逐字保留", () => {
  const next = applyVerdicts(
    description,
    new Map([
      ["能跑", { mark: "x" }],
      ["真机能装", { mark: "~", deviation: "1" }],
      ["缩进的子项", { mark: " " }],
    ]),
  );
  assert.match(next, /^- \[x\] 能跑$/m);
  assert.match(next, /^- \[x\] 真机能装（部分：见偏差 1）$/m);
  assert.match(next, /^ {2}- \[ \] 缩进的子项$/m);
  assert.equal(next.replace(/- \[.\] .*/g, ""), description.replace(/- \[.\] .*/g, ""));
});

test("阻塞小节支持中英文标题", () => {
  assert.deepEqual(blockersOf(ready()), ["SIGO-1", "SIGO-2"]);
  assert.deepEqual(blockersOf(fixture("SIGO-53.issue.json")), []);
  assert.deepEqual(
    blockersOf({ identifier: "SIGO-3", description: "## Blocked by\n\n- SIGO-4\n" }),
    ["SIGO-4"],
  );
});

test("开工前置：状态、标签、验收标准、阻塞票逐条报出", () => {
  const met = new Map([
    ["SIGO-1", "done"],
    ["SIGO-2", "in_review"],
  ]);
  assert.deepEqual(startProblems(ready(), met), []);
  assert.deepEqual(startProblems(ready({ status: "in_progress" }), met), []);
  assert.deepEqual(
    startProblems(
      ready({ status: "done", labels: [], description: "## 阻塞于\nSIGO-1" }),
      new Map(),
    ),
    [
      "状态是 done，只有 backlog / todo / in_progress 能开工",
      "缺 ready-for-agent 标签，先分诊",
      "票面没有 `- [ ]` 验收标准",
      "阻塞于 SIGO-1（读不到）",
    ],
  );
});

test("父票收口前置：票面没有验收框时提示，有就不提示", () => {
  const [warning] = parentWarnings({
    identifier: "SIGO-900",
    description: "## User Stories\n\n1. 作为用户…\n",
  });
  assert.match(warning, /SIGO-900 票面没有 `- \[ \]` 验收标准/);
  assert.deepEqual(
    parentWarnings({ identifier: "SIGO-900", description: "- [ ] 子票全部完成\n" }),
    [],
  );
});
