import { MAX_TERMINAL_INPUT_BYTES } from "@sigo/terminals/contract";

import type { ViewerConnection } from "./terminal-session-types.ts";

/** 目标已经发布、但网格仍在接管中。队列属于这个窗格的订阅和这一次请求。 */
export class SceneInput {
  readonly requestSignal: AbortSignal;
  #queued: (() => void)[] = [];
  readonly #presses = new Set<string>();
  #bytes = 0;
  #active = true;
  readonly #released: () => void;
  readonly #discard: () => void;
  constructor(
    request: { signal: AbortSignal },
    subscription: AbortSignal,
    discard: () => void,
    released: () => void = () => {},
  ) {
    this.requestSignal = request.signal;
    this.#released = released;
    this.#discard = discard;
    const signal = AbortSignal.any([request.signal, subscription]);
    if (signal.aborted) this.cancel();
    else signal.addEventListener("abort", () => this.cancel(), { once: true });
  }
  hold(value: string, send: () => void, pressedCode?: string) {
    const bytes = new TextEncoder().encode(value).byteLength;
    if (
      !this.#active ||
      bytes > MAX_TERMINAL_INPUT_BYTES ||
      this.#queued.length >= 64 ||
      this.#bytes + bytes > 64 * MAX_TERMINAL_INPUT_BYTES
    ) {
      this.#discard();
      return;
    }
    this.#bytes += bytes;
    this.#queued.push(send);
    if (pressedCode) this.#presses.add(pressedCode);
  }
  /** 已收下的按下预留对应的松开，即使普通输入队列已满。 */
  holdRelease(code: string, send: () => void): boolean {
    if (!this.#presses.delete(code)) return false;
    this.#queued.push(send);
    return true;
  }
  commit() {
    if (!this.#active) return;
    this.#active = false;
    this.#released();
    for (const send of this.#queued.splice(0)) send();
    this.#bytes = 0;
    this.#presses.clear();
  }
  cancel() {
    if (this.#queued.length) this.#discard();
    this.#queued = [];
    this.#presses.clear();
    this.#bytes = 0;
    this.#active = false;
    this.#released();
  }
}

/** 每份队列随请求及订阅撤销；清理只能移除自己的对象，不能覆盖下一次交接。 */
export function bindSceneInput<Request extends { signal: AbortSignal }>(
  viewer: ViewerConnection,
  request: Request,
  scene: {
    isCurrent(request: Request): boolean;
    fail(request: Request, reason: string): unknown;
  },
) {
  if (viewer.sceneInput?.requestSignal === request.signal) return;
  viewer.sceneInput?.cancel();
  if (viewer.signal.aborted || !scene.isCurrent(request)) return;
  const input = new SceneInput(
    request,
    viewer.signal,
    () => viewer.sceneUnsent?.(),
    () => {
      if (viewer.sceneInput === input) {
        delete viewer.sceneInput;
        delete viewer.sceneLost;
      }
    },
  );
  viewer.sceneInput = input;
  viewer.sceneLost = (message = "目标终端已失去输入权，请重试。") => scene.fail(request, message);
  viewer.signal.addEventListener("abort", () => scene.fail(request, "目标终端连接中断，请重试。"), {
    once: true,
    signal: request.signal,
  });
}
