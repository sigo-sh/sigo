import type { TerminalReference } from "@sigo/terminals/contract";
import { createContext, use } from "react";

import { terminalLink } from "../terminals/terminal-links.ts";
import { afterPaint } from "./after-paint.ts";
import { spaceLink, workbenchLink } from "./workbench-links.ts";
import { WorkbenchSelection } from "./workbench-selection.ts";
import { workspacePosition } from "./workspace-position.ts";

export interface WindowWorkspaceTarget {
  kind: "workspace";
  environmentId: string;
  coreId: string;
  spaceId: string;
  tabId?: string;
  paneId?: string;
}
/** 还没有 Space 的工作台：交接不挂窗格，只把地址和空状态提交出去。 */
export interface WindowEmptyTarget {
  kind: "empty";
  environmentId: string;
  coreId: string;
}

export type WindowSceneTarget =
  | WindowWorkspaceTarget
  | WindowEmptyTarget
  | { kind: "terminal"; reference: TerminalReference };

export function sceneLocation(target: WindowSceneTarget) {
  return target.kind === "terminal" ? target.reference : target;
}

export function sceneLink(target: WindowSceneTarget) {
  if (target.kind === "terminal") return terminalLink(target.reference);
  if (target.kind === "empty") return workbenchLink(target.environmentId);
  return {
    ...spaceLink(target.environmentId, target.coreId, target.spaceId),
    ...(target.tabId && { state: { tabId: target.tabId } }),
  };
}

export function sameTarget(a: WindowSceneTarget, b: WindowSceneTarget) {
  if (a.kind === "terminal" && b.kind === "terminal") {
    return (
      a.reference.environmentId === b.reference.environmentId &&
      a.reference.coreId === b.reference.coreId &&
      a.reference.address === b.reference.address
    );
  }
  if (a.kind === "empty")
    return b.kind === "empty" && a.environmentId === b.environmentId && a.coreId === b.coreId;
  return (
    a.kind === "workspace" &&
    b.kind === "workspace" &&
    a.environmentId === b.environmentId &&
    a.coreId === b.coreId &&
    a.spaceId === b.spaceId &&
    a.tabId === b.tabId &&
    a.paneId === b.paneId
  );
}

export interface WindowSceneIntent {
  focus?: "output";
  /** 用户点的入口，解析前就已知；入口据此立即切换视觉高亮（见 `pending-choice.ts`）。 */
  choice?: WindowSceneTarget;
  resolve(signal: AbortSignal, retry: boolean): Promise<WindowSceneTarget> | WindowSceneTarget;
  revalidate?(target: WindowSceneTarget, signal: AbortSignal): WindowSceneTarget;
  restoreAddress?(): void;
  navigate(target: WindowSceneTarget): Promise<void>;
}

export interface WindowSceneRequest {
  intent: WindowSceneIntent;
  signal: AbortSignal;
  target?: WindowSceneTarget;
}

interface WindowSceneState {
  displayed?: WindowSceneTarget;
  request?: WindowSceneRequest;
  recent?: WindowSceneTarget | undefined;
  slot: number;
  publication?: "retained" | "current" | "candidate";
  phase: "idle" | "opening" | "published" | "failed";
  error?: string;
  inputBlocked?: boolean;
}

/** 窗口持有意图。信号同时约束布局读取、画面采样及首键队列。 */
export class WindowSceneHandoff {
  #controller: AbortController | undefined;
  #interrupted:
    | { target: WindowSceneTarget; intent: WindowSceneIntent; publication: "current" | "candidate" }
    | undefined;
  #retryAfterRecovery: Pick<WindowSceneState, "request" | "error"> | undefined;
  #accepted: ((opened: boolean) => void) | undefined;
  #listeners = new Set<() => void>();
  #state: WindowSceneState = { phase: "idle", slot: 0 };
  /** 本机本地呈现的选中态与就地呈现入口（SIGO-290）。 */
  readonly selection = new WorkbenchSelection();
  /** 意图的代次：就地呈现后延到下一帧的地址更新只在仍是最后一次意图时执行。 */
  #presentation = 0;

  snapshot = () => this.#state;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(state: WindowSceneState) {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }

