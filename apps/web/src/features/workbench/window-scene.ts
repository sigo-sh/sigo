import type { TerminalReference } from "@sigo/terminals/contract";
import { createContext, use } from "react";

import { terminalLink } from "../terminals/terminal-links.ts";
import { afterPaint } from "./after-paint.ts";
import { spaceLink, workbenchLink } from "./workbench-links.ts";
import { WorkbenchSelection, type PresentResult } from "./workbench-selection.ts";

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
  /** 已交给目标工作区等远程第一屏（全系统唯一的等待）：工作区到时自己再开一次，这里不再重试。 */
  waiting?: boolean;
}

interface WindowSceneState {
  request?: WindowSceneRequest;
  /** `holding`：本机重画等待（≤150 ms），入口、画面、地址都不动（重画完同帧切），也不挡输入。 */
  phase: "idle" | "holding" | "opening" | "failed";
  error?: string;
}

/** 单终端页焦点：等它在主区挂出来，最多等这么多帧。 */
const TERMINAL_FOCUS_FRAMES = 120;

/**
 * 窗口持有打开意图（ADR-0028）。所有终端常挂、画面在本地，打开只有三种走法：
 * - 工作区目标：交给目标所在的工作区就地呈现（选中态 store + 画布），地址跟在这一帧上屏之后；
 * - 工作区还没挂上（别的电脑、刚出现的 core）或布局没读到：留在「正在打开」，工作区挂上、读到后 `offer` 再试；
 * - 单终端页与空工作台：直接改地址，由路由画出来。
 * 远程终端第一屏没到时，工作区返回 `"waiting"`：主区保留旧画面，到了再开一次——这是全系统唯一的等待。
 */
export class WindowSceneHandoff {
  #controller: AbortController | undefined;
  #accepted: ((opened: boolean) => void) | undefined;
  #listeners = new Set<() => void>();
  #state: WindowSceneState = { phase: "idle" };
  /** 最近一次打开完成的目标（就地呈现不发通知，只记下来给「重选当前目标」与前进后退比较）。 */
  #displayed: WindowSceneTarget | undefined;
  /** 选中态与就地呈现入口（SIGO-290）。 */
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

  displayed(): WindowSceneTarget | undefined {
    return this.#displayed;
  }

  reset() {
    this.cancel();
    this.#displayed = undefined;
  }

