// animation-leak-smoke.mjs — 设备档「UI 线程动画泄漏」冒烟（SIGLA-892）。
//
// 回答一个是非题：冷启动 + 逛 3 轮页面后静置，主线程还有没有常驻的 Reanimated JS 帧循环。
// 判据：macOS `sample` 主线程采样里落在 `-[AnimationFrameQueue executeQueue:]` 的占比 ≤ 2%。
// 修复前（NativeWind `animate-pulse` 经 css-interop `withRepeat(-1)`，卸载不停）本脚本实测 8.9%，
// 修复后 0.4%；手动长跑时可到 ~40%。阈值取 2%，红绿两侧各留余量。
//
// 🔴 口径限制（同 render-block-smoke）：
//   1. 这**不是 SIGLA-582 口径**，只做冒烟是非题，数字不写进任何 582 格子。
//   2. **不进 `tooling/test-evidence` 看板、不进 CI**，只供人工在 simulator 上重跑。
//   3. `sample` 采的是模拟器宿主进程，只对 simulator 成立；真机要换 Instruments。
//
// 为什么不在 App 里埋点：从 JS runtime 够到 UI runtime 只能走 worklets 内部 API，太脆；从外部采样
// 零埋点、直接对着症状（主线程被每帧回调占住）量。
// 为什么用深链导航而不是 agent-device：只需把各屏挂载 / 卸载一遍，不需要点击，深链零 testID 依赖。
//
// 前置：本 checkout 的 Metro（默认 8081，SIGLA_PERF_METRO_PORT 覆盖）、已安装 dev-client 的已登录
// iOS simulator（SIGLA_PERF_DEVICE 指名，默认 iPhone 17；只采该 UDID 上的 Sigla 进程）。
// 用法：node tooling/mobile-performance/animation-leak-smoke.mjs
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import { mainThreadRafShare } from "./animation-leak-metrics.mjs";
import { assertMetro, coldStart, resolveUdid, waitForHermes } from "./smoke-harness.mjs";

// 覆盖 tab 屏（常驻，ADR-0130）与 stack 屏（chart：离开即卸载，正是泄漏的触发形状）。
const ROUTES = ["markets", "trade", "portfolio", "chart", "home"];
const ROUNDS = 3;
const ROUTE_DWELL_MS = 2_500;
const BOOT_SETTLE_MS = 15_000;
const REST_ROUTE = "markets";
const REST_SETTLE_MS = 5_000;
const SAMPLE_SECONDS = 5;
const MAX_RAF_SHARE = 0.02;

function openRoute(udid, route) {
  execFileSync("xcrun", ["simctl", "openurl", udid, `sigla-testnet:///${route}`]);
}

// 进程路径带 CoreSimulator/Devices/<UDID>/，按 UDID 过滤，别的模拟器上的 Sigla 不算数。
function appPid(udid) {
  const pids = execFileSync("pgrep", ["-f", `Devices/${udid}/.*SiglaMobile\\.app/SiglaMobile$`], {
    encoding: "utf8",
  })
    .trim()
    .split("\n")
    .filter(Boolean);
  if (pids.length !== 1) throw new Error(`期望恰好一个 SiglaMobile 进程，实际 ${pids.length} 个`);
  return pids[0];
}

function sampleMainThread(pid) {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sigla-anim-leak-")), "sample.txt");
  execFileSync("sample", [pid, String(SAMPLE_SECONDS), "-f", file], { stdio: "ignore" });
  return mainThreadRafShare(fs.readFileSync(file, "utf8"));
}

async function main() {
  assertMetro();
  const udid = resolveUdid(process.env.SIGLA_PERF_DEVICE ?? "iPhone 17");
  coldStart(udid);
  await waitForHermes();
  await delay(BOOT_SETTLE_MS);
  console.log("✓ 冷启动完成");

  for (let round = 1; round <= ROUNDS; round++) {
    for (const route of ROUTES) {
      openRoute(udid, route);
      await delay(ROUTE_DWELL_MS);
    }
    console.log(`✓ 第 ${round}/${ROUNDS} 轮导航完成`);
  }

  openRoute(udid, REST_ROUTE);
  await delay(REST_SETTLE_MS);
  const { total, raf, share } = sampleMainThread(appPid(udid));
  const percent = (share * 100).toFixed(1);
  console.log(`\n  主线程采样：${total}，落在 Reanimated 每帧回调：${raf}（${percent}%）`);

  if (share > MAX_RAF_SHARE) {
    console.error(
      `\n❌ 冒烟失败：静置时主线程 ${percent}% 在跑 Reanimated JS 帧循环（阈值 ${MAX_RAF_SHARE * 100}%）。` +
        "\n   多半是有无限动画卸载不停——先查 NativeWind / css-interop 动画类与 withRepeat（SIGLA-892）。",
    );
    process.exitCode = 1;
  } else {
    console.log(`\n✅ 冒烟通过：静置无常驻 JS 帧循环（≤ ${MAX_RAF_SHARE * 100}%）。`);
  }
}

main().catch((error) => {
  console.error(`\n❌ animation-leak smoke 失败：${error.message}`);
  process.exitCode = 1;
});
