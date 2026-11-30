import assert from "node:assert/strict";

import { test } from "vitest";

import { applySet, crossTicketCommits, isReleased, pickNext, reconcile } from "./pipeline.mjs";

test("识别集成范围之外的有票号提交", () => {
  const state = { parent: "SIGO-216", tickets: [{ id: "SIGO-219" }] };
  const log = "abc fix: 回复 (SIGO-219)\ndef test: 夹具 (SIGO-211)\nghi docs: 没有票号";
  assert.deepEqual(crossTicketCommits(log, state), ["def test: 夹具 (SIGO-211)"]);
});

function issue(identifier, status, labels = ["ready-for-agent"]) {
  return {
    identifier,
    number: Number(identifier.split("-")[1]),
    status,
    description: "## 阻塞于\n无",
    labels: labels.map((name) => ({ name })),
  };
}

function children(...stages) {
  return {
    stages: stages.map((issues, index) => ({ stage: index + 1, issues })),
    unstaged: [],
  };
}

const options = { parent: "SIGO-900", base: "abc1234" };

test("首次规划：新票记为 pending、主线、opus（拿不准选 opus），tracker 已完成的票记为 done", () => {
  const state = reconcile(
    null,
    children([issue("SIGO-901", "done"), issue("SIGO-902", "todo")]),
    options,
  );
  assert.equal(state.base, "abc1234");
  assert.deepEqual(
    state.tickets.map((ticket) => [ticket.id, ticket.status, ticket.line, ticket.model]),
    [
      ["SIGO-901", "done", "main", "opus"],
      ["SIGO-902", "pending", "main", "opus"],
    ],
  );
});

test("刷新保留编排者写入的字段，base 不随 HEAD 变化", () => {
  let state = reconcile(null, children([issue("SIGO-901", "todo")]), options);
  state = applySet(state, "SIGO-901", ["model=sonnet", "session=local_abc", "status=running"]);
  const next = reconcile(state, children([issue("SIGO-901", "in_progress")]), {
    ...options,
    base: "def5678",
  });
  assert.equal(next.base, "abc1234");
  assert.deepEqual(
    [
      next.tickets[0].model,
      next.tickets[0].session,
      next.tickets[0].status,
      next.tickets[0].tracker,
    ],
    ["sonnet", "local_abc", "running", "in_progress"],
  );
});

test("同一条线串行：前一张没放行时后一张不放行，放行后才 ready", () => {
  let state = reconcile(
    null,
    children([issue("SIGO-901", "todo"), issue("SIGO-902", "todo")]),
    options,
  );
  assert.equal(isReleased(state, "SIGO-901"), true);
  assert.equal(isReleased(state, "SIGO-902"), false);
  assert.deepEqual(
    pickNext(state).picks.map((ticket) => ticket.id),
    ["SIGO-901"],
  );
  state = applySet(state, "SIGO-901", ["status=done"]);
  assert.equal(isReleased(state, "SIGO-902"), true);
});

test("不同线在同一 stage 内并行，更早 stage 仍是屏障", () => {
  let state = reconcile(
    null,
    children([issue("SIGO-901", "todo"), issue("SIGO-902", "todo")], [issue("SIGO-903", "todo")]),
    options,
  );
  state = applySet(state, "SIGO-902", ["line=docs"]);
  state = applySet(state, "SIGO-903", ["line=docs"]);
  assert.equal(isReleased(state, "SIGO-902"), true);
  assert.deepEqual(
    pickNext(state).picks.map((ticket) => ticket.id),
    ["SIGO-901", "SIGO-902"],
  );
  state = applySet(state, "SIGO-902", ["status=done"]);
  assert.equal(isReleased(state, "SIGO-903"), false, "stage 1 的 SIGO-901 还没放行");
  state = applySet(state, "SIGO-901", ["status=review"]);
  assert.equal(isReleased(state, "SIGO-903"), true);
});

test("进行中、缺分诊、tracker 阻塞的票不会被选中，并给出原因", () => {
  let state = reconcile(
    null,
    children([
      issue("SIGO-901", "todo"),
      issue("SIGO-902", "todo", []),
      issue("SIGO-903", "blocked"),
    ]),
    options,
  );
  state = applySet(state, "SIGO-901", ["status=running"]);
  state = applySet(state, "SIGO-902", ["line=b"]);
  state = applySet(state, "SIGO-903", ["line=c"]);
  const { picks, waiting } = pickNext(state);
  assert.deepEqual(picks, []);
  assert.equal(waiting.length, 3);
  assert.match(waiting.join("\n"), /SIGO-901 进行中/);
  assert.match(waiting.join("\n"), /SIGO-902 缺分诊/);
  assert.match(waiting.join("\n"), /SIGO-903 阻塞/);
});

test("全部放行后报告完成", () => {
  let state = reconcile(
    null,
    children([issue("SIGO-901", "todo"), issue("SIGO-902", "todo")]),
    options,
  );
  state = applySet(state, "SIGO-901", ["status=done"]);
  state = applySet(state, "SIGO-902", ["status=skip", "note=人工 QA"]);
  assert.equal(pickNext(state).finished, true);
});

test("set 拒绝未知字段和非法值", () => {
  const state = reconcile(null, children([issue("SIGO-901", "todo")]), options);
  assert.throws(() => applySet(state, "SIGO-901", ["owner=x"]), /不能设置 owner/);
  assert.throws(() => applySet(state, "SIGO-901", ["status=finished"]), /status 只能是/);
  assert.throws(() => applySet(state, "SIGO-901", ["model=flash"]), /model 只能是/);
  assert.throws(() => applySet(state, "SIGO-901", ["model=opencode:flash"]), /model 只能是/);
  assert.equal(
    applySet(state, "SIGO-901", ["model=opencode:opencode-go/deepseek-v4.1-flash"]).tickets[0]
      .model,
    "opencode:opencode-go/deepseek-v4.1-flash",
  );
  assert.throws(() => applySet(state, "SIGO-999", ["status=done"]), /没有 SIGO-999/);
});

test("本地记为 skip 的票在下次规划时不再挡下一阶段", () => {
  let state = reconcile(
    null,
    children([issue("SIGO-911", "done"), issue("SIGO-912", "todo")], [issue("SIGO-913", "todo")]),
    options,
  );
  assert.equal(state.tickets[2].verdict, "waiting");
  state = applySet(state, "SIGO-912", ["status=skip", "note=人工做"]);
  state = reconcile(
    state,
    children([issue("SIGO-911", "done"), issue("SIGO-912", "todo")], [issue("SIGO-913", "todo")]),
    options,
  );
  assert.equal(state.tickets[2].verdict, "ready");
  assert.deepEqual(
    pickNext(state).picks.map((ticket) => ticket.id),
    ["SIGO-913"],
  );
});
