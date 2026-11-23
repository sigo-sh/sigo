import assert from "node:assert/strict";
import { test } from "node:test";

import { summarize } from "./summarize.mjs";

test("稳定检测红样本，正常样本保持绿；250ms 边界严格大于", () => {
  assert.deepEqual(summarize([0, 250, 251, 556].map((delayMs) => ({ delayMs }))), {
    count: 4,
    p95DelayMs: 556,
    maxDelayMs: 556,
    stallsOver250Ms: 2,
  });
  assert.equal(summarize([{ delayMs: 1 }]).stallsOver250Ms, 0);
});
test("空采样与非法样本不可产生通过报告", () => {
  for (const samples of [[], [{ delayMs: NaN }], [{ delayMs: -1 }]]) {
    assert.throws(() => summarize(samples));
  }
});
