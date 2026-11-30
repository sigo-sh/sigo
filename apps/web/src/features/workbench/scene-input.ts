import { MAX_TERMINAL_INPUT_BYTES } from "@sigo/terminals/contract";

import type { SceneRequest } from "./space-switch.ts";

/** 目标已经发布、但网格仍在接管中。队列属于这个窗格的订阅和这一次请求。 */
export class SceneInput {
  #queued: (() => void)[] = [];
  #bytes = 0;
  #active = true;
  readonly #discard: () => void;
  constructor(request: SceneRequest, subscription: AbortSignal, discard: () => void) {
    this.#discard = discard;
    const signal = AbortSignal.any([request.signal, subscription]);
    if (signal.aborted) this.cancel();
    else signal.addEventListener("abort", () => this.cancel(), { once: true });
  }
  hold(value: string, send: () => void) {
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
  }
  commit() {
    if (!this.#active) return;
    this.#active = false;
    for (const send of this.#queued.splice(0)) send();
    this.#bytes = 0;
  }
  cancel() {
    if (this.#queued.length) this.#discard();
    this.#queued = [];
    this.#bytes = 0;
    this.#active = false;
  }
}
