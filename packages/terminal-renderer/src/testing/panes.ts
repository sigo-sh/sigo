// 浏览器测试夹具：挂终端视图（画面交给本包单画布上的渲染器）、截图读像素。终端状态来自同一线程里的 wasm
// libghostty-vt（@sigo/terminal-view/testing 的 VtTestTerminal），写进屏幕 SAB，渲染器直接读同一块 SAB（ADR-0028）。
// 只经公开接口：@sigo/terminal-view 的 mountTerminalView（model / renderer 选项）与本包 client。
import { mountTerminalView } from "@sigo/terminal-view";
import type { TerminalAppearanceUpdate, TerminalView } from "@sigo/terminal-view";
import { VtTestTerminal } from "@sigo/terminal-view/testing";
import { inject } from "vitest";
import { commands, page } from "vitest/browser";

import { createTerminalRendererHost } from "../client.ts";
import type {
  RenderedEvent,
  RendererBackendPreference,
  TerminalRenderer,
  TerminalRendererHost,
  TerminalRendererSurface,
} from "../client.ts";
import { loadVt } from "./vt.ts";

declare module "vitest" {
  export interface ProvidedContext {
    perfUpdate: boolean;
    evidenceDir: string;
    ci: boolean;
  }
}

/** 测试主题：16 色全给，前景、底色、光标彼此远离。 */
export const PROBE_THEME = {
  background: "#101418",
  foreground: "#e8e8e8",
  cursor: "#ffcc00",
  black: "#000000",
  red: "#e06c75",
  green: "#98c379",
  yellow: "#e5c07b",
  blue: "#61afef",
  magenta: "#c678dd",
  cyan: "#56b6c2",
  white: "#dcdfe4",
  brightBlack: "#5c6370",
  brightRed: "#ff7a85",
  brightGreen: "#b5e890",
  brightYellow: "#ffd68a",
  brightBlue: "#7cc4ff",
  brightMagenta: "#de9bff",
  brightCyan: "#72d6e2",
  brightWhite: "#ffffff",
} as const;

/**
 * 测试用终端字体：JetBrains Mono（与渲染器内置字体同一份文件），页面里登记成 @font-face，格子度量与
 * 渲染器的字形同一个字体。
 */
export const PROBE_FONT = '"JetBrains Mono", monospace';

const PROBE_FONT_FILES = [
  ["JetBrainsMono-Regular.ttf", "400", "normal"],
  ["JetBrainsMono-Bold.ttf", "700", "normal"],
  ["JetBrainsMono-Italic.ttf", "400", "italic"],
  ["JetBrainsMono-BoldItalic.ttf", "700", "italic"],
] as const;

let probeFonts: Promise<void> | undefined;

/** 在页面里登记并加载 JetBrains Mono 四个样式（只做一次）。 */
export function loadProbeFonts(): Promise<void> {
  probeFonts ??= (async () => {
    const style = document.createElement("style");
    style.textContent = PROBE_FONT_FILES.map(
      ([file, weight, fontStyle]) =>
        `@font-face { font-family: "JetBrains Mono"; src: url("${new URL(`../../crates/renderer/fonts/${file}`, import.meta.url).href}"); font-weight: ${weight}; font-style: ${fontStyle}; }`,
    ).join("\n");
    document.head.append(style);
    await Promise.all(
      PROBE_FONT_FILES.map(([, weight, fontStyle]) =>
        document.fonts.load(`${fontStyle} ${weight} 16px "JetBrains Mono"`),
      ),
    );
  })();
  return probeFonts;
}

export const PROBE_APPEARANCE: TerminalAppearanceUpdate = {
  fontFamily: PROBE_FONT,
  fontSize: 16,
  cursorBlink: false,
  theme: PROBE_THEME,
};