  cancel = () => {
    this.#accepted?.(false);
    this.#accepted = undefined;
    this.#controller?.abort();
    this.#controller = undefined;
    if (this.#state.phase !== "idle") this.#set({ phase: "idle" });
  };

  open(intent: WindowSceneIntent): Promise<boolean> {
    const retry = this.#state.phase === "failed" && this.#state.request?.intent === intent;
    // 新的意图让之前就地呈现还没跟上的地址更新作废。
    this.#presentation += 1;
    this.#accepted?.(false);
    this.#controller?.abort();
    this.#controller = new AbortController();
    const request: WindowSceneRequest = { intent, signal: this.#controller.signal };
    const accepted = new Promise<boolean>((resolve) => {
      this.#accepted = resolve;
    });
    let resolved: Promise<WindowSceneTarget> | WindowSceneTarget;
    try {
      resolved = intent.resolve(request.signal, retry);
    } catch {
      // 解析同步抛出：与异步解析失败同一句提示（下面 then 的拒绝分支）。
      this.#set({ phase: "opening", request });
      this.fail(request, "Could not read target layout. Please try again.");
      return accepted;
    }
    if (resolved instanceof Promise) {
      this.#set({ phase: "opening", request });
      void resolved.then(
        (target) => {
          if (!this.isCurrent(request)) return;
          this.#advance({ ...request, target });
          this.#watch(this.#state.request);
        },
        () => this.fail(request, "Could not read target layout. Please try again."),
      );
    } else {
      // 能同步解析的目标先试就地呈现：做得到时点击这一帧不发任何交接通知。
      this.#advance({ ...request, target: resolved });
      this.#watch(this.#state.request);
    }
    return accepted;
  }

  /** 目标还在准备时逐帧核对：布局变了（终端移走、删除）就按新位置重来。 */
  #watch(request: WindowSceneRequest | undefined) {
    if (!request?.target || !request.intent.revalidate) return;
    const check = () => {
      const current = this.#state.request;
      if (
        current?.signal !== request.signal ||
        request.signal.aborted ||
        this.#state.phase !== "opening" ||
        !current.target
      )
        return;
      let next: WindowSceneTarget;
      try {
        next = request.intent.revalidate!(current.target, request.signal);
      } catch {
        this.fail(current, "Could not verify target layout. Please try again.");
        return;
      }
      if (!sameTarget(current.target, next)) this.#advance({ ...current, target: next });
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  }

  /** 按目标推进一次：就地呈现、等工作区挂上，或直接改地址。 */
  #advance(request: WindowSceneRequest & { target: WindowSceneTarget }) {
    const { target } = request;
    if (target.kind !== "workspace") {
      this.#commitAddress(request);
      return;
    }
    const result = this.selection.present(target, request.intent.focus);
    this.#settle(request, result);
  }

  #settle(request: WindowSceneRequest, result: PresentResult) {
    if (typeof result === "object" && "failure" in result) {
      if (this.#state.request !== request) this.#set({ phase: "opening", request });
      this.fail(request, result.failure);
      return;
    }
    if (result === "holding") {
      // 本机重画等待（≤150 ms）：画面、选择、地址都不动，也不挡输入；入口也不先切（侧栏与主区同帧），
      // 工作区重画完自己再开一次。
      this.#accepted?.(false);
      this.#accepted = undefined;
      this.#set({ phase: "holding", request });
      return;
    }
    if (result === "waiting" || result === "pending") {
      this.#set({
        phase: "opening",
        request: result === "waiting" ? { ...request, waiting: true } : request,
      });
      return;
    }
    this.#presented(result, request.intent);
  }

  /** 工作区已经切好画面与选中态：撤掉准备，地址等这一帧上屏之后跟上。 */
  #presented(shown: WindowWorkspaceTarget, intent: WindowSceneIntent) {
    this.#accepted?.(true);
    this.#accepted = undefined;
    this.#controller = undefined;
    this.#displayed = shown;
    if (this.#state.phase !== "idle") this.#set({ phase: "idle" });
    const presentation = this.#presentation;
    this.selection.track(
      new Promise<void>((resolve) => afterPaint(resolve)).then(() => {
        if (presentation !== this.#presentation) return;
        return intent.navigate(shown);
      }),
    );
  }

  /** 单终端页与空工作台：改地址后由路由画出来，焦点交给新页面的终端。 */
  #commitAddress(request: WindowSceneRequest & { target: WindowSceneTarget }) {
    if (this.#state.request !== request) this.#set({ phase: "opening", request });
    const { target, intent } = request;
    void intent.navigate(target).then(
      () => {
        if (!this.isCurrent(request)) return;
        // 地址已是这个页面：工作区的就地选择让给地址。
        this.selection.clear();
        this.#displayed = target;
        this.#accepted?.(true);
        this.#accepted = undefined;
        this.#controller = undefined;
        this.#set({ phase: "idle" });
        if (target.kind === "terminal") focusTerminalPage(intent.focus);
      },
      () => this.fail(request, "Could not update workbench URL. Please try again."),
    );
  }

  /** 工作区挂上、布局读到或恢复时调：还在等这个工作区的打开意图再试一次。 */
  offer(environmentId: string, coreId: string) {
    const { phase, request } = this.#state;
    const target = request?.target;
    if (
      phase !== "opening" ||
      !request ||
      request.waiting ||
      request.signal.aborted ||
      target?.kind !== "workspace" ||
      target.environmentId !== environmentId ||
      target.coreId !== coreId
    )
      return;
    this.#settle(request, this.selection.present(target, request.intent.focus));
  }

  blocksInput() {
    return this.#state.phase === "opening";
  }

  isCurrent(request: Pick<WindowSceneRequest, "signal">) {
    return this.#state.request?.signal === request.signal && !request.signal.aborted;
  }

  fail(request: Pick<WindowSceneRequest, "signal">, error: string) {
    if (!this.isCurrent(request)) return;
    this.#controller?.abort();
    this.#accepted?.(false);
    this.#accepted = undefined;
    this.#set({ ...this.#state, phase: "failed", error });
    this.#state.request?.intent.restoreAddress?.();
  }
}

