// watch 判定：hc 终端状态归类、后台 shell 识别、逐轮 step（采集由调用方给，这里只测判定）
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { classifyTerminal, hasBusyShells, SHELL_IDLE_LIMIT_SEC, step } from "./watch.mjs";

// `hc get <终端>` 的真实形状（2026-11-18 实测，字段删减）
const HC_LIVE_DONE = JSON.stringify({
  address: "t12z",
  state: "live",
  status: { app: "claude-code", state: "done" },
});
const HC_LIVE_WORKING = JSON.stringify({
  address: "t14y",
  state: "live",
  status: { app: "claude-code", msg: "Reading fixtures", state: "working" },
});
const HC_FINISHED = JSON.stringify({
  address: "t138",
  exit_code: 129,
  reason: "killed",
  state: "finished",
  status: null,
});
const HC_NOT_FOUND = JSON.stringify({
  error: { hint: "see `hc ls --all`", kind: "not_found", message: 'no terminal "t999"' },
});

describe("classifyTerminal", () => {
  it("live 终端取 status.state", () => {
    assert.equal(classifyTerminal(HC_LIVE_DONE), "done");
    assert.equal(classifyTerminal(HC_LIVE_WORKING), "working");
  });

  it("live 但还没上报 status 记 idle", () => {
    assert.equal(classifyTerminal(JSON.stringify({ state: "live", status: null })), "idle");
  });

  it("status 为 null 且 state 为 finished 是 gone", () => {
    assert.equal(classifyTerminal(HC_FINISHED), "gone");
  });

  it("终端不存在（error 信封）、空输出、非 JSON 都是 gone", () => {
    assert.equal(classifyTerminal(HC_NOT_FOUND), "gone");
    assert.equal(classifyTerminal(""), "gone");
    assert.equal(classifyTerminal("not json"), "gone");
  });
});

describe("hasBusyShells", () => {
  it("认底栏与 still running 行", () => {
    assert.equal(hasBusyShells("  ⏵⏵ auto mode on · 1 shell"), true);
    assert.equal(hasBusyShells("2 shells still running"), true);
  });

  it("没有 shell 字样则否", () => {
    assert.equal(hasBusyShells("> \n  ? for shortcuts"), false);
  });
});

const T0 = 1_800_000_000;
const obs = (overrides) => ({
  now: T0,
  trackerCategory: "in_progress",
  terminal: "done",
  busyShells: false,
  committed: false,
  ...overrides,
});

describe("step", () => {
  it("tracker 已 done 且会话已停 → done-tracker；还在 working 则继续等", () => {
    assert.equal(step(obs({ trackerCategory: "done", terminal: "done" })).verdict, "done-tracker");
    assert.equal(
      step(obs({ trackerCategory: "done", terminal: "done", busyShells: true })).verdict,
      "done-tracker",
    );
    assert.equal(step(obs({ trackerCategory: "done", terminal: "working" })).verdict, null);
  });

  it("tracker 未 done 时 gone / blocked 照旧", () => {
    assert.equal(step(obs({ terminal: "gone" })).verdict, "gone");
    assert.equal(step(obs({ terminal: "blocked" })).verdict, "blocked");
  });

  it("working 接着等，并清掉停与挂 shell 的计时", () => {
    const { verdict, memo } = step(obs({ terminal: "working" }), {
      pendingStop: true,
      shellIdleSince: T0 - 600,
    });
    assert.equal(verdict, null);
    assert.deepEqual(memo, { pendingStop: false, shellIdleSince: null });
  });

  it("idle 有提交立即 committed", () => {
    assert.equal(step(obs({ committed: true })).verdict, "committed-done");
  });

  it("idle 无提交要连续两轮才 stopped", () => {
    const first = step(obs({}));
    assert.equal(first.verdict, null);
    assert.equal(step(obs({ now: T0 + 60 }), first.memo).verdict, "stopped-done");
  });

  it("idle 挂着 shell：15 分钟内接着等，计时从首次看到起算", () => {
    let result = step(obs({ busyShells: true }));
    assert.equal(result.verdict, null);
    assert.equal(result.memo.shellIdleSince, T0);
    result = step(obs({ now: T0 + SHELL_IDLE_LIMIT_SEC - 1, busyShells: true }), result.memo);
    assert.equal(result.verdict, null);
    assert.equal(result.memo.shellIdleSince, T0);
  });

  it("idle 挂着 shell 连续超过 15 分钟按停处理（有提交则 committed）", () => {
    const memo = { pendingStop: false, shellIdleSince: T0 };
    const later = T0 + SHELL_IDLE_LIMIT_SEC;
    assert.equal(step(obs({ now: later, busyShells: true }), memo).verdict, "stopped-done");
    assert.equal(
      step(obs({ now: later, busyShells: true, committed: true }), memo).verdict,
      "committed-done",
    );
  });

  it("中途 working 过，挂 shell 计时重来", () => {
    const working = step(obs({ now: T0 + 600, terminal: "working" }), { shellIdleSince: T0 });
    const result = step(obs({ now: T0 + SHELL_IDLE_LIMIT_SEC, busyShells: true }), working.memo);
    assert.equal(result.verdict, null);
    assert.equal(result.memo.shellIdleSince, T0 + SHELL_IDLE_LIMIT_SEC);
  });
});
