import { EventEmitter, once } from "node:events";

import { readTerminalEvents, type TerminalControlEvent } from "@sigo/terminals/contract";

export const recordBytes = 4096;
export const recordCount = (50 * 1024 * 1024) / recordBytes;
export const loadSeconds = 20;
export type OutputPhase = "B" | "L";

interface Output {
  beganAt?: number;
  endedAt?: number;
  records: Set<number>;
  paints: number;
  resizes: number;
}

function outputState(): Output {
  return { records: new Set(), paints: 0, resizes: 0 };
}

// 最长记录 4096 字节。保留未匹配的尾部，以识别跨帧的记录、回显和重绘前缀。
const token = new RegExp(
  String.raw`@([BL])([0-9]{5}):~{${recordBytes - 10}}\r\n|@(BEGIN|END):([BL]):|@E([0-9]{6}):([IL]):e\r\n|\x18\x1b\[!p`,
  "g",
);

export class ProbeStream {
  firstFrameAt?: number;
  control?: TerminalControlEvent;
  readonly echoes = new Map<number, { at: number; loaded: boolean }>();
  readonly output = { B: outputState(), L: outputState() };
  readonly #updates = new EventEmitter();
  #pending = "";
  #phase: Output | undefined;
  #closed?: { error: unknown };
  readonly done: Promise<void>;

  constructor(chunks: AsyncIterable<string>) {
    this.done = this.#consume(chunks).then(
      () => this.#finish(new Error("终端画面流已结束。")),
      (error: unknown) => this.#finish(error),
    );
  }

  async wait<T>(read: () => T | undefined, signal: AbortSignal): Promise<T> {
    while (true) {
      const value = read();
      if (value !== undefined) return value;
      if (this.#closed) throw this.#closed.error;
      await once(this.#updates, "update", { signal });
    }
  }

  async #consume(chunks: AsyncIterable<string>) {
    for await (const event of readTerminalEvents(chunks)) {
      const at = performance.now();
      if (event.kind === "data" && event.data.length) {
        this.firstFrameAt ??= at;
        this.#read(Buffer.from(event.data, "base64").toString("latin1"), at);
      } else if (event.kind === "control") {
        this.control = event;
      } else if (event.kind === "resize" && this.#phase) {
        this.#phase.resizes++;
      }
      this.#updates.emit("update");
    }
  }

  #read(chunk: string, at: number) {
    const text = this.#pending + chunk;
    let end = 0;
    for (const match of text.matchAll(token)) {
      end = match.index + match[0].length;
      const [, block, index, boundary, phase, echo, loaded] = match;
      if (block === "B" || block === "L") {
        const id = Number(index);
        if (id < recordCount && this.#phase === this.output[block]) this.#phase.records.add(id);
      } else if (phase === "B" || phase === "L") {
        const output = this.output[phase];
        if (boundary === "BEGIN" && output.beganAt === undefined) {
          output.beganAt = at;
          this.#phase = output;
        } else if (boundary === "END" && output.endedAt === undefined) {
          output.endedAt = at;
          this.#phase = undefined;
        }
      } else if (echo !== undefined && !this.echoes.has(Number(echo))) {
        this.echoes.set(Number(echo), { at, loaded: loaded === "L" });
      } else if (match[0] === "\x18\x1b[!p" && this.#phase) {
        this.#phase.paints++;
      }
    }
    this.#pending = text.slice(Math.max(end, text.length - recordBytes + 1));
  }

  #finish(error: unknown) {
    this.#closed = { error };
    this.#updates.emit("update");
  }
}
