import assert from "node:assert/strict";
import { test } from "node:test";

import {
  deviceOccupancy,
  ownedBySession,
  phaseStats,
  summarizePhases,
} from "./render-block-metrics.mjs";

const options = { intervalMs: 50, thresholdMs: 250 };

function ticks(from, to, step = 50) {
  const out = [];
  for (let t = from; t <= to; t += step) out.push(t);
  return out;
}

test("phaseStats 只统计窗口内的心跳并报覆盖率", () => {
  const beats = [...ticks(0, 500), 1000, 1050];
  const stats = phaseStats(beats, { start: 0, end: 500 }, options);
  assert.equal(stats.beats, 11);
  assert.equal(stats.maxGap, 50);
  assert.equal(stats.blocks, 0);
  assert.equal(stats.coverage, 11 / 10);
});

test("心跳被拉长时覆盖率远低于 1", () => {
  const stats = phaseStats(ticks(0, 1000, 100), { start: 0, end: 1000 }, options);
  assert.ok(stats.coverage < 0.6);
});

test("boot 里的大 gap 不让判词变红，idle 里的才会", () => {
  const marks = { injected: 0, tourStart: 1000, idleStart: 2000, idleEnd: 3000 };
  const bootBlock = [...ticks(0, 400), 900, ...ticks(950, 3000)];
  assert.equal(summarizePhases(bootBlock, marks, options).red, false);
  assert.equal(summarizePhases(bootBlock, marks, options).phases.boot.blocks, 1);

  const idleBlock = [...ticks(0, 2400), 2900, ...ticks(2950, 3000)];
  const summary = summarizePhases(idleBlock, marks, options);
  assert.equal(summary.red, true);
  assert.equal(summary.phases.idle.blocks, 1);
});

test("ownedBySession 认出占用设备的 session", () => {
  assert.equal(
    ownedBySession("REPLAY_DIVERGENCE step 1: device is owned by session qa-7 (pid 1)"),
    "qa-7",
  );
  assert.equal(ownedBySession("some other error"), undefined);
});

test("deviceOccupancy 只按目标 UDID 的活 claim 判占用，并说清归属", () => {
  const udid = "C379446D-AF50-4D2C-8139-065B7CA6C45A";
  // stale claim 被 device status 隐藏（hiddenStaleClaims），不算占用
  assert.equal(
    deviceOccupancy({ udid, status: { data: { claims: [], hiddenStaleClaims: 1 } } }),
    undefined,
  );

  const claimed = {
    data: {
      claims: [
        {
          classification: "live",
          device: { name: "iPhone 17e" },
          owner: { session: "default", workspace: "/repo/.worktrees/x" },
        },
      ],
    },
  };
  assert.match(
    deviceOccupancy({ udid, status: claimed }),
    /iPhone 17e.*session=default.*\/repo\/\.worktrees\/x/,
  );
});
