import type { TerminalReference } from "@sigo/terminals/contract";
import { createContext, use } from "react";

import type { PanePosition } from "./workspace-position.ts";

export interface WindowSceneTarget {
  reference: TerminalReference;
  pane?: PanePosition;
}

export interface WindowSceneIntent {
  resolve(signal: AbortSignal, retry: boolean): Promise<WindowSceneTarget> | WindowSceneTarget;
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
  phase: "idle" | "opening" | "published" | "failed";
  error?: string;
}

/** 窗口持有意图。信号同时约束布局读取、画面采样及首键队列。 */
export class WindowSceneHandoff {
  #controller: AbortController | undefined;
  #accepted: ((opened: boolean) => void) | undefined;
  #listeners = new Set<() => void>();
  #state: WindowSceneState = { phase: "idle" };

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

  cancel = () => {
    this.#accepted?.(false);
    this.#accepted = undefined;
    this.#controller?.abort();
    this.#controller = undefined;
    if (this.#state.phase !== "idle") this.#set({ phase: "idle" });
  };

  open(intent: WindowSceneIntent) {
    const retry = this.#state.phase === "failed" && this.#state.request?.intent === intent;
    this.#accepted?.(false);
    this.#controller?.abort();
    this.#controller = new AbortController();
    const request = { intent, signal: this.#controller.signal };
    const accepted = new Promise<boolean>((resolve) => {
      this.#accepted = resolve;
    });
    this.#set({ ...this.#state, phase: "opening", request });
    void Promise.resolve()
      .then(() => intent.resolve(request.signal, retry))
      .then(
        (target) => {
          if (!request.signal.aborted)
            this.#set({ ...this.#state, phase: "opening", request: { ...request, target } });
        },
        () => this.fail(request, "没能读取目标布局，请重试。"),
      );
    return accepted;
  }

  blocksInput() {
    const { phase, displayed, request } = this.#state;
    return (
      phase === "opening" || (phase === "failed" && !!displayed && displayed === request?.target)
    );
  }

  isCurrent(request: Pick<WindowSceneRequest, "signal">) {
    return this.#state.request?.signal === request.signal && !request.signal.aborted;
  }

  publish(request: WindowSceneRequest) {
    if (request.signal.aborted || !request.target || this.#state.request !== request) return false;
    this.#set({ phase: "published", request, displayed: request.target });
    this.#accepted?.(true);
    this.#accepted = undefined;
    return true;
  }

  fail(request: Pick<WindowSceneRequest, "signal">, error: string) {
    if (request.signal.aborted) return;
    this.#controller?.abort();
    this.#accepted?.(false);
    this.#accepted = undefined;
    this.#set({ ...this.#state, phase: "failed", error });
  }
}

export const WindowSceneContext = createContext<WindowSceneHandoff | undefined>(undefined);
export const WindowPane = createContext<PanePosition | undefined>(undefined);
export const WindowSceneRole = createContext<"active" | "source" | "target">("active");
export function useWindowScene() {
  const scene = use(WindowSceneContext);
  if (!scene) throw new Error("工作台窗口缺少场景交接。");
  return scene;
}
