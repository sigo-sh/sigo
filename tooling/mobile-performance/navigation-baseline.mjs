// SIGLA-2085：普通 dev-client 的导航基线；不借用已过时的金融回放 fixture。
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

import { connect } from "./cdp.mjs";
import { assertMetro, METRO_PORT, resolveUdid, ROOT, waitForHermes } from "./smoke-harness.mjs";
import { summarize } from "./summarize.mjs";

const output = process.argv[2];
if (!output)
  throw new Error("用法：node tooling/mobile-performance/navigation-baseline.mjs <证据目录>");
const device = process.env.SIGLA_PERF_DEVICE ?? "iPhone 17";
const udid = /^[0-9a-f-]{36}$/i.test(device) ? device : resolveUdid(device);
assertMetro();
await mkdir(output, { recursive: true });
await waitForHermes();
const cdp = await connect(METRO_PORT);
const run = promisify(execFile);
const phases = [];
const controller = new AbortController();
const interrupt = () => controller.abort();
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);
const sha256 = async (file) =>
  createHash("sha256")
    .update(await readFile(file))
    .digest("hex");
const runnerSha256 = await sha256(new URL(import.meta.url));
const scriptHashes = {};
try {
  const runtime = await cdp.call("Runtime.evaluate", {
    expression: "globalThis.__siglaReplayRuntime === true",
    returnByValue: true,
  });
  if (runtime.result.value)
    throw new Error("请先恢复普通 dev-client，不能在金融回放 runtime 上采实时网络基线");
  await cdp.call("Runtime.evaluate", {
    expression:
      "globalThis.__siglaNavigationBeats = []; globalThis.__siglaNavigationTimer = setInterval(() => globalThis.__siglaNavigationBeats.push(performance.now()), 20)",
  });
  for (const phase of ["prepare", "leave", "return"]) {
    controller.signal.throwIfAborted();
    const script = path.join(ROOT, `tooling/mobile-performance/markets-${phase}.BTC.ad`);
    scriptHashes[phase] = await sha256(script);
    const started = await cdp.call("Runtime.evaluate", {
      expression: "performance.now()",
      returnByValue: true,
    });
    const { stdout, stderr } = await run(
      "pnpm",
      [
        "exec",
        "agent-device",
        "replay",
        script,
        "--udid",
        udid,
        "-e",
        `EVIDENCE=${path.resolve(output, phase)}`,
      ],
      { cwd: ROOT, signal: controller.signal },
    );
    await writeFile(path.join(output, `${phase}.log`), stdout + stderr);
    const ended = await cdp.call("Runtime.evaluate", {
      expression: "performance.now()",
      returnByValue: true,
    });
    phases.push({ phase, startedMs: started.result.value, endedMs: ended.result.value });
    await delay(3000, undefined, { signal: controller.signal });
  }
  const result = await cdp.call("Runtime.evaluate", {
    expression: "globalThis.__siglaNavigationBeats",
    returnByValue: true,
  });
  const beats = result.result.value;
  if (!Array.isArray(beats) || beats.length < 2) throw new Error("导航心跳样本不足");
  const samples = beats.slice(1).map((beat, index) => ({
    elapsedMs: beat - beats[0],
    delayMs: Math.max(0, beat - beats[index] - 20),
  }));
  const report = {
    schemaVersion: 2,
    scenario: "trade-search-all-markets-roundtrip",
    environment:
      "iPhone simulator / native Debug dev-client / live network / Hermes CDP 20ms timer",
    sourceCommit: (await run("git", ["rev-parse", "HEAD"], { cwd: ROOT })).stdout.trim(),
    sourceState: "working tree; runner and scripts identified by SHA256",
    runnerSha256,
    scriptHashes,
    capturedAt: new Date().toISOString(),
    market: "BTC",
    phases,
    periodMs: 20,
    durationMs: beats.at(-1) - beats[0],
    summary: summarize(samples),
    limitations: [
      "包含导航、首次加载与每段后 3 秒静置，不是稳态",
      "不测原生触摸首帧，不是 SIGLA-582 口径",
      "实时网络，不能与旧固定金融回放基线比较",
    ],
  };
  await writeFile(path.join(output, "baseline.json"), JSON.stringify(report, null, 2) + "\n");
  await writeFile(path.join(output, "samples.json"), JSON.stringify(samples) + "\n");
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
} finally {
  await cdp
    .call("Runtime.evaluate", {
      expression:
        "clearInterval(globalThis.__siglaNavigationTimer); delete globalThis.__siglaNavigationTimer; delete globalThis.__siglaNavigationBeats",
    })
    .catch(() => undefined);
  cdp.close();
  process.removeListener("SIGINT", interrupt);
  process.removeListener("SIGTERM", interrupt);
}
