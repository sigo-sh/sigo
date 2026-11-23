// 单一入口顺序执行两个真实壳流程；本进程拥有并清理回放服务器。
import { execFileSync, spawn } from "node:child_process";
import { mkdir, open, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { connect } from "./cdp.mjs";
import { selectJourney } from "./journey-selection.mjs";
import { prepareMarkets, visitMarkets } from "./markets-journey.mjs";
import { resolveUdid } from "./smoke-harness.mjs";
import { prepareTrade, visitTrade } from "./trade-journey.mjs";

const children = new Set();
let interrupted = false;
let enteredReplay = false;
function interrupt() {
  interrupted = true;
  for (const child of children) child.kill("SIGTERM");
}
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);

const directory = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(directory, "../..");
const output = process.argv[2];
const marketsJourney = process.argv.includes("--markets");
const tradeJourney = process.argv.includes("--trade");
if (marketsJourney && tradeJourney) throw new Error("All markets 与 Trade 旅程不能同时选择");
const profiling = process.argv.includes("--profile");
const selectedMarket = process.argv
  .find((argument) => argument.startsWith("--market="))
  ?.slice("--market=".length);
if (selectedMarket && !["BTC", "HYPE-USDC"].includes(selectedMarket))
  throw new Error("未知回放市场");
