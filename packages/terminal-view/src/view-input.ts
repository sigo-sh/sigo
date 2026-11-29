// 输入层接线（ADR-0013、SIGO-151 / SIGO-186 / SIGO-193）：按键、松开、粘贴、输入法组合与焦点上报都经唯一
// 隐藏输入框收发；视图只说按了什么（语义化事件），字节由终端 Host 编码。
import type { Preedit, CreateInputBackend, InputBackend } from "./input/backend.ts";
import { keyEventOf } from "./input/keyboard.ts";
import type { CellMetrics } from "./pointer/paint.ts";
import type { TerminalInput } from "./view-api.ts";

export interface InputHost {
  /** 宿主先看按键：返回 false 时视图不处理这次按键，事件照常冒泡给宿主。 */
  readonly shouldHandleKey: ((event: KeyboardEvent) => boolean) | undefined;
  /** 终端是否开了 bracketed paste。 */
  bracketedPaste(): boolean;
  /** 是否停在回看历史里（组合开始前要回到底部）。 */
  scrolledBack(): boolean;
  /** 停掉滚动缓动并回到底部。 */
  returnToBottom(): void;
  /** 重新按光标格摆放输入框。 */
  placeCaret(): void;
  /** 交互图层要重推（预编辑串出现、变化、撤下）。 */
  overlayChanged(): void;
  emitInput(input: TerminalInput): void;
  /** 终端得到 / 失去焦点（DEC 1004 上报用）。 */
  emitFocus(focused: boolean): void;
  /** 输入框焦点变了（光标画实心还是空心）。 */
  focusChanged(focused: boolean): void;
}

export class ViewInput {
  readonly #host: InputHost;
  readonly #backend: InputBackend;
  /** 已发出 press 的按键（按物理键），松开时据此补 release。 */
  readonly #pressed = new Set<string>();
  /** 组合中的预编辑串；不在组合中为 null。 */
  #preedit: Preedit | null = null;
  #focused = false;
  /** 上次报出的「终端得到焦点」（输入框聚焦且窗口在前台）。 */
  #reportedFocus = false;

  constructor(
    host: InputHost,
    parent: HTMLElement,
    label: string,
    createInput: CreateInputBackend,
  ) {
    this.#host = host;
    this.#backend = createInput({
      parent,
      label,
      sink: {
        key: (event) => this.#handleKey(event),
        keyUp: (event) => this.#handleKeyUp(event),
        paste: (text) => this.paste(text),
        compositionStart: () => this.#compositionStart(),
        compositionUpdate: (preedit) => this.#compositionUpdate(preedit),
        compositionEnd: () => this.#compositionEnd(),
        text: (data) => host.emitInput({ kind: "text", data }),
      },
    });
    this.#backend.element.addEventListener("focus", this.#onFocusChange);
    this.#backend.element.addEventListener("blur", this.#onFocusChange);
    this.#backend.element.addEventListener("focus", this.#onFocusReport);
    this.#backend.element.addEventListener("blur", this.#onFocusReport);
  }

  get element(): HTMLElement {
    return this.#backend.element;
  }

  get focused(): boolean {
    return this.#focused;
  }

  get preedit(): Preedit | null {
    return this.#preedit;
  }

  /** 以用户粘贴的方式送出文本，按终端模式决定是否加 bracketed paste。 */
  paste(text: string): void {
    // 粘贴内容里夹带的结束括号会提前结束 bracketed paste，让后续文本被当成按键执行，先剔掉。
    const data = this.#host.bracketedPaste()
      ? `\x1b[200~${text.replaceAll("\x1b[201~", "")}\x1b[201~`
      : text;
    this.#host.emitInput({ kind: "paste", data });
  }

  focus(): void {
    this.#backend.focus();
  }

  blur(): void {
    this.#backend.blur();
  }

  hasFocus(): boolean {
    return this.#backend.hasFocus();
  }

  cancelComposition(): void {
    this.#backend.cancelComposition?.();
  }

  setFont(fontFamily: string, fontSize: number): void {
    this.#backend.setFont(fontFamily, fontSize);
  }

  /**
   * 输入框跟随真实光标（程序隐藏光标时也一样）；预编辑串由渲染器画在光标格（图层）。
   * 指针层准备右键菜单时它自己摆输入框，这里让路。
   */
  followCursor(
    cursor: { readonly x: number; readonly y: number },
    cell: CellMetrics,
    offset: number,
    fraction: number,
    held: boolean,
  ): void {
    if (held) return;
    const { width, height } = cell;
    this.#backend.placeCaret({
      left: cursor.x * width,
      top: (cursor.y + offset + fraction) * height,
      width,
      height,
    });
  }

  dispose(): void {
    this.#backend.element.removeEventListener("focus", this.#onFocusChange);
    this.#backend.element.removeEventListener("blur", this.#onFocusChange);
    this.#backend.element.removeEventListener("focus", this.#onFocusReport);
    this.#backend.element.removeEventListener("blur", this.#onFocusReport);
    this.#backend.dispose();
  }

  /** 按键（SIGO-186）：只说按了什么，`data` 是这次按键打出的字（供提示），字节由终端 Host 编码。 */
  #handleKey(event: KeyboardEvent): boolean {
    if (this.#host.shouldHandleKey && !this.#host.shouldHandleKey(event)) return false;
    const key = keyEventOf(event, event.repeat ? "repeat" : "press");
    if (!key) return false;
    this.#pressed.add(key.code);
    const typed = !event.ctrlKey && !event.altKey && !event.metaKey;
    const data = typed ? (key.text ?? "") : "";
    this.#host.emitInput({ kind: "key", data, key, at: event.timeStamp });
    return true;
  }

  /** 松开已发出 press 的按键：补一次 release（Host 只在程序要求报事件类型时编码出字节）。 */
  #handleKeyUp(event: KeyboardEvent) {
    if (!this.#pressed.delete(event.code || "Unidentified")) return;
    const key = keyEventOf(event, "release");
    if (key) this.#host.emitInput({ kind: "key", data: "", key, at: event.timeStamp });
  }

  #compositionStart() {
    // 在回看历史里开始组合：先回到底部，让候选框和预编辑串贴住真实光标，而不是视口里的旧位置。
    if (this.#host.scrolledBack()) this.#host.returnToBottom();
    this.#preedit = { text: "", selectionStart: 0, selectionEnd: 0 };
    this.#host.placeCaret();
  }

  #compositionUpdate(preedit: Preedit) {
    this.#preedit = preedit;
    this.#host.placeCaret();
    this.#host.overlayChanged();
  }

  #compositionEnd() {
    this.#preedit = null;
    this.#host.overlayChanged();
  }

  #onFocusChange = () => {
    const focused = this.#backend.hasFocus();
    if (focused === this.#focused) return;
    this.#focused = focused;
    // 失焦后收不到 keyup：按下的键不再补 release。
    if (!focused) this.#pressed.clear();
    this.#host.focusChanged(focused);
  };

  /** 焦点上报（SIGO-193）：输入框聚焦且窗口在前台算得到焦点；切窗口时输入框也会收到 focus / blur。 */
  #onFocusReport = () => {
    const focused = this.#backend.hasFocus() && document.hasFocus();
    if (focused === this.#reportedFocus) return;
    this.#reportedFocus = focused;
    this.#host.emitFocus(focused);
  };
}