/** 单终端页挂出来后把焦点交给它的终端（输入框，`focus: "output"` 时是输出区）。 */
function focusTerminalPage(focus: WindowSceneIntent["focus"]) {
  focusWhenReady(
    () =>
      document.querySelector<HTMLElement>(
        '.window-scene-slot[data-scene-role="active"] .terminal-page-stage',
      ),
    focus,
  );
}

/**
 * 新场景上屏后把焦点交给它的焦点窗格。窗格可能还没挂出来（刚建的终端、刚换到前台的电脑），逐帧再找，最多等
 * `TERMINAL_FOCUS_FRAMES` 帧；期间焦点被用户挪到别处（不在 body、不在打开前的元素上）就不再抢。
 */
export function focusWhenReady(find: () => Element | null, focus: WindowSceneIntent["focus"]) {
  const opener = document.activeElement;
  let frames = 0;
  const attempt = () => {
    const panel = find();
    const active = document.activeElement;
    // 焦点被用户挪到别处（不在 body、不在打开前的元素、也不在目标里）：不抢。
    if (active && active !== opener && active !== document.body && !panel?.contains(active)) return;
    const viewport = panel?.querySelector<HTMLElement>(".terminal-viewport");
    if (panel && viewport && viewport.clientWidth > 0) {
      focusScene(panel, focus);
      // 输入框要等终端连上才可用：先停在输出区，可用后再进输入框。
      const landed = document.activeElement;
      if (landed && panel.contains(landed) && (focus === "output" || landed.matches("textarea")))
        return;
    }
    frames += 1;
    if (frames < TERMINAL_FOCUS_FRAMES) requestAnimationFrame(attempt);
  };
  attempt();
}

/** 把焦点交给场景里的焦点窗格：默认进输入框，`focus: "output"` 时停在输出区。浮层、表单占着焦点时不抢。 */
export function focusScene(panel: Element, focus?: WindowSceneIntent["focus"]) {
  const active = document.activeElement;
  if (
    active?.closest('[role="menu"], [role="listbox"]') ||
    (active?.matches('input, textarea, [contenteditable="true"]') &&
      !active.closest(".terminal-viewport"))
  )
    return;
  if (
    document.querySelector(
      ':modal, [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
    )
  )
    return;
  const viewport =
    panel.querySelector<HTMLElement>('[data-focused="true"] .terminal-viewport') ??
    panel.querySelector<HTMLElement>(".terminal-viewport");
  const input =
    focus !== "output" && viewport?.querySelector<HTMLElement>("textarea:not(:disabled, [inert])");
  (input || viewport)?.focus({ preventScroll: true });
}

export const WindowSceneContext = createContext<WindowSceneHandoff | undefined>(undefined);
/**
 * 一层主区在窗口里的角色：`active` 是显示着的那层；`source` 是打开别处期间保留的旧画面（不收输入）；
 * `hidden` 是常挂在后台的层（别的电脑、别的 core、单终端页下面的工作区），挂着终端但不显示、不接管。
 */
export const WindowSceneRole = createContext<"active" | "source" | "hidden">("active");
export function useWindowScene() {
  const scene = use(WindowSceneContext);
  if (!scene) throw new Error("Workbench window is missing scene handoff.");
  return scene;
}