const selectedJourney = selectJourney(process.argv.slice(2));
if (!output) throw new Error("用法: node tooling/mobile-performance/run.mjs <evidence directory>");
await mkdir(output, { recursive: true });
const metroPid = execFileSync("lsof", ["-nP", "-iTCP:8081", "-sTCP:LISTEN", "-t"], {
  encoding: "utf8",
}).trim();
const cwd = execFileSync("lsof", ["-a", "-p", metroPid, "-d", "cwd", "-Fn"], { encoding: "utf8" });
if (!cwd.includes(`n${root}/apps/mobile\n`)) throw new Error("8081 Metro 不属于本 checkout");
// agent-device 的版本由根 devDependencies 钉死，经 pnpm exec 驱动，不再有硬编码绝对路径。
// 显式绑设备：多台模拟器同时 booted 时 `xcrun simctl ... booted` 会歧义，驱动必须和它落在同一台。
const deviceName = process.env.SIGLA_PERF_DEVICE ?? "iPhone 17";
const device = /^[0-9a-f-]{36}$/i.test(deviceName) ? deviceName : resolveUdid(deviceName);
const server = spawn(process.execPath, [path.join(directory, "server.mjs")], {
  cwd: root,
  stdio: ["ignore", "pipe", "inherit"],
});
async function run(command, args, log, env = process.env) {
  if (interrupted) throw new Error("回放已中断");
  const file = await open(log, "w");
  try {
    await new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd: root, env, stdio: ["ignore", file.fd, file.fd] });
      children.add(child);
      child.once("exit", () => children.delete(child));
      child.once("error", (error) => {
        children.delete(child);
        reject(error);
      });
      child.once("exit", (code) =>
        code === 0 ? resolve() : reject(new Error(`${command}: exit ${code}; ${log}`)),
      );
    });
  } finally {
    await file.close();
  }
}
const REPLAY_URL = "sigla-testnet://expo-development-client/?url=http%3A%2F%2Flocalhost%3A9898";
const NORMAL_URL = "sigla-testnet://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081";
async function replayScript(script, prefix, label) {
  await run(
    "pnpm",
    [
      "exec",
      "agent-device",
      "replay",
      path.join(directory, script),
      "--udid",
      device,
      "-e",
      `EVIDENCE=${prefix}-${label}`,
    ],
    `${prefix}-${label}.log`,
  );
}
try {
  await new Promise((resolve, reject) => {
    server.stdout.once("data", resolve);
    server.once("error", reject);
    server.once("exit", (code) => reject(new Error(`回放服务启动失败 ${code}`)));
  });
  execFileSync("xcrun", ["simctl", "terminate", device, "pro.sigla.mobile.testnet"]);
  if (profiling) {
    if (!process.env.SIGLA_WORKLOAD_DYLIB) throw new Error("profile 需要 SIGLA_WORKLOAD_DYLIB");
    // 一次 launch 直达回放 bundle：--initialUrl 让 dev-launcher 跳过列表界面直接 loadApp，
    // 避免「先冷启动一次、再 openurl 深链」在进程内注册两个 RN host——RN 0.86.3 的 Tracing
    // agent 发现 registeredHostsCount > 1 会拒绝 Tracing.start（SIGLA-660）。
    execFileSync(
      "xcrun",
      ["simctl", "launch", device, "pro.sigla.mobile.testnet", "--initialUrl", REPLAY_URL],
      {
        env: {
          ...process.env,
          SIMCTL_CHILD_DYLD_INSERT_LIBRARIES: process.env.SIGLA_WORKLOAD_DYLIB,
        },
      },
    );
  } else {
    execFileSync("xcrun", ["simctl", "openurl", device, REPLAY_URL]);
  }
  enteredReplay = true;
  // 首次 production/minified bundle 可能要十几秒才生成；以回放 runtime 真正就绪为准，不能用固定等待
  // 把尚未启动的 App 误判成 fixture 没有行情。仅「Hermes 可连」不够：/json/list 可能还挂着普通入口的
  // 旧页，或新页刚建、bundle 尚未跑完初始化（measure 注入探针时报 `performance` 不存在，SIGLA-981 实测）。
  for (let attempt = 0; attempt < 60; attempt++) {
    if (interrupted) throw new Error("回放已中断");
    const cdp = await connect().catch(() => undefined);
    if (cdp) {
      const ready = await cdp
        .call("Runtime.evaluate", {
          expression:
            "globalThis.__siglaReplayRuntime === true && typeof globalThis.performance?.now === 'function'",
          returnByValue: true,
        })
        .then((response) => response.result.value === true)
        .catch(() => false);
      cdp.close();
      if (ready) break;
    }
    if (attempt === 59) throw new Error("回放 bundle 启动后仍未找到就绪的 Sigla 回放 runtime");
    await delay(1000);
  }
  if (interrupted) throw new Error("回放已中断");
  for (const scenario of [
    { name: "BTC", market: "BTC", input: "order-price-input", price: "58000" },
    { name: "HYPE-USDC", market: "HYPE%2FUSDC", input: "spot-price-input", price: "24" },
  ].filter((scenario) => !selectedMarket || scenario.name === selectedMarket)) {
    const prefix = path.resolve(output, scenario.name);
    if (marketsJourney) await prepareMarkets(replayScript, prefix, scenario.name);
    if (tradeJourney) await prepareTrade(replayScript, prefix, scenario.name);
    const measurement = run(
      process.execPath,
      [
        path.join(directory, profiling ? "profile.mjs" : "measure.mjs"),
        `${prefix}-${profiling ? "trace" : "js"}.json`,
        scenario.name,
        "--replay",
      ],
      `${prefix}-measure.log`,
    );
    measurement.catch(() => undefined);
    for (let attempt = 0; attempt < 30; attempt++) {
      if (interrupted) throw new Error("回放已中断");
      const status = await (await fetch("http://localhost:9898/status")).json();
      if (status.active) break;
      if (attempt === 29) throw new Error("行情采样未启动");
      await delay(1000);
    }
    if (marketsJourney) {
      await visitMarkets(replayScript, prefix, scenario.name);
    } else if (tradeJourney) {
      await visitTrade(replayScript, prefix, scenario.name);
    } else await replayScript(`${selectedJourney.journey}.${scenario.name}.ad`, prefix, "ui");
    const before = await (await fetch("http://localhost:9898/status")).json();
    if (before.errors.length) throw new Error(JSON.stringify(before.errors));
    if (!before.active) throw new Error("交互超出 120 秒回放窗口，必须扩大窗口重跑");
    await measurement;
    const after = await (await fetch("http://localhost:9898/status")).json();
    if (!profiling && after.nativeCosts.length) throw new Error("普通计时轮仍有原生诊断注入");
    await writeFile(
      `${prefix}-transport.json`,
      JSON.stringify({ ...after, interactionCompletedAtTick: before.ticks }, null, 2) + "\n",
    );
    if (
      after.errors.length ||
      after.delivered === 0 ||
      after.ticks !== 1200 ||
      after.recoveredMessages === 0
    )
      throw new Error("回放不完整，见 transport 报告");
    if (!marketsJourney) await replayScript(`recovery.${scenario.name}.ad`, prefix, "recovery");
  }
} finally {
  await Promise.all(
    [...children].map(
      (child) =>
        new Promise((resolve) => {
          const timeout = setTimeout(() => child.kill("SIGKILL"), 5000);
          child.once("exit", () => {
            clearTimeout(timeout);
            resolve();
          });
          child.kill("SIGTERM");
        }),
    ),
  );
  if (enteredReplay) {
    // 子进程异常退出时仍由拥有该会话的 runner 清理探针，然后才恢复普通入口。
    const cdp = await connect().catch(() => undefined);
    if (cdp) {
      try {
        await cdp
          .call("Runtime.evaluate", {
            expression:
              "globalThis.__siglaPerformanceProbe?.cancel?.(); delete globalThis.__siglaPerformanceProbe; delete globalThis.__siglaPerformanceDurationMs",
          })
          .catch(() => undefined);
      } finally {
        cdp.close();
      }
    }
  }
  server.kill("SIGTERM");
  if (profiling) {
    // 终止注入探针的进程，恢复普通入口时探针随进程消亡。
    execFileSync("xcrun", ["simctl", "terminate", device, "pro.sigla.mobile.testnet"]);
    execFileSync("xcrun", ["simctl", "launch", device, "pro.sigla.mobile.testnet"]);
  }
  execFileSync("xcrun", ["simctl", "openurl", device, NORMAL_URL]);
  process.removeListener("SIGINT", interrupt);
  process.removeListener("SIGTERM", interrupt);
}
