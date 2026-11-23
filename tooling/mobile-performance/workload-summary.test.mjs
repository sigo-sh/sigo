import assert from "node:assert/strict";
import { test } from "node:test";

import { nativeWindowReport, summarizeWorkload } from "./workload-summary.mjs";

test("嵌套领域计算不重复计入通知，微秒换算和未归因项守恒，原生事务独立统计", () => {
  const trace = {
    traceEvents: [
      {
        args: {
          data: {
            cpuProfile: {
              nodes: [
                { id: 1, callFrame: { functionName: "notify" } },
                { id: 2, parent: 1, callFrame: { functionName: "compute" } },
                { id: 3, callFrame: { functionName: "render" } },
                { id: 4, callFrame: { functionName: "(idle)" } },
              ],
              samples: [2, 1, 3, 4],
            },
            timeDeltas: [1000, 2000, 3000, 4000],
          },
        },
      },
    ],
  };
  const result = summarizeWorkload(
    trace,
    {
      1: { file: "node_modules/@tanstack/query-core/src/notifyManager.ts", methodName: "notify" },
      2: { file: "contexts/perps/src/domain/calculators/IMCalculator.ts", methodName: "compute" },
      3: {
        file: "node_modules/react-native/Libraries/Renderer/implementations/ReactFabric-prod.js",
        methodName: "render",
      },
    },
    {
      method: "RCTMountingManager.performTransaction",
      samples: [{ durationMs: 2, tickAtLastPoll: 10 }],
    },
  );
  assert.deepEqual(result.estimatedMs, {
    domain: 1,
    notification: 2,
    react: 3,
    nativeCommit: 0,
    other: 0,
    idle: 4,
    gc: 0,
  });
  assert.equal(result.nativeMount.totalMs, 2);
  assert.equal(result.sampled, 4);
});

test("重建跨段历史 idle 前缀的绝对时刻，仅计 Tracing 窗口交集", () => {
  const report = summarizeWorkload(
    {
      traceEvents: [
        { name: "ReactNative-TracingStopped", ts: 2000 },
        { name: "Profile", args: { data: { startTime: 1000 } } },
        {
          args: {
            data: {
              cpuProfile: {
                nodes: [{ id: 1, callFrame: { functionName: "completeRoot" } }],
                samples: [1, 1, 1],
              },
              timeDeltas: [-500, 1100, 400],
            },
          },
        },
      ],
    },
    {},
    undefined,
  );
  assert.equal(report.estimatedMs.nativeCommit, 1);
  assert.equal(report.clockDiagnostics.negativePrefixUs, 500);
  assert.equal(report.clockDiagnostics.clippedUs, 500);
  assert.equal(report.sampled, 2);
});

test("窗口内时间倒退不能当作历史前缀静默吞掉", () => {
  assert.throws(
    () =>
      summarizeWorkload(
        {
          traceEvents: [
            { name: "ReactNative-TracingStopped", ts: 2000 },
            { name: "Profile", args: { data: { startTime: 1000 } } },
            {
              args: {
                data: {
                  cpuProfile: {
                    nodes: [{ id: 1, callFrame: { functionName: "completeRoot" } }],
                    samples: [1, 1],
                  },
                  timeDeltas: [100, -10],
                },
              },
            },
          ],
        },
        {},
        undefined,
      ),
    /窗口内采样时间倒退/,
  );
});

test("原生同名多段和轮询失败必须拒绝，不能只取首段冒充完整窗口", () => {
  const good = { window: "BTC", samples: [], pollErrors: 0, droppedSamples: 0 };
  assert.equal(nativeWindowReport([good], "BTC"), good);
  assert.throws(() => nativeWindowReport([good, good], "BTC"), /必须唯一/);
  assert.throws(() => nativeWindowReport([{ ...good, pollErrors: 1 }], "BTC"), /轮询失败/);
  assert.throws(() => nativeWindowReport([], "BTC"), /必须唯一/);
  assert.throws(() => nativeWindowReport([{ ...good, droppedSamples: 1 }], "BTC"), /截断/);
});

test("真实组件占用按调用栈单独记账，不冒充提交次数或重复累加分类", () => {
  const report = summarizeWorkload(
    {
      traceEvents: [
        {
          args: {
            data: {
              cpuProfile: {
                nodes: [
                  { id: 1, callFrame: { functionName: "render" } },
                  { id: 2, parent: 1, callFrame: { functionName: "OrderForm" } },
                  { id: 3, parent: 2, callFrame: { functionName: "calculate" } },
                ],
                samples: [3, 2],
              },
              timeDeltas: [1000, 2000],
            },
          },
        },
      ],
    },
    {
      1: {
        file: "node_modules/react-native/Libraries/Renderer/implementations/ReactFabric-prod.js",
        methodName: "render",
      },
      2: {
        file: "apps/mobile/src/screens/trade/order-form/OrderForm.tsx",
        methodName: "OrderForm",
      },
      3: {
        file: "contexts/perps/src/application/order/ticket/resolveOrderTicket.ts",
        methodName: "resolveOrderTicket",
      },
    },
  );
  assert.equal(report.estimatedMs.domain, 1);
  assert.equal(report.estimatedMs.react, 2);
  assert.deepEqual(report.consumerRendering.components, [
    [
      "apps/mobile/src/screens/trade/order-form/OrderForm.tsx OrderForm",
      { sampledMs: 3, sampleHits: 2 },
    ],
  ]);
});
