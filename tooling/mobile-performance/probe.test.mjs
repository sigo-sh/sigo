import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { runInNewContext } from "node:vm";

import { summarize } from "./summarize.mjs";

test("真实事件循环阻塞被探针检测，采样结束释放 interval", async () => {
  const active = new Set();
  const sandbox = {
    performance,
    __DEV__: false,
    setInterval: (callback, ms) => {
      const timer = setInterval(callback, ms);
      active.add(timer);
      return timer;
    },
    clearInterval: (timer) => {
      clearInterval(timer);
      active.delete(timer);
    },
  };
  try {
    runInNewContext(await readFile(new URL("./probe.js", import.meta.url), "utf8"), sandbox);
    await delay(100);
    const end = performance.now() + 300;
    while (performance.now() < end) {
      /* 故意阻塞：验证探针阳性，不是性能基线。 */
    }
    await delay(12200);
    assert.equal(sandbox.__siglaPerformanceProbe.status, "complete");
    assert.ok(summarize(sandbox.__siglaPerformanceProbe.samples).stallsOver250Ms >= 1);
    assert.equal(active.size, 0);
  } finally {
    for (const timer of active) clearInterval(timer);
  }
});

test("取消和已完成探针均允许重跑，不留下 interval", async () => {
  const active = new Set();
  const sandbox = {
    performance,
    __DEV__: false,
    __siglaPerformanceDurationMs: 1,
    setInterval: (callback, ms) => {
      const timer = setInterval(callback, ms);
      active.add(timer);
      return timer;
    },
    clearInterval: (timer) => {
      clearInterval(timer);
      active.delete(timer);
    },
  };
  const source = await readFile(new URL("./probe.js", import.meta.url), "utf8");
  try {
    runInNewContext(source, sandbox);
    sandbox.__siglaPerformanceProbe.cancel();
    delete sandbox.__siglaPerformanceProbe;
    assert.equal(active.size, 0);
    runInNewContext(source, sandbox);
    await delay(50);
    assert.equal(sandbox.__siglaPerformanceProbe.status, "complete");
    runInNewContext(source, sandbox);
    await delay(50);
    assert.equal(sandbox.__siglaPerformanceProbe.status, "complete");
    assert.equal(active.size, 0);
  } finally {
    for (const timer of active) clearInterval(timer);
  }
});
