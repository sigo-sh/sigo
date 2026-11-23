// 短 Tracing 分段与固定输入 tick 对齐，避免长时间累计 Hermes sampling 数据。
import { writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import { connect } from "./cdp.mjs";

const [output, market] = process.argv.slice(2);
if (!output || !market) throw new Error("profile.mjs <trace.json> <market>");
const cdp = await connect();
const scripts = [];
const segments = [];
let events = [];
let complete = false;
let started = false;
cdp.onEvent((message) => {
  if (message.method === "Debugger.scriptParsed") scripts.push(message.params);
  if (message.method === "Tracing.dataCollected") events.push(...message.params.value);
  if (message.method === "Tracing.tracingComplete") complete = true;
});
const status = async () => await (await fetch("http://localhost:9898/native-status")).json();
try {
  await cdp.call("Debugger.enable");
  await cdp.call("Debugger.disable");
  const flags = await cdp.call("Runtime.evaluate", {
    expression: "({jsDev:__DEV__})",
    returnByValue: true,
  });
  await fetch(`http://localhost:9898/start?market=${encodeURIComponent(market)}`, {
    method: "POST",
  });
  for (const targetTick of [150, 800]) {
    while ((await status()).ticks < targetTick) await delay(100);
    events = [];
    complete = false;
    await cdp.call("Tracing.start");
    started = true;
    const startTick = (await status()).ticks;
    const start = performance.now();
    await delay(10000);
    const endTick = (await status()).ticks;
    const durationMs = performance.now() - start;
    await cdp.call("Tracing.end");
    started = false;
    for (let attempt = 0; !complete && attempt < 300; attempt++) await delay(100);
    if (!complete) throw new Error("Trace 未完成");
    segments.push({ targetTick, startTick, endTick, durationMs, traceEvents: events });
  }
  while ((await status()).active) await delay(200);
  await delay(1000);
  await writeFile(output, JSON.stringify({ market, flags: flags.result.value, scripts, segments }));
  process.stdout.write(
    JSON.stringify(
      segments.map(({ traceEvents, ...segment }) => ({ ...segment, events: traceEvents.length })),
    ) + "\n",
  );
} catch (error) {
  await writeFile(
    `${output}.partial`,
    JSON.stringify({ market, segments, incompleteEvents: events, error: String(error) }),
  );
  throw error;
} finally {
  if (started) await cdp.call("Tracing.end").catch(() => undefined);
  cdp.close();
}
