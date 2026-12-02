// 渲染 Worker 的共用底座：Worker 全局、发回主线程的消息，以及每个窗格在 Worker 里的状态表。
import type { WebRenderer } from "#wasm";

import type { RendererEvent, RendererLook, RendererOverlay } from "./contract.ts";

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
  canvas: OffscreenCanvas;
  capture?: number | undefined;
  renderer: WebRenderer | undefined;
  /** 渲染器还没建好时换来的画布或尺寸：建好后再用上。 */
  pendingCanvas: OffscreenCanvas | undefined;
  pendingSize: { width: number; height: number } | undefined;
  look: RendererLook | undefined;
  /** 待应用的差分帧与交互图层，按收到的顺序（图层要配合同一时刻的网格尺寸）。 */
  readonly pending: (ArrayBuffer | RendererOverlay)[];
  /** 收到的窗格更新数，含 open，跳过文字回读；随 rendered 报回。 */
  received: number;
  applied: number;
  applyMs: number;
  dirty: boolean;
  /** 隐藏时释放了画布像素：换回画布（或改回尺寸）之前不画。 */
  released: boolean;
  failed: boolean;
  blinkTimer: ReturnType<typeof setInterval> | undefined;
  blinkOn: boolean;
  /** 等这一帧画完再回的读文字请求。 */
  readonly reads: number[];
}

export const panes: Map<number, Pane> = new Map();

export function post(event: RendererEvent, transfer?: Transferable[]): void {
  // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker 全局的 postMessage 没有 targetOrigin（发回创建它的页面）
  scope.postMessage(event, transfer);
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function fail(pane: Pane, error: unknown): void {
  if (pane.failed) return;
  pane.failed = true;
  post({ kind: "error", pane: pane.id, message: messageOf(error) });
}
