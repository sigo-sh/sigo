import { readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import { connect } from "./cdp.mjs";
import { summarize } from "./summarize.mjs";

const [output, market, replay] = process.argv.slice(2);
if (!output || !market)
  throw new Error("用法: node tooling/mobile-performance/measure.mjs <output.json> <market>");
const cdp = await connect();
let ownsProbe = false;
try {
  const expression = await readFile(new URL("./probe.js", import.meta.url), "utf8");
  const result = await cdp.call("Runtime.evaluate", {
    expression: replay
      ? `globalThis.__siglaPerformanceDurationMs = 125000; ${expression}`
      : expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  ownsProbe = true;
  if (replay)
    await fetch(`http://localhost:9898/start?market=${encodeURIComponent(market)}`, {
      method: "POST",
    });
  let raw;
  for (let attempt = 0; attempt < 150; attempt++) {
    await delay(1000);
    const response = await cdp.call("Runtime.evaluate", {
      expression: "globalThis.__siglaPerformanceProbe",
      returnByValue: true,
    });
    if (response.result.value?.status === "complete") {
      raw = response.result.value;
      break;
    }
  }
  if (!raw) throw new Error("采样未完成");
  await cdp.call("Runtime.evaluate", { expression: "delete globalThis.__siglaPerformanceProbe" });
  const report = {
    schemaVersion: 1,
    market,
    capturedAt: new Date().toISOString(),
    environment: "iOS simulator / native Debug dev-client / Hermes / CDP timer only",
    target: cdp.target.title,
    profiler: false,
    touchToVisible: "omitted",
    ...raw,
    summary: summarize(raw.samples),
  };
  await writeFile(output, JSON.stringify(report, null, 2) + "\n");
  process.stdout.write(JSON.stringify(report.summary) + "\n");
} finally {
  if (ownsProbe) {
    await cdp
      .call("Runtime.evaluate", {
        expression:
          "globalThis.__siglaPerformanceProbe?.cancel?.(); delete globalThis.__siglaPerformanceProbe; delete globalThis.__siglaPerformanceDurationMs",
      })
      .catch(() => undefined);
  }
  cdp.close();
}
