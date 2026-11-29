import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * macOS 原生画布原型（SIGO-190，ADR-0019）：加载 Rust 原生模块，给 Electron 主进程一个 `NativeCanvas`。
 * 原型默认不启用，只有原型入口（`pnpm --filter @sigo/terminal-native-canvas prototype`）会用它。
 */

/** 画布推来的一件事：一段编码好的 PTY 输入、焦点变化或绘制错误。 */
export type NativeCanvasEvent =
  /** `at`：按键事件时刻（秒，与 {@link NativeCanvasModule.uptime} 同一时钟）。 */
  /** `handled`：原生视图开始处理这次按键的时刻（同一时钟）。 */
  | {
      readonly kind: "input";
      readonly bytes: Uint8Array;
      readonly at: number;
      readonly handled: number;
    }
  | { readonly kind: "focus"; readonly focused: boolean }
  | { readonly kind: "error"; readonly message: string };

export interface NativeCanvasOptions {
  /** true：画布在网页之上；false：在网页之下（网页对应区域要透明）。 */
  readonly above: boolean;
  readonly fontSize: number;
  /** `display-link`：CADisplayLink 每个显示帧回调里画；`immediate`：差分帧一到就画。 */
  readonly pacing?: "display-link" | "immediate";
  /** 关掉 CAMetalLayer 的垂直同步。 */
  readonly immediatePresent?: boolean;
}

export interface NativeCanvasStats {
  readonly frames: number;
  readonly applied: number;
  readonly lastMs: number;
  readonly meanMs: number;
  /** 最近一次 present 的时刻（秒，同 {@link NativeCanvasModule.uptime}）。 */
  readonly presentedAt: number;
}

export interface NativeCanvas {
  /** 按网页里窗格的矩形（CSS 像素，相对网页视图左上角）摆放，返回能放下的行列。 */
  place(
    rect: { x: number; y: number; width: number; height: number },
    zoom: number,
  ): { cols: number; rows: number };
  /** 应用一份差分帧（ADR-0017 帧格式）。 */
  applyFrame(frame: Uint8Array): number;
  focus(): void;
  stats(): NativeCanvasStats;
  destroy(): void;
}

export interface NativeCanvasModule {
  /** 系统启动以来的秒数（NSEvent.timestamp 的时钟），分段计时用。 */
  uptime(): number;
  /** `handle` 是 `BrowserWindow.getNativeWindowHandle()`。 */
  create(
    handle: Uint8Array,
    options: NativeCanvasOptions,
    onEvent: (event: NativeCanvasEvent) => void,
  ): NativeCanvas;
}

export type LoadedNativeCanvas =
  | { readonly kind: "loaded"; readonly path: string; readonly native: NativeCanvasModule }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface LoadOptions {
  /** 包根目录；默认是本包。 */
  readonly root?: string;
  readonly platform?: string;
  readonly arch?: string;
  readonly exists?: (path: string) => boolean;
  /** 加载 `.node`；默认 Node 的 require（N-API 在 Node 与 Electron 间 ABI 兼容）。 */
  readonly require?: (path: string) => unknown;
}

const NATIVE_FILE = "native-canvas.node";

interface RawCanvas {
  place(x: number, y: number, width: number, height: number, zoom: number): unknown;
  applyFrame(frame: Uint8Array): number;
  focus(): void;
  stats(): unknown;
  destroy(): void;
}

interface RawExports {
  nativeCanvasSupported(): boolean;
  nativeCanvasUptime(): number;
  NativeCanvas: new (
    handle: Uint8Array,
    options: { above: boolean; fontSize: number; pacing?: string; immediatePresent?: boolean },
    onEvent: (event: unknown) => void,
  ) => RawCanvas;
}

function isRawExports(value: unknown): value is RawExports {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof Reflect.get(value, "nativeCanvasSupported") === "function" &&
    typeof Reflect.get(value, "nativeCanvasUptime") === "function" &&
    typeof Reflect.get(value, "NativeCanvas") === "function"
  );
}

