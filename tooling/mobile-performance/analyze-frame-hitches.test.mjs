import assert from "node:assert/strict";
import { test } from "node:test";

import { summarizeFrameHitches } from "./analyze-frame-hitches.mjs";

test("按原生触摸后的逐帧间隔报告 hitch，不把目标刷新率写死为 60Hz", () => {
  const summary = summarizeFrameHitches(
    [
      { kind: "touch", nativeSeconds: 10 },
      { kind: "frame", nativeSeconds: 9.99, targetSeconds: 10.0 },
      { kind: "frame", nativeSeconds: 10.0, targetSeconds: 10.01 },
      { kind: "frame", nativeSeconds: 10.01, targetSeconds: 10.02 },
      { kind: "frame", nativeSeconds: 10.04, targetSeconds: 10.05 },
      { kind: "frame", nativeSeconds: 10.05, targetSeconds: 10.06 },
    ],
    100,
  );

  assert.equal(summary.touchWindows.length, 1);
  assert.equal(summary.touchWindows[0].refreshIntervalMs, 10);
  assert.equal(summary.touchWindows[0].maxFrameIntervalMs, 30);
  assert.equal(summary.touchWindows[0].hitchCount, 1);
  assert.equal(summary.touchWindows[0].largestHitchMultiple, 3);
});

test("没有足够逐帧原生样本时拒绝生成貌似成功的动画结论", () => {
  assert.throws(
    () => summarizeFrameHitches([{ kind: "touch", nativeSeconds: 10 }], 100),
    /逐帧样本/,
  );
});
