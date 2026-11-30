import { SceneImages } from "./scene-images.ts";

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
    if (space !== displayed || phase === "preparing" || phase === "sizing") return "blocked";
    if (phase === "presenting" || phase === "published") return "queue";
    return displayedReady ? "open" : "blocked";
  }

  canClaim(space: string) {
    const { phase, request } = this.#state;
    if (phase === "sizing") return space === request?.target;
    return (
      this.inputMode(space) === "open" || (phase === "published" && space === this.#state.displayed)
    );
  }

  navigate(target: string | undefined) {
    const { displayed, request, phase, displayedReady } = this.#state;
    if ((phase === "preparing" || phase === "sizing") && request?.target === target) return;
    if (!displayed || !target) return this.reset(target);
    if (displayed !== target) return this.request(displayed, target);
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

  beginSizing(request: SceneRequest) {
    if (this.isCurrent(request) && this.#state.phase === "preparing")
      this.#set({ ...this.#state, phase: "sizing" });
  }

  publish(request: SceneRequest) {
    const { phase } = this.#state;
    if (!this.isCurrent(request) || (phase !== "preparing" && phase !== "sizing")) return false;
    this.#set({
      displayed: request.target,
      displayedReady: false,
      request,
      phase: phase === "sizing" ? "published" : "presenting",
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
