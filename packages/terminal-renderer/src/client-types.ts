// 渲染器客户端的公开类型：窗格渲染器、渲染宿主与它们的选项、事件。由 client.ts 原样导出。
import type {
  RendererBackend,
  RendererBackendPreference,
  RendererEvent,
  RendererLook,
  RendererOverlay,
} from "./contract.ts";
import type { TerminalRendererSurface } from "./surface.ts";

/** 一帧的耗时报告。 */
export type RenderedEvent = Omit<Extract<RendererEvent, { kind: "rendered" }>, "pane">;

/** 交给窗格使用方的事件（窗格号已去掉；Worker 级的 backend 不在其中）。 */
export type TerminalRendererEvent =
  | { readonly kind: "ready" }
  | { readonly kind: "unavailable"; readonly reason: string }
  | { readonly kind: "error"; readonly message: string }
  | RenderedEvent;

/** 视图交来的外观：Worker 要的外观（字体文件除外，client 自己从页面样式表收集）加网格行列（定画布尺寸）。 */
export type TerminalRendererLook = Omit<RendererLook, "fonts"> & {
  readonly cols: number;
  readonly rows: number;
};

export type TerminalRendererStatus =
  | { readonly kind: "ready" }
  | { readonly kind: "unavailable"; readonly reason: string };

export interface TerminalRendererOptions {
  /** 每画一帧报一次耗时（`rendered` 事件）；性能门禁与测试用，默认关。 */
  readonly report?: boolean;
  /** 调用方可在建立或扩大画布之前预留新像素。拒绝时保留上一块画布。 */
  readonly allowCanvas?: (
    width: number,
    height: number,
    retry: () => void,
    peakPixels?: number,
  ) => boolean;
  /** 这个窗格的每个事件（已校验）。 */
  readonly onEvent?: (event: TerminalRendererEvent) => void;
  /** 开在哪个渲染宿主上；默认页面共用的那个。 */
  readonly host?: TerminalRendererHost;
}

export interface TerminalRendererHostOptions {
  /** 建 Worker；默认用包内的 worker.js。测试从源码跑时传入指向 worker.ts 的工厂。 */
  readonly createWorker?: () => Worker;
  /** 选后端：auto（默认）先试 WebGPU，拿不到适配器回退 WebGL2；webgl2 强制回退（测试、排障）。 */
  readonly backend?: RendererBackendPreference;
  /**
   * 渲染模块跑在哪、在哪提交画面（SIGO-286）：`worker`（默认）在渲染 Worker 里画、提交；`main` 在主线程里画、
   * 提交（单画布直接画页面里的 `<canvas>`，与 DOM 同一帧上屏）。解析始终在解析 worker。
   */
  readonly thread?: RendererThread;
  /** 主线程提交时加载渲染模块；默认加载包内的 worker-core.js。测试从源码跑时传入。 */
  readonly loadCore?: () => Promise<RendererCore>;
}

export type RendererThread = "worker" | "main";

/** 渲染模块（worker-core）的入口：主线程提交时 client 直接调。 */
export interface RendererCore {
  receive(data: unknown): void;
  setOutlet(outlet: (event: unknown) => void): void;
}

export interface TerminalRenderer {
  /** 在容器里建画布（转成 OffscreenCanvas 交给 Worker）；画布在第一次 configure 时按尺寸建出。只能调一次。 */
  attach(container: HTMLElement): void;
  configure(look: TerminalRendererLook): void;
  /** 保留原画面，用完整快照准备新网格；新像素就绪时在同一任务内提交命中几何。 */
  prepareGrid(
    cols: number,
    rows: number,
    snapshot: ArrayBuffer,
    commit: () => void,
    overlay?: RendererOverlay,
  ): boolean | "blocked";
  /** 取消待呈现的快照，仍显示上一次已提交的像素。 */
  cancelGrid(): void;
  /** 交互图层（SIGO-185）：与差分帧按发送顺序应用（结构化克隆，调用方可以继续持有）。 */
  overlay(state: RendererOverlay): void;
  /** 隐藏且不保留画布：释放画布像素；下一次 configure 再建回来（网格留在 Worker 里，整屏重画）。 */
  release(): void;
  /** 转交一份差分帧（ArrayBuffer 被转移，调用方之后不能再用它）。 */
  pushFrame(frame: ArrayBuffer): void;
  /**
   * 改为直接读解析 worker 的屏幕 SAB（SIGO-285，ADR-0028）：之后不再需要 pushFrame，帧号一变 Worker 自己画；
   * 屏幕换了一块 SAB 时再调一次，null 卸下。
   */
  attachScreen(buffer: SharedArrayBuffer | null): void;
  /** Worker 建好这个窗格后兑现 ready；没有 WebGPU 也没有 WebGL2、或 wasm 未构建时兑现 unavailable。 */
  readonly status: Promise<TerminalRendererStatus>;
  /**
   * 到目前为止发出的外观、画布与差分帧全都画上（GPU 做完）时兑现这一帧的耗时报告；渲染器报错时拒绝。
   * 要 `report: true`（测试、性能门禁用）。
   */
  whenRendered(signal?: AbortSignal): Promise<RenderedEvent>;
  /** 最近一次提交的绘制外观，包含画布实际采用的 DPR 和网格。 */
  readonly appearance?: TerminalRendererLook | undefined;
  /** 读这个窗格画上的屏幕文字（每行去尾空白、去末尾空行；有待画内容时等画完）。验收与开发埋点用。 */
  readText(): Promise<string>;
  dispose(): void;
}

/** 一个渲染宿主：一个 Worker、一个 GPU 设备，画开在它上面的全部窗格。 */
export interface TerminalRendererHost {
  /** 在这个宿主上开一个窗格的渲染器。 */
  createRenderer(options?: Omit<TerminalRendererOptions, "host">): TerminalRenderer;
  /** Worker 选定的后端（第一个窗格开出来时选；都不可用时兑现 undefined）。 */
  readonly backend: Promise<RendererBackend | undefined>;
  /** 开着的窗格数。 */
  readonly panes: number;
  /** 渲染模块跑在哪。 */
  readonly thread: RendererThread;
  /** 开一块单画布（SIGO-286）：主区全部窗格画在它上面。 */
  createSurface(): TerminalRendererSurface;
  /** 关掉全部窗格并结束 Worker。 */
  dispose(): void;
}
