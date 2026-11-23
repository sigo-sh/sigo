// render-block-smoke.mjs — 设备档 render-block 冒烟 runner（ADR-0131 决策 3 / SIGLA-701）。
//
// 🔴 口径限制（与 render-block-smoke.ad 脚本头、docs/adr/0131.md 决策 3 三处同文）：
//   1. 这**不是 SIGLA-582 口径**。582 的判官钉死在 Apple 工具链 + 本仓自校准（原生触摸→首次可见像素、
//      Power Profiler 且 `charging=false`）；掺第三方采样（本脚本的 CDP 50ms 心跳就是第三方采样）就是
//      换口径填绿。本脚本只做冒烟：回答「逛一圈 tab 后静置 15s，有没有单次 block > 250ms」这一个**是非题**。
//   2. 本脚本**不进 `tooling/test-evidence` 看板、不进 CI**，只供人工在 simulator 上重跑。
//   3. dev build 的绝对 ms 被 `__DEV__` 放大，数字只在同一 build 内横向比较有意义。
//
// 前置：本 checkout 的 Metro（默认 8081，SIGLA_PERF_METRO_PORT 覆盖）、已安装 dev-client 的已登录 iOS simulator、`agent-device`
// （版本由根 devDependencies 钉死，经 `pnpm exec` 调用）。
//
// 用法：node tooling/mobile-performance/render-block-smoke.mjs
//   - SIGLA_PERF_DEVICE 指名模拟器（默认 iPhone 17，与 tooling/mobile-performance/ 其余入口一致）
//   - SIGLA_PERF_METRO_PORT 指 Metro 端口（dev-slot 并行时取其输出的 metroPort）
//   - 按名字解析 UDID，该名字只能对应一台 booted simulator；别的模拟器 booted / 被占不影响
//   - 输出分 boot / tour / idle 三阶段的 beats、覆盖率、max gap；**只有 idle（逛完静置 15s）判红绿**，
//     boot（冷启尾巴）与 tour（首次 mount / replay）只打印（SIGLA-1216）
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { connect } from "./cdp.mjs";
import { deviceOccupancy, ownedBySession, summarizePhases } from "./render-block-metrics.mjs";
import {
  assertMetro,
  coldStart,
  METRO_PORT,
  resolveUdid,
  ROOT,
  waitForHermes,
} from "./smoke-harness.mjs";

const HEARTBEAT_INTERVAL_MS = 50;
const IDLE_MS = 15_000;
const BLOCK_THRESHOLD_MS = 250;

const device = process.env.SIGLA_PERF_DEVICE ?? "iPhone 17";

/** 注入 50ms 心跳，返回 { install, read, teardown } 三个 Runtime.evaluate 表达式。 */
function heartbeatExprs() {
  const install = `(function () {
    globalThis.__siglaHeartbeat = [];
    globalThis.__siglaHeartbeatTimer = setInterval(function () {
      globalThis.__siglaHeartbeat.push(performance.now());
    }, ${HEARTBEAT_INTERVAL_MS});
    return globalThis.__siglaHeartbeatTimer !== null;
  })()`;
  const read = `JSON.stringify(globalThis.__siglaHeartbeat ?? [])`;
  const teardown = `(function () {
    clearInterval(globalThis.__siglaHeartbeatTimer);
    delete globalThis.__siglaHeartbeat;
    delete globalThis.__siglaHeartbeatTimer;
    return true;
  })()`;
  return { install, read, teardown };
}

/**
 * 设备被别的 agent-device session 占用时 replay 只吐退出码，先预检把原因说清（SIGLA-1216）。
 * 只认目标 UDID 的 host 级 claim（判定与为何不看 session list 见 render-block-metrics.mjs 的 deviceOccupancy）。
 */
function assertDeviceFree(udid) {
  const agentDevice = (...args) =>
    JSON.parse(
      execFileSync("pnpm", ["exec", "agent-device", ...args, "--json"], {
        cwd: ROOT,
        encoding: "utf8",
      }),
    );
  const reason = deviceOccupancy({
    udid,
    status: agentDevice("device", "status", "--platform", "ios", "--udid", udid),
  });
  if (reason) throw new Error(reason);
  console.log("✓ 设备占用预检通过（目标 UDID 无活 claim）");
}

