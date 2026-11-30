/** 每个本机工作台一份。票据对象的身份贯穿准备、发布、接管和回收。 */
export interface SceneRequest {
  readonly generation: number;
  readonly from: string;
  readonly target: string;
  readonly signal: AbortSignal;
}

interface SwitchState {
  readonly displayed?: string;
  readonly request?: SceneRequest;
  readonly phase: "idle" | "preparing" | "presenting" | "published" | "failed";
  readonly reason?: string;
}

export class SpaceSwitch {
  #generation = 0;
  #state: SwitchState = { phase: "idle" };
  #controller: AbortController | undefined;
  #listeners = new Set<() => void>();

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
      from,
      target,
      generation: ++this.#generation,
      signal: this.#controller.signal,
    };
    this.#set({ displayed: from, request, phase: "preparing" });
    return request;
  }

  publish(request: SceneRequest) {
    if (this.#state.request !== request || this.#state.phase !== "preparing") return false;
    this.#set({ displayed: request.target, request, phase: "presenting" });
    return true;
  }

  allowControl(request: SceneRequest) {
    if (this.#state.request === request && this.#state.phase === "presenting")
      this.#set({ ...this.#state, phase: "published" });
  }
  finish(request: SceneRequest) {
    if (this.#state.request !== request) return;
    this.#controller?.abort();
    this.#set({ displayed: request.target, phase: "idle" });
  }

  fail(request: SceneRequest, reason: string) {
    if (this.#state.request !== request) return;
    this.#controller?.abort();
    this.#set({ ...this.#state, phase: "failed", reason });
  }

  reset(displayed?: string) {
    this.#controller?.abort();
    this.#set({ ...(displayed && { displayed }), phase: "idle" });
  }
}

export function spaceSwitchEnabled() {
  try {
    return (
      localStorage.getItem("sigo:debug:space-switch") === "canvas" &&
      typeof document.startViewTransition === "function"
    );
  } catch {
    return false;
  }
}
