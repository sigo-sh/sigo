// 测试用的本地终端（`@sigo/terminal-view/testing`）：同一线程里的 wasm libghostty-vt（@sigo/terminal-vt 的 VtTerminal）
// 解析测试写的 VT 文本，每次写完读屏发布到屏幕 SAB（ScreenWriter），视图读 {@link VtScreenModel}，渲染器挂同一块
// SAB。与工作台本地呈现路径同一套格式（ADR-0028），只是没有解析 worker。
import { ScreenWriter } from "@sigo/terminal-vt/screen";
import type { VtRuntime, VtTerminal } from "@sigo/terminal-vt/vt";

import type { TerminalSearchOutcome } from "../view-api.ts";
import { VtScreenModel } from "./model.ts";

/** SAB 容量：测试网格都在这以内；超出时换一块更大的。 */
const MIN_CAPACITY = { cols: 256, rows: 128 } as const;

const encoder = new TextEncoder();

export class VtTestTerminal {
  readonly #terminal: VtTerminal;
  #writer: ScreenWriter;
  readonly model: VtScreenModel;
  /** 屏幕换了一块 SAB 时通知（渲染器重新 attachScreen）。 */
  onReplace: ((buffer: SharedArrayBuffer) => void) | undefined;

  constructor(runtime: VtRuntime, cols: number, rows: number) {
    this.#terminal = runtime.createTerminal(cols, rows);
    this.#writer = new ScreenWriter(
      Math.max(cols, MIN_CAPACITY.cols),
      Math.max(rows, MIN_CAPACITY.rows),
    );
    this.#publish(true);
    this.model = new VtScreenModel(this.#writer.buffer, (start, count) =>
      this.#terminal.history(start, count),
    );
  }

  /** 屏幕 SAB（交给渲染器的 attachScreen）。 */
  get buffer(): SharedArrayBuffer {
    return this.#writer.buffer;
  }

  /** 读屏并发布到 SAB（读屏要在读历史之前：两者共用终端的脏标记）。 */
  #publish(full: boolean) {
    const frame = this.#terminal.capture(full);
    this.#terminal.takeEvents();
    if (!this.#writer.fits(frame.cols, frame.rows)) {
      this.#writer = new ScreenWriter(
        Math.max(frame.cols, this.#writer.capCols),
        Math.max(frame.rows, this.#writer.capRows),
      );
      this.#writer.publish(this.#terminal.capture(true), this.#terminal.title);
      this.model.replace(this.#writer.buffer);
      this.onReplace?.(this.#writer.buffer);
      return;
    }
    this.#writer.publish(frame, this.#terminal.title);
  }

  /** 写一段 VT 输出并发布；模型随之读进来（视图要另调 refresh）。 */
  write(text: string | Uint8Array): void {
    this.#terminal.write(typeof text === "string" ? encoder.encode(text) : text);
    this.#publish(false);
    this.model.sync();
  }

  /** 像 PTY 改尺寸；之后整屏发布，等同新快照（模式位重新确认）。 */
  resize(cols: number, rows: number): void {
    this.#terminal.resize(cols, rows);
    this.#publish(true);
    this.model.resolveScreenModes();
    this.model.sync();
  }

  /** 回看搜索（libghostty-vt 的 search）：坐标即视图行号（历史 0.. 之后接屏幕行）。 */
  search(query: string, caseSensitive = false): TerminalSearchOutcome {
    const found = this.#terminal.search(query, { caseSensitive });
    return {
      total: found.total,
      matches: found.matches.map(({ start, end }) => ({
        start: { row: start.y, col: start.x },
        end: { row: end.y, col: end.x },
        rectangle: false,
      })),
    };
  }

  free(): void {
    this.#terminal.free();
  }
}
