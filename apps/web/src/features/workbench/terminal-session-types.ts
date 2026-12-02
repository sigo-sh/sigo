// 终端观察窗格的共享类型与纯计算：连接状态、窗格连接对象、接管判断、格子换算与渲染器工厂。
// 生命周期在 terminal-session.ts，输入与接管在 terminal-input-flow.ts。
import {
  createTerminalRenderer,
  terminalRendererSupported,
  type TerminalRenderer,
  type TerminalRendererOptions,
} from "@sigo/terminal-renderer/client";
import type { TerminalPasteMode, TerminalView } from "@sigo/terminal-view";
import type {
  ControlHolder,
  ControlReceipt,
  TerminalControlEvent,
  TerminalGrid,
} from "@sigo/terminals/contract";
import type { ReactNode } from "react";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import type { terminalLook } from "../settings/terminal-appearance.ts";
import type { HostInput, HostInputEvent } from "./host-control.ts";
import type { PaneConnection } from "./pane-chrome.tsx";
import type { SceneInput } from "./scene-input.ts";

/** 一段输入的结果：Host 报已写进 core，或没发出（SIGO-180 起没有别的结果）。 */
export type CommandResult = "accepted" | "unsent" | "unknown";

export type ViewStatus = PaneConnection;

/** 别处刚输入过的提示：谁、要不要挂接管提示条（本机此前持有输入权时才挂）。 */
export interface TakeoverNotice {
  holder: ControlHolder | undefined;
  banner: boolean;
}

/** 排队的一段输入，带着按键延迟追踪 ID（开发面板关闭或不是按键时没有）。 */
export interface PendingInput {
  value: string;
  trace?: number;
  paste?: QueuedPaste;
  /** Host 路径的语义化按键或鼠标事件（SIGO-186）：有它时送事件，`value` 只用于提示。 */
  event?: HostInputEvent;
}

export interface QueuedPaste {
  readonly mode: TerminalPasteMode;
  currentMode(): TerminalPasteMode | undefined;
}

export interface ViewerConnection {
  /** 终端所在电脑的环境接口。 */
  client: EnvironmentClient;
  signal: AbortSignal;
  control?: TerminalControlEvent;
  receipt?: ControlReceipt;
  visible: boolean;
  visibilityRevision: number;
  requestedVisibility: boolean;
  /** 准备中的终端只订阅和绘制。 */
  preparing?: boolean;
  sceneInput?: SceneInput;
  sceneLost?: (message?: string) => void;
  inputMode?: () => "open" | "queue" | "blocked";
  canClaim?: () => boolean;
  sizeForScene?: (request: AbortSignal) => void;
  inputRevision?: number;
  cancelClipboard?: () => void;
  sceneUnsent?: () => void;
  sceneFeed?: { live: boolean };
  reconnectOnShow?: boolean;
  disconnect: () => void;
  observeSize: (visible: boolean) => void;
  terminal?: TerminalView;
  /** 终端创建时的调色板；配色变了且没在操作时重连，按新配色重画。 */
  look?: ReturnType<typeof terminalLook>;
  targetGrid?: TerminalGrid;
  /** 接管的两侧回执与已经呈现的网格都就绪后，按原字号发布。 */
  confirmViewport?: () => void;
  /** 接管回执到达前收到的输入：按顺序排队，拿到回执后原样送出，不丢也不重。 */
  pendingInput: PendingInput[];
  /** 正在请求隐式接管；期间的输入继续排队。 */
  taking?: AbortController;
  /** 第一帧已画出。之前不接管：先按字宽算行列，也免得在画面出来前改尺寸。 */
  painted?: boolean;
  /** 本机最近一次确实拿到过输入权；别处接管时中间那条「无人操作」不清掉它，用来决定提示条是否出现。 */
  inputHeld?: boolean;
  /**
   * 终端 Host 路径（SIGO-180）：输入、粘贴、尺寸经端口直达 Host，接管时「接管 + 这次按键」连着发，
   * 不等 Companion 的回执。SIGO-183 起桌面只剩这条输入路径。
   */
  host?: HostInput;
  /** Host 路径的订阅（SIGO-181）：窗格隐藏时暂停推帧，显示时恢复（Host 先推整屏快照）。 */
  hostFeed?: {
    pause(): void;
    resume(): void;
    cell(width: number, height: number): void;
    isDirect?(): boolean;
    attachmentProof?(): string | undefined;
  };
  /** 本地 Host 收到 `take` 就接管、紧跟的按键当场写进 core（远程 Host 要等租约）。接管被拒时据此如实提示。 */
  takesBeforeArbitration?: boolean;
  /** 本地呈现路径（SIGO-285）：窗格可见性变了要告诉数据通道，变为可见时按本端尺寸接管。 */
  localVt?: {
    /**
     * 图片粘贴经数据通道（SIGO-288）：返回路径是否写入；上传、格式、路径失败抛 ImagePasteFailure。
     * `bracketed` 是发起时的 DEC 2004；`signal` 中止时取消尚未提交的那次。
     */
    pasteImage(image: Blob, bracketed: boolean, signal: AbortSignal): Promise<"written" | "unsent">;
    /**
     * 「窗格变为可见」的入口（SIGO-291，ADR-0016 修订）：`true` 即获得注意，按本窗格尺寸发「接管 + RESIZE」、
     * 不等回执；后台挂着（`false`）不接管、不改别人持有的 PTY 尺寸。常挂与切换（SIGO-290）在窗格真正上屏时调。
     */
    visibilityChanged(visible: boolean): void;
    /** 场景交接的接管确认：本机持有输入权或接管已发出，且本地画面已按窗格尺寸 reflow（不等接管回执）。 */
    confirmed(): boolean;
    /**
     * 补拉更早历史用的锚（SIGO-287）：本地最旧的几行文字（历史为空时是屏幕顶部几行）与本地历史行数、屏幕行数。
     * 备用屏没有可回看的主屏历史，为 undefined。
     */
    oldestLines(
      count: number,
    ): Promise<{ lines: string[]; scrollback: number; rows: number } | undefined>;
  };
  /** 获得注意时视口还没排好版，接管留到排好版（逐帧重试）或下一次尺寸变化。 */
  attendOnResize?: boolean;
  attendRetries?: number;
}