async function runReplay(udid) {
  const directory = path.join(ROOT, "tooling/mobile-performance");
  // .ad 的 screenshot 引用 ${EVIDENCE}；agent-device 遇未传的变量直接 INVALID_ARGS，必须 -e 显式给。
  const evidence = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "sigla-render-block-")),
    "smoke",
  );
  await new Promise((resolve, reject) => {
    const child = spawn(
      "pnpm",
      [
        "exec",
        "agent-device",
        "replay",
        path.join(directory, "render-block-smoke.ad"),
        "--udid",
        udid,
        "-e",
        `EVIDENCE=${evidence}`,
      ],
      { cwd: ROOT, stdio: ["inherit", "inherit", "pipe"] },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      process.stderr.write(chunk);
    });
    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0) return resolve();
      const owner = ownedBySession(stderr);
      reject(
        new Error(
          owner
            ? `replay 失败：设备被 agent-device session ${owner} 占用`
            : `replay 退出码 ${code}`,
        ),
      );
    });
  });
  console.log(`✓ 逛圈截图：${path.dirname(evidence)}`);
}

/** 取 Hermes 当前 performance.now()，与心跳同一时钟，用来标阶段边界。 */
async function now(cdp) {
  const result = await cdp.call("Runtime.evaluate", {
    expression: "performance.now()",
    returnByValue: true,
  });
  return Number(result.result.value);
}

async function main() {
  assertMetro();
  const udid = resolveUdid(device);
  assertDeviceFree(udid);
  coldStart(udid);
  await waitForHermes();

  const cdp = await connect(METRO_PORT);
  const { install, read, teardown } = heartbeatExprs();
  try {
    await cdp.call("Runtime.evaluate", { expression: install });
    const injected = await now(cdp);
    console.log(`✓ 心跳已注入（每 ${HEARTBEAT_INTERVAL_MS}ms）`);

    const tourStart = await now(cdp);
    await runReplay(udid);
    console.log(`✓ 逛圈完成，静置 ${IDLE_MS / 1000}s 量心跳…`);
    const idleStart = await now(cdp);
    await delay(IDLE_MS);
    const idleEnd = await now(cdp);

    const result = await cdp.call("Runtime.evaluate", { expression: read, returnByValue: true });
    const beats = JSON.parse(String(result?.result?.value ?? "[]"));
    if (!Array.isArray(beats) || beats.some((b) => typeof b !== "number")) {
      throw new Error("心跳样本形状不对");
    }
    if (beats.length < 2) throw new Error("心跳样本不足（App 可能已退到后台）");

    const { phases, red } = summarizePhases(
      beats,
      { injected, tourStart, idleStart, idleEnd },
      { intervalMs: HEARTBEAT_INTERVAL_MS, thresholdMs: BLOCK_THRESHOLD_MS },
    );
    console.log("");
    for (const [name, stats] of Object.entries(phases)) {
      const judged = name === "idle" ? "（判定）" : "（仅打印）";
      console.log(
        `  ${name.padEnd(4)}${judged} beats=${stats.beats} 覆盖率=${(stats.coverage * 100).toFixed(0)}%` +
          ` ${(stats.durationMs / 1000).toFixed(1)}s max gap=${stats.maxGap.toFixed(0)}ms` +
          ` >${BLOCK_THRESHOLD_MS}ms:${stats.blocks}次`,
      );
    }

    if (red) {
      console.error(
        `\n❌ 冒烟失败：静置期出现 ${phases.idle.blocks} 次 > ${BLOCK_THRESHOLD_MS}ms 的 JS 主线程 block（最大 ${phases.idle.maxGap.toFixed(0)}ms）。` +
          `\n   🔴 这只是冒烟是非题，不是 SIGLA-582 口径——数字不写进任何 582 格子，` +
          `不因本结果填绿 / 填红 582 看板。`,
      );
      process.exitCode = 1;
    } else {
      console.log(`\n✅ 冒烟通过：静置期无单次 block > ${BLOCK_THRESHOLD_MS}ms。`);
    }
  } finally {
    await cdp.call("Runtime.evaluate", { expression: teardown }).catch(() => undefined);
    cdp.close();
  }
}

main().catch((error) => {
  console.error(`\n❌ render-block smoke 失败：${error.message}`);
  process.exitCode = 1;
});
