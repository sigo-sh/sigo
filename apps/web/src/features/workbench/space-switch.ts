/** 每个本机工作台一份。票据对象的身份贯穿准备、发布、接管和回收。 */
export interface SceneRequest {
  readonly scope: string;
  readonly tabId: string | undefined;
  readonly generation: number;
  readonly from: string;
  readonly fromReady: boolean;
  readonly target: string;
  readonly signal: AbortSignal;
}

interface SwitchState {
  readonly tryCache?: boolean;
  readonly displayed?: string;
  readonly request?: SceneRequest;
  readonly phase: "idle" | "preparing" | "presenting" | "published" | "failed";
  readonly displayedReady: boolean;
  readonly reason?: string;
}

export class SpaceSwitch {
  #generation = 0;
  #state: SwitchState = { phase: "idle", displayedReady: false };
  #controller: AbortController | undefined;
  #listeners = new Set<() => void>();

  readonly scope: string;
  #tabFor: (target: string) => string | undefined = () => undefined;

  readonly cacheEnabled: boolean;

  constructor(scope = "", cacheEnabled = false) {
    this.cacheEnabled = cacheEnabled;
    this.scope = scope;
  }

  registerTabs(resolve: (target: string) => string | undefined) {
    this.#tabFor = resolve;
    return () => {
      if (this.#tabFor === resolve) this.#tabFor = () => undefined;
    };
  }

  isCurrent(request: SceneRequest) {
    return this.#state.request === request && !request.signal.aborted;
  }

  inputMode(space: string) {
    const { displayed, phase, displayedReady } = this.#state;
    if (space !== displayed || phase === "preparing") return "blocked";
    if (phase === "presenting" || phase === "published") return "queue";
    return displayedReady ? "open" : "blocked";
  }

  navigate(target: string | undefined) {
    const { displayed, request, phase, displayedReady } = this.#state;
    if (phase === "preparing" && request?.target === target) return;
    if (!displayed || !target) return this.reset(target);
    if (displayed !== target) return this.request(displayed, target);
    if (phase === "preparing") {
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

  request(from: string, target: string): SceneRequest {
    this.#controller?.abort();
    this.#controller = new AbortController();
    const request = {
      scope: this.scope,
      tabId: this.#tabFor(target),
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
      tryCache: this.cacheEnabled && from !== target,
    });
    return request;
  }

  prepare(request: SceneRequest) {
    if (this.isCurrent(request) && this.#state.phase === "preparing" && this.#state.tryCache)
      this.#set({ ...this.#state, tryCache: false });
  }

  publish(request: SceneRequest) {
    if (!this.isCurrent(request) || this.#state.phase !== "preparing") return false;
    this.#set({ displayed: request.target, displayedReady: false, request, phase: "presenting" });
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
  }

  fail(request: SceneRequest, reason: string) {
    if (!this.isCurrent(request)) return;
    this.#controller?.abort();
    this.#set({ ...this.#state, phase: "failed", reason });
  }

  /** 已暂存目标 DOM、旧根仍遮挡时贴图失败，恢复实际显示的一方。 */
  failBeforeReveal(request: SceneRequest, reason: string) {
    if (!this.isCurrent(request)) return;
    this.#set({
      displayed: request.from,
      displayedReady: request.fromReady,
      request,
      phase: "failed",
      reason,
    });
    this.#controller?.abort();
  }

  reset(displayed?: string) {
    this.#controller?.abort();
    this.#set({ ...(displayed && { displayed }), displayedReady: !!displayed, phase: "idle" });
  }
}

export function spaceSwitchMode() {
  try {
    const mode = localStorage.getItem("sigo:debug:space-switch");
    return (mode === "canvas" || mode === "canvas-hot") &&
      typeof document.startViewTransition === "function"
      ? mode
      : undefined;
  } catch {
    return undefined;
  }
}

export function spaceSwitchEnabled() {
  return !!spaceSwitchMode();
}