function decodeBase64(text: string): ArrayBuffer {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

/**
 * 跑这组测试的前提：页面跨源隔离（屏幕 SAB）、新渲染器可用（WebGPU 适配器，或回退的 WebGL2，SIGO-187）。
 * 返回不满足的原因（调用方跳过）。CI 上没有跨源隔离直接失败；没有 GPU 的 CI 机器上 WebGPU 拿不到适配器时走
 * WebGL2（软件光栅）照常跑。
 */
export async function prerequisites(): Promise<string | undefined> {
  if (!crossOriginIsolated) {
    const reason = "页面没有跨源隔离，用不了屏幕 SAB";
    if (inject("ci")) throw new Error(`CI 上渲染器测试的前提不满足：${reason}`);
    return reason;
  }
  const host = testHost();
  const probe = host.createSurface();
  const backend = await host.backend;
  probe.dispose();
  return backend ? undefined : "没有 WebGPU 适配器，也没有 WebGL2";
}

export interface Pane {
  /** 终端视图的容器（里面是窗格的占位画布，与格子同尺寸，截图按它裁）。 */
  readonly host: HTMLElement;
  readonly view: TerminalView;
  readonly terminal: VtTestTerminal;
  readonly renderer: TerminalRenderer;
  /** 这个窗格所在的单画布（一个窗格一块）。 */
  readonly surface: TerminalRendererSurface;
  /** 单画布当前的 `<canvas>`（像素尺寸按 DPR，变大或 DPR 变了会换一块）。 */
  surfaceCanvas(): HTMLCanvasElement;
  /** 写一段 VT 输出：解析、发布到屏幕 SAB 并 refresh 视图（与工作台收到新帧一样）。 */
  write(text: string): void;
  /** 等渲染器画完下一帧（GPU 做完），返回这一帧的耗时报告。窗格位置变了先重排单画布。 */
  settle(): Promise<RenderedEvent>;
  cleanup(): void;
}

/** 从源码跑的渲染宿主（测试用 worker.ts / worker-core.ts，不经构建产物）；`thread` 选渲染模块跑在哪（SIGO-286）。 */
export function createTestHost(
  backend: RendererBackendPreference = "auto",
  thread: "worker" | "main" = "worker",
): TerminalRendererHost {
  return createTerminalRendererHost({
    backend,
    thread,
    createWorker: () => new Worker(new URL("../worker.ts", import.meta.url), { type: "module" }),
    loadCore: () => import("../worker-core.ts"),
  });
}

let sharedTestHost: TerminalRendererHost | undefined;

/** 测试默认共用的宿主（同页面共用一个 Worker，与工作台一致）。 */
export function testHost(): TerminalRendererHost {
  sharedTestHost ??= createTestHost();
  return sharedTestHost;
}

/**
 * 挂一个终端视图，画面交给渲染器（Worker 里 WebGPU，或回退 WebGL2）。每个窗格开一块自己的单画布，铺在外层
 * 容器左上角（外层裁掉画布超出的部分）；裁剪区就是视图里占位画布的位置。
 */
export async function mountPane(options: {
  cols: number;
  rows: number;
  appearance?: TerminalAppearanceUpdate;
  /** 开在哪个渲染宿主上；默认测试共用的那个（一个 Worker、一个 GPU 设备）。 */
  host?: TerminalRendererHost;
  /** 挂上之前先写进去的 VT 文本。 */
  initial?: string;
}): Promise<Pane> {
  await loadProbeFonts();
  const vt = await loadVt();
  const frame = document.createElement("div");
  Object.assign(frame.style, {
    position: "relative",
    display: "inline-block",
    margin: "4px",
    overflow: "hidden",
    verticalAlign: "top",
  } satisfies Partial<CSSStyleDeclaration>);
  const host = document.createElement("div");
  frame.append(host);
  document.body.append(frame);
  const terminal = new VtTestTerminal(vt.runtime, options.cols, options.rows);
  if (options.initial) terminal.write(options.initial);
  const surface = (options.host ?? testHost()).createSurface();
  surface.attach(frame);
  const renderer = surface.createRenderer({ report: true });
  renderer.attachScreen(terminal.buffer);
  terminal.onReplace = (buffer) => renderer.attachScreen(buffer);
  const view = mountTerminalView(host, {
    cols: options.cols,
    rows: options.rows,
    appearance: options.appearance ?? PROBE_APPEARANCE,
    model: terminal.model,
    renderer,
  });
  let placed = "";
  /** 按占位画布当前的位置重排单画布（没变就不发）。 */
  const place = () => {
    const marker = host.querySelector("canvas[data-surface-pane]");
    if (!marker) return;
    const outer = frame.getBoundingClientRect();
    const inner = marker.getBoundingClientRect();
    const clip = {
      x: inner.left - outer.left,
      y: inner.top - outer.top,
      width: inner.width,
      height: inner.height,
    };
    const key = `${clip.x},${clip.y},${clip.width},${clip.height},${window.devicePixelRatio}`;
    if (key === placed) return;
    placed = key;
    surface.layout({
      width: outer.width,
      height: outer.height,
      panes: [{ renderer, clip, origin: { x: 0, y: 0 } }],
    });
  };
  place();
  const status = await renderer.status;
  if (status.kind !== "ready") throw new Error(`渲染器不可用：${status.reason}`);
  return {
    host,
    view,
    terminal,
    renderer,
    surface,
    surfaceCanvas() {
      const canvas = frame.querySelector<HTMLCanvasElement>("canvas[data-terminal-surface]");
      if (!canvas) throw new Error("单画布还没有画布");
      return canvas;
    },
    write(text) {
      terminal.write(text);
      view.refresh();
    },
    settle() {
      place();
      return renderer.whenRendered();
    },
    cleanup() {
      view.dispose();
      renderer.dispose();
      surface.dispose();
      terminal.free();
      frame.remove();
    },
  };
}

export function nextFrames(count: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) => {
      if (left === 0) resolve();
      else requestAnimationFrame(() => step(left - 1));
    };
    step(count);
  });
}

