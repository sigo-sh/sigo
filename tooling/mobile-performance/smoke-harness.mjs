// 设备档冒烟共用的前置三件：Metro 归属校验 · 冷启动 dev-client · 等 Hermes 可连。
// render-block-smoke.mjs 与 animation-leak-smoke.mjs 共用；目标模拟器按名字显式解析 UDID。
import { execFileSync } from "node:child_process";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { connect } from "./cdp.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// 多检出并行时各自的 Metro 端口不同（dev-slot 输出的 metroPort），默认 8081 与单检出日常一致。
export const METRO_PORT = Number(process.env.SIGLA_PERF_METRO_PORT ?? 8081);

export function assertMetro() {
  const pid = execFileSync("lsof", ["-nP", `-iTCP:${METRO_PORT}`, "-sTCP:LISTEN", "-t"], {
    encoding: "utf8",
  }).trim();
  const cwd = execFileSync("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], { encoding: "utf8" });
  if (!cwd.includes(`n${ROOT}/apps/mobile\n`)) {
    throw new Error(`${METRO_PORT} Metro 不属于本 checkout，先起 apps/mobile 的 dev server`);
  }
}

// 多台 booted 时 `simctl ... booted` 由 simctl 任选一台、无保证（SIGLA-1216 实测），故一律显式 UDID。
export function resolveUdid(name) {
  const { devices } = JSON.parse(
    execFileSync("xcrun", ["simctl", "list", "devices", "booted", "-j"], { encoding: "utf8" }),
  );
  const matches = Object.values(devices)
    .flat()
    .filter((item) => item.name === name && item.state === "Booted");
  if (matches.length !== 1) {
    throw new Error(`期望恰好一台名为「${name}」的 booted 模拟器，实际 ${matches.length} 台`);
  }
  return matches[0].udid;
}

export function coldStart(udid) {
  execFileSync("xcrun", ["simctl", "terminate", udid, "pro.sigla.mobile.testnet"], {
    stdio: "ignore",
  });
  execFileSync("xcrun", [
    "simctl",
    "openurl",
    udid,
    `sigla-testnet://expo-development-client/?url=${encodeURIComponent(`http://localhost:${METRO_PORT}`)}`,
  ]);
}

// 就绪 = 最新 page 上 performance.now 可用。仅「CDP 可连」不够：/json/list 可能还挂着旧页，或新页的
// bundle 尚未跑完初始化（同 run.mjs 的 SIGLA-981 口径）。
export async function waitForHermes() {
  for (let attempt = 0; attempt < 60; attempt++) {
    const cdp = await connect(METRO_PORT).catch(() => undefined);
    if (cdp) {
      const ready = await cdp
        .call("Runtime.evaluate", {
          expression: "typeof globalThis.performance?.now === 'function'",
          returnByValue: true,
        })
        .then((response) => response.result.value === true)
        .catch(() => false);
      cdp.close();
      if (ready) return;
    }
    if (attempt === 59) throw new Error("冷启动后仍未找到就绪的 Sigla Hermes");
    await delay(1000);
  }
}