function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** 原生回调交来的事件也当外部输入：认不出的当绘制错误报上去。napi 把没有的字段给成 null。 */
function readEvent(event: unknown): NativeCanvasEvent {
  if (typeof event === "object" && event !== null) {
    const input: unknown = Reflect.get(event, "input");
    if (input instanceof Uint8Array)
      return {
        kind: "input",
        bytes: input,
        at: finite(Reflect.get(event, "at")),
        handled: finite(Reflect.get(event, "handled")),
      };
    const focus: unknown = Reflect.get(event, "focus");
    if (typeof focus === "boolean") return { kind: "focus", focused: focus };
    const error: unknown = Reflect.get(event, "error");
    if (typeof error === "string") return { kind: "error", message: error };
  }
  return { kind: "error", message: "原生画布交来认不出的事件" };
}

function readGrid(value: unknown): { cols: number; rows: number } {
  if (typeof value !== "object" || value === null) return { cols: 1, rows: 1 };
  return {
    cols: Math.max(1, finite(Reflect.get(value, "cols"))),
    rows: Math.max(1, finite(Reflect.get(value, "rows"))),
  };
}

function wrap(exports: RawExports): NativeCanvasModule {
  return {
    uptime: () => exports.nativeCanvasUptime(),
    create: (handle, options, onEvent) => {
      const raw = new exports.NativeCanvas(
        handle,
        {
          above: options.above,
          fontSize: options.fontSize,
          ...(options.pacing && { pacing: options.pacing }),
          ...(options.immediatePresent !== undefined && {
            immediatePresent: options.immediatePresent,
          }),
        },
        (event) => onEvent(readEvent(event)),
      );
      return {
        place: (rect, zoom) => readGrid(raw.place(rect.x, rect.y, rect.width, rect.height, zoom)),
        applyFrame: (frame) => raw.applyFrame(frame),
        focus: () => raw.focus(),
        stats: () => {
          const stats: unknown = raw.stats();
          const read = (key: string) =>
            typeof stats === "object" && stats !== null ? finite(Reflect.get(stats, key)) : 0;
          return {
            frames: read("frames"),
            applied: read("applied"),
            lastMs: read("lastMs"),
            meanMs: read("meanMs"),
            presentedAt: read("presentedAt"),
          };
        },
        destroy: () => raw.destroy(),
      };
    },
  };
}

/**
 * 找本机构建的原生模块（`SIGO_NATIVE_CANVAS_BUILD=1 pnpm build` 在 macOS 上编出的 `dist/native/<平台>-<架构>/`）并加载。
 * 找不到、加载失败或系统太旧时返回 `unavailable` 与原因，不抛错。
 */
export function loadNativeCanvas({
  root = fileURLToPath(new URL("..", import.meta.url)),
  platform = process.platform,
  arch = process.arch,
  exists = existsSync,
  require = createRequire(import.meta.url),
}: LoadOptions = {}): LoadedNativeCanvas {
  if (platform !== "darwin")
    return { kind: "unavailable", reason: `原生画布只支持 macOS（当前 ${platform}）` };
  const path = join(root, "dist", "native", `${platform}-${arch}`, NATIVE_FILE);
  if (!exists(path))
    return {
      kind: "unavailable",
      reason: `没有原生画布的本地构建（${path}）：装 Rust 工具链后运行 SIGO_NATIVE_CANVAS_BUILD=1 pnpm build`,
    };
  let exports: unknown;
  try {
    exports = require(path);
  } catch (error) {
    return {
      kind: "unavailable",
      reason: `加载 ${path} 失败：${error instanceof Error ? error.message : String(error)}`,
    };
  }
  if (!isRawExports(exports))
    return { kind: "unavailable", reason: "原生模块没有导出 NativeCanvas / nativeCanvasSupported" };
  if (!exports.nativeCanvasSupported())
    return { kind: "unavailable", reason: "需要 macOS 14 或更新" };
  return { kind: "loaded", path, native: wrap(exports) };
}
