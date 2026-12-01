import { SceneImages } from "./scene-images.ts";
import type {
  WindowSceneHandoff,
  WindowSceneRequest,
  WindowWorkspaceTarget,
} from "./window-scene.ts";

/** 每个本机工作台一份。票据对象的身份贯穿准备、发布、接管和回收。 */
export interface SceneRequest {
  readonly window?: { scene: WindowSceneHandoff; ticket: WindowSceneRequest };
  readonly scope: string;
  readonly tabId: string | undefined;
  readonly generation: number;
  readonly from: string;
  readonly fromTabId: string | undefined;
  readonly fromReady: boolean;
  readonly target: string;
  readonly signal: AbortSignal;
}

interface SwitchState {
  readonly tryCache?: boolean;
  readonly presentingPrewarm?: boolean;
  readonly displayed?: string;
  readonly request?: SceneRequest;
  readonly phase: "idle" | "sizing" | "preparing" | "presenting" | "published" | "failed";
  readonly displayedReady: boolean;
  readonly reason?: string;
}

export class SpaceSwitch {
  readonly images = new SceneImages();
  #generation = 0;
  #state: SwitchState = { phase: "idle", displayedReady: false };
  #controller: AbortController | undefined;
  #listeners = new Set<() => void>();

  readonly scope: string;
  #tabFor: (target: string) => string | undefined = () => undefined;

  #showTab: ((space: string, tabId: string | undefined) => void) | undefined;

  readonly cacheEnabled: boolean;
  readonly fitBeforePublish: boolean;

  constructor(scope = "", cacheEnabled = false, fitBeforePublish = true) {
    this.fitBeforePublish = fitBeforePublish;
    this.cacheEnabled = cacheEnabled;
    this.scope = scope;
  }

  registerTabs(
    resolve: (target: string) => string | undefined,
    show?: (space: string, tabId: string | undefined) => void,
  ) {
    this.#tabFor = resolve;
    this.#showTab = show;
    return () => {
      if (this.#tabFor === resolve) {
        this.#tabFor = () => undefined;
        this.#showTab = undefined;
      }
    };
  }

  isCurrent(request: SceneRequest) {
    return this.#state.request === request && !request.signal.aborted;
  }