  remember(displayed: WindowSceneTarget) {
    if (!this.#state.displayed) this.#set({ ...this.#state, displayed });
  }

  reset() {
    this.#interrupted = undefined;
    this.#retryAfterRecovery = undefined;
    this.cancel();
    if (this.#state.displayed || this.#state.recent)
      this.#set({ phase: "idle", slot: this.#state.slot });
  }

  // 新选择准备期间仍展示上一个完整首画。如果这次选择取消或失败，给已显示目标新票，
  // 重新核对它当前的画面和输入权；之前票上的按键随旧信号销毁。
  #recoverDisplayed() {
    const interrupted = this.#interrupted;
    const state = this.#state;
    if (!interrupted || state.displayed !== interrupted.target) return false;
    this.#interrupted = undefined;
    this.#retryAfterRecovery =
      state.phase === "failed" ? { request: state.request!, error: state.error! } : undefined;
    this.#accepted?.(false);
    this.#accepted = undefined;
    this.#controller?.abort();
    this.#controller = new AbortController();
    this.#set({
      ...state,
      phase: "published",
      publication: interrupted.publication,
      request: {
        intent: interrupted.intent,
        target: interrupted.target,
        signal: this.#controller.signal,
      },
    });
    return true;
  }

  finish() {
    this.#interrupted = undefined;
    const failure = this.#retryAfterRecovery;
    this.#retryAfterRecovery = undefined;
    this.cancel();
    if (failure && this.#state.phase === "idle")
      this.#set({ ...this.#state, ...failure, phase: "failed" });
  }

  cancel = () => {
    if (this.#state.phase === "opening" && this.#recoverDisplayed()) return;
    this.#accepted?.(false);
    this.#accepted = undefined;
    this.#controller?.abort();
    this.#controller = undefined;
    if (this.#state.phase !== "idle")
      this.#set({
        phase: "idle",
        slot: this.#state.slot,
        ...(this.#state.recent && { recent: this.#state.recent }),
        ...(this.#state.displayed && { displayed: this.#state.displayed }),
      });
  };

  open(intent: WindowSceneIntent) {
    const { phase, displayed, publication, request: previous } = this.#state;
    if (
      phase === "published" &&
      displayed &&
      previous &&
      (publication === "current" || publication === "candidate")
    )
      this.#interrupted = { target: displayed, intent: previous.intent, publication };
    this.#retryAfterRecovery = undefined;
    const position = workspacePosition();
    if (!this.#state.displayed && position)
      this.remember({
        kind: "workspace",
        environmentId: position.environmentId,
        coreId: position.coreId,
        spaceId: position.spaceId,
        tabId: position.tabId,
      });
    const retry = this.#state.phase === "failed" && this.#state.request?.intent === intent;
    // 新的意图让之前就地呈现还没跟上的地址更新作废。
    this.#presentation += 1;
    if (!retry && this.#presentInPlace(intent)) return Promise.resolve(true);
    this.#accepted?.(false);
    this.#controller?.abort();
    this.#controller = new AbortController();
    const request = { intent, signal: this.#controller.signal };
    const accepted = new Promise<boolean>((resolve) => {
      this.#accepted = resolve;
    });
    const pending = () => this.#set({ ...this.#state, phase: "opening", request });
    const ready = (target: WindowSceneTarget) => {
      if (request.signal.aborted) return;
      this.#set({ ...this.#state, phase: "opening", request: { ...request, target } });
      if (!intent.revalidate) return;
      const check = () => {
        const current = this.#state.request;
        if (
          current?.signal !== request.signal ||
          request.signal.aborted ||
          this.#state.phase !== "opening"
        )
          return;
        this.revalidate(current);
        requestAnimationFrame(check);
      };
      requestAnimationFrame(check);
    };
    try {
      const target = intent.resolve(request.signal, retry);
      if (target instanceof Promise) {
        pending();
        void target.then(ready, () => this.fail(request, "没能读取目标布局，请重试。"));
      } else ready(target);
    } catch {
      pending();
      this.fail(request, "没能读取目标布局，请重试。");
    }
    return accepted;
  }

  /**
   * 就地呈现（ADR-0028，SIGO-290）：目标能同步解析、当前工作台能直接切过去时，在这一个调用栈里切好画面与选中态，
   * 取消还在准备的上一次选择，地址更新跟在后面。没有准备、发布与回执。做不到时返回 false，走完整交接。
   */
  #presentInPlace(intent: WindowSceneIntent): boolean {
    if (!this.selection.presenting) return false;
    const probe = new AbortController();
    let resolved: Promise<WindowSceneTarget> | WindowSceneTarget;
    try {
      resolved = intent.resolve(probe.signal, false);
    } catch {
      // 这里只是探测能不能就地切：解析失败（任何异常）都交给完整交接，它会重新解析，并按同一失败给出
      // 「没能读取目标布局」的提示与重试。异常没有被吞掉，只是换到会报告它的那条路径。
      return false;
    }
    if (resolved instanceof Promise) {
      // 要等网络的目标走完整交接（会重新解析）；这次探测的结果丢弃。
      probe.abort();
      resolved.catch(() => undefined);
      return false;
    }
    if (resolved.kind !== "workspace") return false;
    const shown = this.selection.present(resolved, intent.focus);
    if (!shown) return false;
    this.#interrupted = undefined;
    this.#retryAfterRecovery = undefined;
    this.#accepted?.(false);
    this.#accepted = undefined;
    this.#controller?.abort();
    this.#controller = undefined;
    const settle = () =>
      this.#set({
        phase: "idle",
        slot: this.#state.slot,
        displayed: shown,
        ...(this.#state.recent && { recent: this.#state.recent }),
      });
    // 还在准备的完整交接要当场撤掉（它的入口高亮跟着准备中的选择）。已经空闲时，画面与选中态已由选中态 store
    // 与画布切好：`displayed` 与地址都等这一帧上屏后再跟上，整页按新地址的重渲染不挤进点击这一帧。
    if (this.#state.phase !== "idle" || this.#state.request || this.#state.error) settle();
    const presentation = this.#presentation;
    this.selection.track(
      new Promise<void>((resolve) => afterPaint(resolve)).then(() => {
        if (presentation !== this.#presentation) return;
        if (this.#state.phase === "idle") settle();
        return intent.navigate(shown);
      }),
    );
    return true;
  }

  blocksInput() {
    return (
      this.#state.phase === "opening" ||
      (this.#state.phase === "failed" && !!this.#state.inputBlocked)
    );
  }

  isCurrent(request: Pick<WindowSceneRequest, "signal">) {
    return this.#state.request?.signal === request.signal && !request.signal.aborted;
  }

  revalidate(request: WindowSceneRequest) {
    if (!request.target || !this.isCurrent(request) || this.#state.request !== request)
      return false;
    if (this.#state.phase !== "opening" || !request.intent.revalidate) return true;
    try {
      const target = request.intent.revalidate(request.target, request.signal);
      if (sameTarget(request.target, target)) return true;
      this.#set({ ...this.#state, request: { ...request, target } });
    } catch {
      this.fail(request, "没能核对目标布局，请重试。");
    }
    return false;
  }

  publish(
    request: WindowSceneRequest,
    publication: WindowSceneState["publication"] = "retained",
    tabId?: string,
  ) {
    if (request.signal.aborted || !request.target || this.#state.request !== request) return false;
    this.#accepted?.(true);
    this.#accepted = undefined;
    // 完整交接发布的画面按地址显示，之前就地呈现的选择作废。
    this.selection.clear();
    this.#set({
      phase: "published",
      request,
      displayed:
        request.target.kind === "workspace" && tabId && tabId !== request.target.tabId
          ? { ...request.target, tabId }
          : request.target,
      recent: publication === "candidate" ? this.#state.displayed : this.#state.recent,
      publication,
      slot: this.#state.slot + Number(publication === "candidate"),
    });
    return true;
  }

  fail(request: Pick<WindowSceneRequest, "signal">, error: string) {
    if (!this.isCurrent(request) || ("target" in request && request !== this.#state.request))
      return;
    this.#controller?.abort();
    this.#accepted?.(false);
    this.#accepted = undefined;
    const published = this.#state.phase === "published";
    const rollback = published && this.#state.publication === "candidate";
    this.#set({
      ...(rollback
        ? {
            slot: this.#state.slot - 1,
            request: this.#state.request!,
            ...(this.#state.recent && { displayed: this.#state.recent }),
          }
        : this.#state),
      inputBlocked: published && !rollback,
      phase: "failed",
      error,
    });
    this.#state.request?.intent.restoreAddress?.();
    if (this.#state.phase === "failed") this.#recoverDisplayed();
  }
}

export const WindowSceneContext = createContext<WindowSceneHandoff | undefined>(undefined);
export const WindowPane = createContext<WindowWorkspaceTarget | undefined>(undefined);
export const WindowCandidate = createContext<WindowSceneRequest | undefined>(undefined);
export const WindowSceneRole = createContext<"active" | "source" | "target">("active");
export function useWindowScene() {
  const scene = use(WindowSceneContext);
  if (!scene) throw new Error("工作台窗口缺少场景交接。");
  return scene;
}
