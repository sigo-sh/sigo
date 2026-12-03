// 渲染模块的共用底座：全局（Worker 或主线程）、发回窗格使用方的消息，以及每个窗格、每块单画布的状态表。
// 渲染模块不绑线程（SIGO-286）：默认跑在渲染 Worker 里，消息经 postMessage；主线程提交时同一套模块跑在页面里，
// 消息经 setOutlet 换成直接回调。
import type { WebRenderer, WebSurface } from "#wasm";

import type { RendererEvent, RendererLook, RendererOverlay, SurfacePlacement } from "./contract.ts";
import type { PaneScreen } from "./worker-screen.ts";

/** Worker 全局里用到的部分（包按 DOM lib 编译，不引入 WebWorker lib 以免两套全局类型冲突）。 */
interface WorkerScope {
  addEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
  postMessage(message: RendererEvent, transfer?: Transferable[]): void;
  requestAnimationFrame?: (callback: () => void) => number;
  fonts?: FontFaceSet;
}

export const scope = globalThis as unknown as WorkerScope;

/** 一个窗格在 Worker 里的状态。 */
export interface Pane {
  readonly id: number;
  readonly report: boolean;
  renderer: WebRenderer | undefined;
  look: RendererLook | undefined;
  /** 待应用的交互图层，按收到的顺序。 */
  readonly pending: RendererOverlay[];
  /** 收到的窗格更新数，含 openOnSurface，跳过文字回读；随 rendered 报回。 */
  received: number;
  /** 上次报回之后从屏幕 SAB 拉了几次、花了多久。 */
  applied: number;
  applyMs: number;
  dirty: boolean;
  failed: boolean;
  blinkTimer: ReturnType<typeof setInterval> | undefined;
  blinkOn: boolean;
  /** 屏幕 SAB 输入（SIGO-285）：格子从它读。 */
  screen: PaneScreen | undefined;
  /** 等这一帧画完再回的读文字请求。 */
  readonly reads: number[];
  /** 开在哪块单画布上（SIGO-286）。 */
  readonly surface: number;
}

/** 一块单画布（SIGO-286）：主区全部窗格画在它上面。 */
export interface Surface {
  readonly id: number;
  target: WebSurface | undefined;
  /** 画面还没建好时换来的画布或尺寸。 */
  pendingCanvas: OffscreenCanvas | HTMLCanvasElement | undefined;
  pendingSize: { width: number; height: number } | undefined;
  /** 这一帧要画的窗格，按 layout 给的顺序。 */
  placements: readonly SurfacePlacement[];
  /** 最近一次 layout 的序号（presented 回报它）。 */
  seq: number;
  /** 布局变了，要整块重画。 */
  dirty: boolean;
  failed: boolean;
}

export const panes: Map<number, Pane> = new Map();
export const surfaces: Map<number, Surface> = new Map();

type Outlet = (event: RendererEvent, transfer?: Transferable[]) => void;

let outlet: Outlet = (event, transfer) => scope.postMessage(event, transfer);

/** 主线程提交（SIGO-286）：事件不经 postMessage，直接交给主线程一侧。 */
export function setOutlet(next: Outlet): void {
  outlet = next;
}

export function post(event: RendererEvent, transfer?: Transferable[]): void {
  outlet(event, transfer);
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function fail(pane: Pane, error: unknown): void {
  if (pane.failed) return;
  pane.failed = true;
  post({ kind: "error", pane: pane.id, message: messageOf(error) });
}
