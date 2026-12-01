import { SceneImages } from "./scene-images.ts";
import type {
  WindowSceneHandoff,
  WindowSceneRequest,
  WindowWorkspaceTarget,
} from "./window-scene.ts";

/** 每个本机工作台一份。票据对象的身份贯穿准备、发布、接管和回收。 */
export interface SceneRequest {
  readonly window: { scene: WindowSceneHandoff; ticket: WindowSceneRequest };
  readonly tabId: string | undefined;
  readonly generation: number;
  readonly from: string;
  readonly fromTabId: string | undefined;
  readonly target: string;
  readonly signal: AbortSignal;
}

interface SwitchState {
  readonly displayed?: string;
  readonly request?: SceneRequest;
  readonly phase: "idle" | "preparing" | "published" | "failed";
  readonly displayedReady: boolean;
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

  readonly prewarmEnabled: boolean;

  constructor(scope = "", prewarmEnabled = false) {
    this.prewarmEnabled = prewarmEnabled;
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
    if (space !== displayed || phase === "preparing") return "blocked";
    if (phase === "published")
      return tabId === undefined || tabId === request?.tabId ? "queue" : "blocked";
    if (tabId !== undefined && tabId !== this.#tabFor(space)) return "blocked";
    return displayedReady ? "open" : "blocked";
  }

  canClaim(space: string, tabId?: string) {
    const { phase } = this.#state;
    const mode = this.inputMode(space, tabId);
    return mode === "open" || (phase === "published" && mode === "queue");
  }

  openWindow(scene: WindowSceneHandoff, ticket: WindowSceneRequest, target: WindowWorkspaceTarget) {
    if (!scene.revalidate(ticket)) return;
    const from = this.#state.displayed ?? target.spaceId;
    const tabId = target.tabId ?? this.#tabFor(target.spaceId);
    this.#controller?.abort();
    this.#controller = new AbortController();
    const request: SceneRequest = {
      window: { scene, ticket },
      tabId,
      fromTabId: this.#tabFor(from),
      from,
      target: target.spaceId,
      generation: ++this.#generation,
      signal: this.#controller.signal,
    };
    ticket.signal.addEventListener(
      "abort",
      () => {
        if (this.isCurrent(request)) this.reset(this.#state.displayed);
      },
      { once: true, signal: request.signal },
    );
    this.#set({
      displayed: from,
      displayedReady: this.#state.displayedReady,
      request,
      phase: "preparing",
    });
  }

  snapshot = () => this.#state;
  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  #set(state: SwitchState) {
    this.#state = state;
    for (const listener of this.#listeners) listener();
  }

  publish(request: SceneRequest) {
    if (!this.isCurrent(request) || this.#state.phase !== "preparing") return false;
    const { scene, ticket } = request.window;
    if (!scene.revalidate(ticket)) return false;
    if (!scene.publish(ticket, "retained", request.tabId) || !this.isCurrent(request)) return false;
    this.#showTab?.(request.target, request.tabId);
    this.#set({
      displayed: request.target,
      displayedReady: false,
      request,
      phase: "published",
    });
    return true;
  }

  finish(request: SceneRequest) {
    if (!this.isCurrent(request) || this.#state.phase !== "published") return;
    this.#controller?.abort();
    this.#set({ displayed: request.target, displayedReady: true, phase: "idle" });
    if (request.window.scene.isCurrent(request.window.ticket)) request.window.scene.finish();
  }

  fail(request: SceneRequest, reason: string) {
    if (!this.isCurrent(request)) return;
    this.#controller?.abort();
    this.#set({ ...this.#state, phase: "failed" });
    request.window.scene.fail(request.window.ticket, reason);
  }

  reset(displayed?: string) {
    this.#controller?.abort();
    this.#set({ ...(displayed && { displayed }), displayedReady: !!displayed, phase: "idle" });
  }
}

export function spacePrewarmEnabled() {
  try {
    return localStorage.getItem("sigo:debug:space-switch") !== "canvas";
  } catch {
    return true;
  }
}
