// 渲染模块的共用底座：发回窗格使用方的消息，以及每个窗格、每块单画布的状态表。渲染模块跑在主线程（ADR-0028），
// 消息经 setOutlet 直接回给 client。
import type { WebRenderer, WebSurface } from "#wasm";

import type {
  RendererBackend,
  RendererEvent,
  RendererLook,
  RendererOverlay,
  SurfacePlacement,
} from "./contract.ts";
import type { PaneScreen } from "./worker-screen.ts";

/** 一个窗格在渲染模块里的状态。 */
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
  /** 是否已完成至少一次 prepare（避免未脏在屏窗格重复 prepare）。 */
  prepared: boolean;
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
  readonly backend: RendererBackend;
  target: WebSurface | undefined;
  /** 画面还没建好时换来的画布或尺寸。 */
  pendingCanvas: HTMLCanvasElement | undefined;
  pendingSize: { width: number; height: number } | undefined;
  /** 这一帧要画的窗格，按 layout 给的顺序。 */
  placements: readonly SurfacePlacement[];
  /** 最近一次 layout 的序号（presented 回报它）。 */
  seq: number;
  /** 最近一次已提交上屏的 layout 序号。 */
  presentedSeq: number;
  /** 布局变了，要整块重画。 */
  dirty: boolean;
  failed: boolean;
}

export const panes: Map<number, Pane> = new Map();
export const surfaces: Map<number, Surface> = new Map();

type Outlet = (event: RendererEvent) => void;

/** client 接上之前没有收消息的一方（client 先 setOutlet 再发消息，这里不会丢事件）。 */
let outlet: Outlet | undefined;

/** client 接上事件的去处。 */
export function setOutlet(next: Outlet): void {
  outlet = next;
}

export function post(event: RendererEvent): void {
  outlet?.(event);
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function fail(pane: Pane, error: unknown): void {
  if (pane.failed) return;
  pane.failed = true;
  post({ kind: "error", pane: pane.id, message: messageOf(error) });
}
