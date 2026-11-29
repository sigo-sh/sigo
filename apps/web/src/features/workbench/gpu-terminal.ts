import {
  createTerminalRenderer,
  terminalRendererSupported,
  type RendererEvent,
  type TerminalRenderer,
} from "@sigo/terminal-renderer/client";

import { registerDevHudSection } from "../dev-hud/dev-hud-registry.ts";

// Rust 渲染器开关（SIGO-182，ADR-0018）：打开后，走终端 Host 路径的窗格改由 Rust + wgpu 渲染器在 Worker 里用
// WebGPU 绘制，主线程只转交画布、外观和 Host 的差分帧，不参与绘制。只在 Host 路径上生效（新渲染器吃的是
// 差分帧）；环境不支持 WebGPU 时照旧用现有渲染器。默认启用与删开关见 SIGO-187。

/** 开关：`wgpu` 时启用（`sigo:debug:terminal-renderer`，没有界面入口，开发与验收手工写入）。 */
export const TERMINAL_RENDERER_SWITCH = "sigo:debug:terminal-renderer";

function switchedOn(): boolean {
  try {
    return localStorage.getItem(TERMINAL_RENDERER_SWITCH) === "wgpu";
  } catch {
    // 读不到存储（隐私模式等）：按关处理。
    return false;
  }
}

const stats = { renderers: 0, frames: 0, totalMs: 0, last: "", unavailable: "" };
let registered = false;

function registerStats() {
  if (registered) return;
  registered = true;
  registerDevHudSection({
    id: "renderer",
    title: "渲染器",
    order: 2,
    rows: () => [
      { label: "窗格", value: String(stats.renderers) },
      {
        label: "每帧（到 GPU 做完）",
        value: stats.frames
          ? `${(stats.totalMs / stats.frames).toFixed(2)} ms 均值 · ${stats.last}`
          : "—",
      },
      ...(stats.unavailable ? [{ label: "不可用", value: stats.unavailable }] : []),
    ],
  });
}

function noteEvent(event: RendererEvent) {
  if (event.kind === "rendered") {
    stats.frames += 1;
    stats.totalMs += event.gpuMs;
    stats.last = `${event.gpuMs.toFixed(2)} ms`;
  } else if (event.kind === "unavailable") {
    stats.unavailable = event.reason;
  } else if (event.kind === "error") {
    console.error(`终端渲染器出错：${event.message}`);
  }
}

/**
 * 给一个 Host 路径窗格建新渲染器：开关打开且环境支持 WebGPU 时返回，否则 undefined（用现有渲染器）。
 * 返回的渲染器归调用方所有，窗格卸载时 dispose。
 */
export async function hostTerminalRenderer(): Promise<TerminalRenderer | undefined> {
  if (!switchedOn()) return undefined;
  if (!(await terminalRendererSupported())) {
    stats.unavailable = "没有 WebGPU 适配器";
    registerStats();
    return undefined;
  }
  registerStats();
  stats.renderers += 1;
  return createTerminalRenderer({ report: true, onEvent: noteEvent });
}