  inputMode(space: string, tabId?: string) {
    const { displayed, phase, displayedReady, request } = this.#state;
    if (space !== displayed || phase === "preparing" || phase === "sizing") return "blocked";
    if (phase === "presenting" || phase === "published")
      return tabId === undefined || tabId === request?.tabId ? "queue" : "blocked";
    if (tabId !== undefined && tabId !== this.#tabFor(space)) return "blocked";
    return displayedReady ? "open" : "blocked";
  }

  canClaim(space: string, tabId?: string) {
    const { phase, request } = this.#state;
    if (phase === "sizing")
      return space === request?.target && (tabId === undefined || tabId === request.tabId);
    const mode = this.inputMode(space, tabId);
    return mode === "open" || (phase === "published" && mode === "queue");
  }

  openWindow(scene: WindowSceneHandoff, ticket: WindowSceneRequest, target: WindowWorkspaceTarget) {
    if (!scene.revalidate(ticket)) return;
    const from = this.#state.displayed ?? target.spaceId;
    const tab = target.tabId ?? this.#tabFor(target.spaceId);
    const request = this.request(from, target.spaceId, tab, { scene, ticket });
    ticket.signal.addEventListener(
      "abort",
      () => {
        if (this.isCurrent(request)) this.reset(this.#state.displayed);
      },
      { once: true, signal: request.signal },
    );
    return () => {
      if (
        this.isCurrent(request) &&
        (this.#state.phase === "preparing" || this.#state.phase === "sizing")
      )
        this.reset(this.#state.displayed);
    };
  }

  navigate(target: string | undefined, tabId?: string) {
    const { displayed, request, phase, displayedReady } = this.#state;
    if (
      (phase === "preparing" || phase === "sizing") &&
      request?.target === target &&
      (tabId === undefined || request?.tabId === tabId)
    )
      return;
    if (!displayed || !target) return this.reset(target);
    if (displayed !== target || (tabId !== undefined && tabId !== this.#tabFor(displayed)))
      return this.request(displayed, target, tabId);
    if (phase === "preparing" || phase === "sizing") {
      if (displayedReady) this.reset(displayed);
      else this.request(displayed, displayed);
    }
  }

  snapshot = () => this.#state;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  #set(state: SwitchState) {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }

  request(
    from: string,
    target: string,
    tabId = this.#tabFor(target),
    window?: SceneRequest["window"],
  ): SceneRequest {
    this.#controller?.abort();
    this.#controller = new AbortController();
    const request = {
      ...(window && { window }),
      scope: this.scope,
      tabId,
      fromTabId: this.#tabFor(from),
      from,
      fromReady: this.#state.displayed ? this.#state.displayedReady : true,
      target,
      generation: ++this.#generation,
      signal: this.#controller.signal,
    };
    this.#set({
      displayed: from,
      displayedReady: request.fromReady,
      request,
      phase: "preparing",
      tryCache:
        !(window?.ticket.target?.kind === "workspace" && window.ticket.target.paneId) &&
        this.cacheEnabled &&
        (from !== target || request.fromTabId !== tabId),
    });
    return request;
  }

  prepare(request: SceneRequest) {
    if (this.isCurrent(request) && this.#state.phase === "preparing" && this.#state.tryCache)
      this.#set({ ...this.#state, tryCache: false });
  }

  beginSizing(request: SceneRequest) {
    if (this.isCurrent(request) && this.#state.phase === "preparing")
      this.#set({ ...this.#state, phase: "sizing" });
  }

  publish(request: SceneRequest, presentingPrewarm = false) {
    const { phase } = this.#state;
    if (!this.isCurrent(request) || (phase !== "preparing" && phase !== "sizing")) return false;
    if (request.window && !request.window.scene.revalidate(request.window.ticket)) return false;
    if (request.window) request.window.scene.publish(request.window.ticket);
    this.#showTab?.(request.target, request.tabId);
    this.#set({
      displayed: request.target,
      displayedReady: false,
      request,
      phase: phase === "sizing" ? "published" : "presenting",
      ...(presentingPrewarm && { presentingPrewarm }),
    });
    return true;
  }

  allowControl(request: SceneRequest) {
    if (this.isCurrent(request) && this.#state.phase === "presenting")
      this.#set({ ...this.#state, phase: "published" });
  }
  finish(request: SceneRequest) {
    if (!this.isCurrent(request) || this.#state.phase !== "published") return;
    this.#controller?.abort();
    this.#set({ displayed: request.target, displayedReady: true, phase: "idle" });
    if (request.window?.scene.isCurrent(request.window.ticket)) request.window.scene.cancel();
  }

  fail(request: SceneRequest, reason: string) {
    if (!this.isCurrent(request)) return;
    this.#controller?.abort();
    this.#set({ ...this.#state, phase: "failed", reason });
    request.window?.scene.fail(request.window.ticket, reason);
  }

  /** 已暂存目标 DOM、旧根仍遮挡时贴图失败，恢复实际显示的一方。 */
  failBeforeReveal(request: SceneRequest, reason: string) {
    if (!this.isCurrent(request)) return;
    this.#showTab?.(request.from, request.fromTabId);
    this.#set({
      displayed: request.from,
      displayedReady: request.fromReady,
      request,
      phase: "failed",
      reason,
    });
    this.#controller?.abort();
    request.window?.scene.fail(request.window.ticket, reason);
  }

  reset(displayed?: string) {
    this.#controller?.abort();
    this.#set({ ...(displayed && { displayed }), displayedReady: !!displayed, phase: "idle" });
  }
}

export function spaceSwitchMode() {
  if (typeof document.startViewTransition !== "function") return undefined;
  try {
    const mode = localStorage.getItem("sigo:debug:space-switch");
    if (mode === null) return "canvas-hot";
    return mode === "canvas" || mode === "canvas-hot" ? mode : undefined;
  } catch {
    return "canvas-hot";
  }
}

export function spaceSwitchEnabled() {
  return !!spaceSwitchMode();
}