export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

/**
 * 截下元素实际上屏的像素（合成后的结果，WebGPU 画布与 2D 画布同一口径）。截整个视口再按元素位置裁：
 * Playwright WebKit 的元素截图拍不到 Worker 里 WebGPU 画的 OffscreenCanvas（恒为白），整页截图能。
 */
export async function shoot(element: Element): Promise<Pixels> {
  const base64 = await page.screenshot({ save: false });
  const blob = new Blob([decodeBase64(base64)], { type: "image/png" });
  const bitmap = await createImageBitmap(blob);
  const scale = bitmap.width / window.innerWidth;
  const rect = element.getBoundingClientRect();
  const width = Math.round(rect.width * scale);
  const height = Math.round(rect.height * scale);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("取不到 2d 上下文");
  context.drawImage(bitmap, -Math.round(rect.x * scale), -Math.round(rect.y * scale));
  return { width, height, data: context.getImageData(0, 0, width, height).data };
}

/** 两张截图并排拼成一张 PNG 写进证据目录；没设 SIGO_EVIDENCE_DIR 就不写。 */
export async function saveSideBySide(name: string, left: Pixels, right: Pixels): Promise<void> {
  const dir = inject("evidenceDir");
  if (!dir) return;
  const gap = 8;
  const canvas = new OffscreenCanvas(
    left.width + gap + right.width,
    Math.max(left.height, right.height),
  );
  const context = canvas.getContext("2d");
  if (!context) return;
  context.fillStyle = "#808080";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.putImageData(new ImageData(new Uint8ClampedArray(left.data), left.width), 0, 0);
  context.putImageData(
    new ImageData(new Uint8ClampedArray(right.data), right.width),
    left.width + gap,
    0,
  );
  const blob = await canvas.convertToBlob({ type: "image/png" });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  await commands.writeFile(`${dir}/${name}.png`, btoa(binary), { encoding: "base64" });
}
