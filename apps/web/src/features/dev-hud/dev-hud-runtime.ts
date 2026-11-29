import { registerDevHudSection, type DevHudRow } from "./dev-hud-registry.ts";
import {
  createLatencyTracer,
  type LatencyDistribution,
  type LatencyHop,
  type LatencyTracer,
} from "./latency-trace.ts";
import { createLongFrames, observeLongFrames, supportsLongAnimationFrames } from "./long-frames.ts";

/**
 * 开发悬浮面板的开关与运行时（SIGO-176）。React-free。
 *
 * 开关：`localStorage["sigo:dev-hud"] === "1"`，页面加载时读一次（改了要刷新）。生产构建同样默认关闭；
 * 关闭时追踪器是空操作，面板不渲染，不采长帧。打开后挂 `window.sigoDevHud`，供验收脚本读报告。
 */

export const DEV_HUD_SWITCH_KEY = "sigo:dev-hud";

const HOP_LABELS: readonly (readonly [LatencyHop, string])[] = [
  ["input", "input 按键→送出"],
  ["uplink", "uplink 送出→core"],
  ["core", "core core→回显"],
  ["round-trip", "round-trip 送出→回显"],
  ["paint", "paint 回显→画出"],
];

const disabledTracer = createLatencyTracer({ enabled: false });
let tracer: LatencyTracer = disabledTracer;
let stop: (() => void) | undefined;
let resetSamples: (() => void) | undefined;

/** 当前追踪器；开关关闭时是空操作的那一个。 */
export function latencyTracer() {
  return tracer;
}

export function isDevHudEnabled() {
  return tracer.enabled;
}

function readSwitch() {
  try {
    return localStorage.getItem(DEV_HUD_SWITCH_KEY) === "1";
  } catch {
    // 存储不可用（隐私模式、被禁用）时按关闭处理。
    return false;
  }
}

function format({ p50, p95, p99 }: LatencyDistribution) {
  return [p50, p95, p99].map((value) => value.toFixed(1)).join(" / ");
}

/** 入口调用一次：按开关决定是否启用追踪、长帧采集与内置分区。 */
export function startDevHud() {
  stopDevHud();
  if (!readSwitch()) return;
  const active = createLatencyTracer({ enabled: true });
  const frames = createLongFrames({ supported: supportsLongAnimationFrames() });
  tracer = active;
  const cleanups = [
    observeLongFrames(frames),
    registerDevHudSection({
      id: "latency",
      title: "按键延迟",
      order: 10,
      rows: () => {
        const summary = active.summary();
        const rows: DevHudRow[] = [
          {
            label: "样本",
            value: `${summary.count}（p50 / p95 / p99 ms，和差 ${summary.maxSumError.toFixed(3)}）`,
          },
        ];
        for (const [hop, label] of HOP_LABELS) {
          const distribution = summary.hops[hop];
          if (distribution) rows.push({ label, value: format(distribution) });
        }
        if (summary.count) rows.push({ label: "总计 按键→画出", value: format(summary.total) });
        return rows;
      },
    }),
    registerDevHudSection({
      id: "long-frames",
      title: "主线程长帧",
      order: 20,
      rows: () => {
        const summary = frames.summary(3);
        return [
          {
            label: summary.supported ? "LoAF" : "rAF 间隔 > 50ms",
            value: `${summary.count} 帧，${Math.round(summary.totalMs)}ms（阻塞 ${Math.round(summary.blockingMs)}ms）`,
          },
          ...summary.top.map(({ source, count, durationMs }) => ({
            label: source,
            value: `${count} × ${Math.round(durationMs)}ms`,
          })),
        ];
      },
    }),
  ];
  const reset = () => {
    active.reset();
    frames.reset();
  };
  const api = {
    latency: () => ({ summary: active.summary(), samples: active.samples() }),
    longFrames: () => frames.summary(10),
    reset,
  };
  Object.defineProperty(window, "sigoDevHud", { value: api, configurable: true });
  resetSamples = reset;
  stop = () => {
    for (const cleanup of cleanups) cleanup();
    Reflect.deleteProperty(window, "sigoDevHud");
  };
}

/** 停掉运行时并回到关闭状态（测试与热更新用）。 */
export function stopDevHud() {
  stop?.();
  stop = undefined;
  resetSamples = undefined;
  tracer = disabledTracer;
}

/** 清空样本（面板「清空」按钮）。 */
export function resetDevHud() {
  resetSamples?.();
}
