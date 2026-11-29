// 浏览器测试夹具：录差分帧、并排挂「现有渲染器」与「新渲染器」两个终端视图、截图读像素。
// 只经公开接口：@sigo/terminal-view 的 mountTerminalView（model / renderer 选项）与本包 client。
import { ScreenMirror } from "@sigo/terminal-host/client";
import { decodeHostFrame } from "@sigo/terminal-host/contract";
import { loadTerminalEngine, mountTerminalView } from "@sigo/terminal-view";
import type { TerminalAppearanceUpdate, TerminalView } from "@sigo/terminal-view";
import { inject } from "vitest";
import { commands, page } from "vitest/browser";

import { createTerminalRendererHost, terminalRendererSupported } from "../client.ts";
import type {
  RenderedEvent,
  RendererBackendPreference,
  TerminalRenderer,
  TerminalRendererHost,
} from "../client.ts";
import type { RecordedFrames } from "./commands.ts";

declare module "vitest/browser" {
  interface BrowserCommands {
    recordScreenFrames(
      chunks: readonly string[],
      cols: number,
      rows: number,
    ): Promise<RecordedFrames>;
  }
}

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
 * 测试用终端字体：JetBrains Mono（与新渲染器内置字体同一份文件），页面里登记成 @font-face，现有渲染器
 * 与新渲染器画的是同一个字体，并排比较的是光栅差异而不是字体差异。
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

/** 用原生差分器把每段 VT 文本录成一批差分帧；没有原生模块时返回原因。 */
export async function record(
  chunks: readonly string[],
  cols: number,
  rows: number,
): Promise<ArrayBuffer[][] | string> {
  const result = await commands.recordScreenFrames(chunks, cols, rows);
  if (result.kind === "unavailable") return result.reason;
  return result.batches.map((batch) => batch.map(decodeBase64));
}

/**
 * 跑这组测试的前提：原生 Host 模块（录帧）与新渲染器可用（WebGPU 适配器，或回退的 WebGL2，SIGO-187）。
 * 返回不满足的原因（调用方跳过）。CI 上 Host 模块一定编过，缺了直接失败；没有 GPU 的 CI 机器上 WebGPU
 * 拿不到适配器时走 WebGL2（软件光栅）照常跑。
 */
export async function prerequisites(): Promise<string | undefined> {
  const probe = await record([""], 2, 1);
  if (typeof probe === "string") {
    const reason = `没有终端 Host 原生模块：${probe}`;
    if (inject("ci")) throw new Error(`CI 上渲染器测试的前提不满足：${reason}`);
    return reason;
  }
  return (await terminalRendererSupported()) ? undefined : "没有 WebGPU 适配器，也没有 WebGL2";
}

export interface Pane {
  readonly host: HTMLElement;
  readonly view: TerminalView;
  readonly mirror: ScreenMirror;
  readonly renderer: TerminalRenderer | undefined;
  /** 喂一份 Host 帧（镜像拿全部；屏幕帧另拷一份给新渲染器）。 */
  push(frame: ArrayBuffer): void;
  /** 等新渲染器画完下一帧（GPU 做完）；现有渲染器等两帧。返回新渲染器这一帧的耗时报告。 */
  settle(): Promise<RenderedEvent | undefined>;
  cleanup(): void;
}

/** 从源码跑的渲染宿主（测试用 worker.ts，不经构建产物）。 */
export function createTestHost(backend: RendererBackendPreference = "auto"): TerminalRendererHost {
  return createTerminalRendererHost({
    backend,
    createWorker: () => new Worker(new URL("../worker.ts", import.meta.url), { type: "module" }),
  });
}

let sharedTestHost: TerminalRendererHost | undefined;

/** 测试默认共用的宿主（同页面共用一个 Worker，与工作台一致）。 */
export function testHost(): TerminalRendererHost {
  sharedTestHost ??= createTestHost();
  return sharedTestHost;
}

/** 挂一个终端视图：`gpu` 为 true 时画面交给新渲染器（Worker + WebGPU），否则用现有 CanvasRenderer。 */
export async function mountPane(options: {
  gpu: boolean;
  cols: number;
  rows: number;
  appearance?: TerminalAppearanceUpdate;
  /** 开在哪个渲染宿主上；默认测试共用的那个（一个 Worker、一个 GPU 设备）。 */
  host?: TerminalRendererHost;
}): Promise<Pane> {
  const engine = await loadTerminalEngine();
  await loadProbeFonts();
  const host = document.createElement("div");
  host.style.display = "inline-block";
  host.style.margin = "4px";
  document.body.append(host);
  const mirror = new ScreenMirror();
  const renderer = options.gpu
    ? (options.host ?? testHost()).createRenderer({ report: true })
    : undefined;
  const view = mountTerminalView(host, {
    engine,
    cols: options.cols,
    rows: options.rows,
    appearance: options.appearance ?? PROBE_APPEARANCE,
    model: mirror,
    ...(renderer && { renderer }),
  });
  if (renderer) {
    const status = await renderer.status;
    if (status.kind !== "ready") throw new Error(`新渲染器不可用：${status.reason}`);
  }
  return {
    host,
    view,
    mirror,
    renderer,
    push(bytes) {
      const frame = decodeHostFrame(bytes);
      mirror.apply(frame);
      // 历史帧只进镜像（回看用）；新渲染器只吃屏幕帧，与工作台 Host 路径一致。
      if (frame.kind !== "history") renderer?.pushFrame(bytes.slice(0));
      view.refresh();
    },
    async settle() {
      if (!renderer) {
        await nextFrames(2);
        return undefined;
      }
      return renderer.whenRendered();
    },
    cleanup() {
      view.dispose();
      renderer?.dispose();
      host.remove();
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

/** 两张截图并排拼成一张 PNG（左现有、右新渲染器）写进证据目录；没设 SIGO_EVIDENCE_DIR 就不写。 */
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