/**
 * 交给窗格框的几项：core 实际的行列（还没收到尺寸时没有）、控制胶囊，以及远端电脑失联时的失联条
 * （DeskStatePanes，放在窗格底部）。
 */
export interface TerminalChrome {
  grid: ReactNode;
  control: ReactNode;
  /** 被别处接管时的接管提示，挂在标题栏下方。 */
  banner: ReactNode;
  footer: ReactNode;
}

/** 桌面本机的终端 Host 没有起来（握手报不可用）：窗格按打不开处理。 */
export class TerminalHostUnavailable extends Error {
  constructor(reason: string) {
    super(`终端 Host 不可用：${reason}`);
    this.name = "TerminalHostUnavailable";
  }
}

/** 环境既没有 WebGPU 也没有 WebGL2：终端画不出来（SIGO-187 起没有主线程渲染器这条退路）。 */
export class TerminalRendererUnavailable extends Error {
  constructor() {
    super("终端渲染器不可用：这个浏览器既没有 WebGPU 也没有 WebGL2");
    this.name = "TerminalRendererUnavailable";
  }
}

/** 这一刻能直接写：Host 路径看 Host 的通道（SIGO-183 起桌面只剩这一条路径）。 */
export function writable(viewer: ViewerConnection) {
  const host = viewer.host;
  return host !== undefined && !viewer.signal.aborted && host.canWrite();
}

/** 两次控制事件里的接手方是不是同一方。 */
export function sameHolder(left: ControlHolder | undefined, right: ControlHolder | undefined) {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

/** 外层窗格卡片当前表面（决策 0023）；不在卡片里（单个终端页）返回空串。 */
export function cardSurface(container: HTMLElement | null) {
  const card = container?.closest<HTMLElement>('[data-slot="pane-card"]');
  return card ? getComputedStyle(card).getPropertyValue("--pane-card-surface").trim() : "";
}

/**
 * 这一端正被看着：页面在前台、窗口有焦点。获得注意时按本端尺寸接管（GLOSSARY「接管」，ADR-0016），
 * 同 tmux 的 `window-size latest`：尺寸跟最近被看着的一端走，看着的那一端不留白。
 * 窗格本身还要可见（后台保留的标签不算，ADR-0015），由调用方另查。
 */
export function hasAttention() {
  return document.visibilityState === "visible" && document.hasFocus();
}

/** 接管后终端铺满视口：视口由窗格区撑开（不限高），行列按视口内尺寸和字宽算。 */
export function preferredGrid(viewport: HTMLElement, terminal: TerminalView): TerminalGrid {
  const { width, height } = terminal.cellSize;
  if (!width || !height) return { cols: terminal.cols, rows: terminal.rows };
  // 扣掉画面四周的留白（host 的 p-2）。
  return {
    cols: Math.max(2, Math.floor((viewport.clientWidth - 16) / width)),
    rows: Math.max(2, Math.floor((viewport.clientHeight - 16) / height)),
  };
}

/** 窗格的画面交给 Rust 渲染器（ADR-0018）：页面共用一个渲染 Worker、一个 GPU 设备，没有 WebGPU 时回退 WebGL2；
 * 两者都没有时返回 undefined（调用方报「渲染器不可用」）。归调用方所有，窗格卸载时 dispose。
 */
export async function hostTerminalRenderer(
  report = false,
  allowCanvas?: TerminalRendererOptions["allowCanvas"],
  onFailure?: (message: string) => void,
): Promise<TerminalRenderer | undefined> {
  if (!(await terminalRendererSupported())) return undefined;
  return createTerminalRenderer({
    report,
    ...(allowCanvas && { allowCanvas }),
    onEvent(event) {
      if (event.kind === "error") onFailure?.(`终端渲染器出错：${event.message}`);
      if (event.kind === "unavailable") onFailure?.(`终端渲染器不可用：${event.reason}`);
    },
  });
}
