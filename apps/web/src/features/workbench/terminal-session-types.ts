// 终端观察窗格的共享类型与纯计算：连接状态、窗格连接对象、接管判断与格子换算。
// 生命周期在 terminal-session.ts，数据通道、输入与接管在 local-vt/local-vt-link.ts（ADR-0028）。
import type { TerminalView } from "@sigo/terminal-view";
import type { ControlHolder, TerminalGrid } from "@sigo/terminals/contract";
import type { ReactNode } from "react";

import type { EnvironmentClient } from "../environment/environment-api.ts";
import type { terminalLook } from "../settings/terminal-appearance.ts";
import type { PaneConnection } from "./pane-chrome.tsx";

export type ViewStatus = PaneConnection;

/** 别处刚输入过的提示：谁、要不要挂接管提示条（本机此前持有输入权时才挂）。 */
export interface TakeoverNotice {
  holder: ControlHolder | undefined;
  banner: boolean;
}

export interface ViewerConnection {
  /** 终端所在电脑的环境接口。 */
  client: EnvironmentClient;
  signal: AbortSignal;
  visible: boolean;
  /** 可见性每变一次加一：异步操作（粘贴）据此判断发起后窗格是否藏起来过。 */
  visibilityRevision: number;
  /** 窗口交接的目标槽里：只挂载和绘制，不算前台可见。 */
  preparing?: boolean;
  /** 未提交的输入每作废一次加一（藏起窗格、暂停输入）。 */
  inputRevision?: number;
  cancelClipboard?: () => void;
  /** 隐藏期间数据流结束：再显示时重新连接。 */
  reconnectOnShow?: boolean;
  disconnect: () => void;
  terminal?: TerminalView;
  /** 终端创建时的调色板；配色变了且没在操作时重连，按新配色重画。 */
  look?: ReturnType<typeof terminalLook>;
  /** 视图已挂上、第一屏已到。 */
  painted?: boolean;
  /** 数据通道上的这个终端（SIGO-285 起唯一的显示路径）：挂上画面后才有。 */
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
    /**
     * 补拉更早历史用的锚（SIGO-287）：本地最旧的几行文字（历史为空时是屏幕顶部几行）与本地历史行数、屏幕行数。
     * 备用屏没有可回看的主屏历史，为 undefined。
     */
    oldestLines(
      count: number,
    ): Promise<{ lines: string[]; scrollback: number; rows: number } | undefined>;
    /** 持有输入权且可见时能重绘。 */
    canRedraw(): boolean;
    /** 让程序整屏重画（PTY 行数临时减一再改回）；没发时返回 false。 */
    redraw(): boolean;
  };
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

/** 环境既没有 WebGPU 也没有 WebGL2：终端画不出来。 */
export class TerminalRendererUnavailable extends Error {
  constructor() {
    super("终端渲染器不可用：这个浏览器既没有 WebGPU 也没有 WebGL2");
    this.name = "TerminalRendererUnavailable";
  }
}

/** 页面没有跨源隔离（拿不到 SharedArrayBuffer）：本地终端引擎跑不起来（ADR-0028）。 */
export class TerminalPresentationUnavailable extends Error {
  constructor() {
    super("终端无法显示：这个页面没有跨源隔离，浏览器不提供 SharedArrayBuffer");
    this.name = "TerminalPresentationUnavailable";
  }
}

/** 外层窗格卡片当前表面（决策 0023）；不在卡片里（单个终端页）返回空串。 */
export function cardSurface(container: HTMLElement | null) {
  const card = container?.closest<HTMLElement>('[data-slot="pane-card"]');
  return card ? getComputedStyle(card).getPropertyValue("--pane-card-surface").trim() : "";
}

/**
 * 这一端正被看着：页面在前台、窗口有焦点。获得注意时按本端尺寸接管（GLOSSARY「接管」，ADR-0016），
 * 同 tmux 的 `window-size latest`：尺寸跟最近被看着的一端走，看着的那一端不留白。
 * 窗格本身还要可见（后台挂着的标签不算），由调用方另查。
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
