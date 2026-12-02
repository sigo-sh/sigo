// 输入层接线（ADR-0013、SIGO-151 / SIGO-186 / SIGO-193）：按键、松开、粘贴、输入法组合与焦点上报都经唯一
// 隐藏输入框收发；视图只说按了什么（语义化事件），字节由终端 Host 编码。
import type { Preedit, CreateInputBackend, InputBackend } from "./input/backend.ts";
import {
  isNativeOptionText,
  isStandaloneModifier,
  isTerminalTextChord,
  keyEventOf,
  shortcutMods,
  terminalKeyMods,
} from "./input/keyboard.ts";
import type { CellMetrics } from "./pointer/paint.ts";
import type {
  TerminalInput,
  TerminalKeyEvent,
  TerminalOptionKey,
  TerminalPasteBlock,
  TerminalPasteFailure,
  TerminalPasteMode,
  TerminalViewOptions,
} from "./view-api.ts";

const PASTE_END = "\x1b[201~";

function optionSide(event: KeyboardEvent): "left" | "right" | undefined {
  if (event.key !== "Alt") return;
  if (event.code === "AltLeft") return "left";
  if (event.code === "AltRight") return "right";
}

function canEditLine(event: KeyboardEvent, side: ReturnType<typeof optionSide>): boolean {
  return (
    event.cancelable &&
    !side &&
    !event.isComposing &&
    event.keyCode !== 229 &&
    !event.getModifierState("AltGraph") &&
    !isTerminalTextChord(event)
  );
}

export interface InputHost {
  /** 宿主先看按键：返回 false 时视图不处理这次按键，事件照常冒泡给宿主。 */
  readonly shouldHandleKey: ((event: KeyboardEvent) => boolean) | undefined;
  readonly allowHostKey: ((event: KeyboardEvent) => boolean) | undefined;
  readonly legacyEdit: TerminalViewOptions["legacyEdit"];
  readonly optionMode: TerminalViewOptions["optionMode"];
  readonly optionKey: TerminalViewOptions["optionKey"];
  readonly optionSideObserved: TerminalViewOptions["optionSideObserved"];
  legacyEditingAvailable(): boolean;
  /** 终端是否开了 bracketed paste。 */
  bracketedPaste(): boolean | undefined;
  reportsAllKeys(): boolean;
  /** 是否停在回看历史里（组合开始前要回到底部）。 */
  scrolledBack(): boolean;
  /** 停掉滚动缓动并回到底部。 */
  returnToBottom(): void;
  /** 重新按光标格摆放输入框。 */
  placeCaret(): void;
  /** 交互图层要重推（预编辑串出现、变化、撤下）。 */
  overlayChanged(): void;
  emitInput(input: TerminalInput): void;
  rejectPaste(reason: TerminalPasteFailure): void;
  /** 终端得到 / 失去焦点（DEC 1004 上报用）。 */
  emitFocus(focused: boolean): void;
  /** 输入框焦点变了（光标画实心还是空心）。 */
  focusChanged(focused: boolean): void;
}

function repeatOf(
  press: TerminalKeyEvent,
  current: TerminalKeyEvent | null,
  mods: number,
): TerminalKeyEvent {
  const { code, unshifted } = press;
  const text = current ? current.text : press.text;
  return {
    action: "repeat",
    code,
    mods,
    ...(text !== undefined && { text }),
    ...(unshifted !== undefined && { unshifted }),
  };
}

interface PressedKey {
  readonly key: TerminalKeyEvent;
  readonly textChord: boolean;
  readonly optionKey: TerminalOptionKey | undefined;
  readonly chordMods: number;
  latestMods: number;
}

export class ViewInput {
  readonly #host: InputHost;
  readonly #backend: InputBackend;
  /** 已发出 press 的按键（按物理键），松开时据此补 release。 */
  readonly #pressed = new Map<string, PressedKey>();
  readonly #optionPressed = new Map<"left" | "right", boolean>();
  #optionBaselineKnown = false;
  /** 组合中的预编辑串；不在组合中为 null。 */
  #preedit: Preedit | null = null;
  #focused = false;
  /** 上次报出的「终端得到焦点」（输入框聚焦且窗口在前台）。 */
  #reportedFocus = false;
  #enabled = true;
  #visible = true;

  get #active(): boolean {
    return this.#enabled && this.#visible;
  }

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
        paste: (text) => {
          this.paste(text);
        },
        compositionStart: () => this.#compositionStart(),
        compositionUpdate: (preedit) => this.#compositionUpdate(preedit),
        compositionEnd: () => this.#compositionEnd(),
        text: (data) => {
          if (this.#active) host.emitInput({ kind: "text", data });
        },
      },
    });
    this.#backend.element.addEventListener("focus", this.#onFocusChange);
    this.#backend.element.addEventListener("blur", this.#onFocusChange);
    this.#backend.element.addEventListener("focus", this.#onFocusReport);
    this.#backend.element.addEventListener("blur", this.#onFocusReport);
    parent.ownerDocument.defaultView?.addEventListener("blur", this.#onWindowBlur);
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

  get pasteBlocked(): TerminalPasteBlock | undefined {
    return this.#pasteBlock(this.pasteMode);
  }

  #pasteBlock(mode: TerminalPasteMode | undefined): TerminalPasteBlock | undefined {
    if (!this.#active) return "inactive";
    if (this.isComposing()) return "composing";
    if (mode === undefined) return "mode-sync";
  }

  get pasteMode(): TerminalPasteMode | undefined {
    const bracketed = this.#host.bracketedPaste();
    return bracketed === undefined ? undefined : bracketed ? "bracketed" : "plain";
  }

  /** 以用户粘贴的方式送出文本，按终端模式决定是否加 bracketed paste。 */
  paste(text: string): "submitted" | TerminalPasteFailure {
    const mode = this.pasteMode;
    const blocked = this.#pasteBlock(mode);
    if (blocked || mode === undefined || !text) {
      const reason = blocked ?? (mode === undefined ? "mode-sync" : "empty");
      this.#host.rejectPaste(reason);
      return reason;
    }
    let data = text;
    if (mode === "bracketed") {
      // 删除结束标记后，切口两侧还可能拼出一个。清理两轮后仍有完整标记就拒绝，避免反复扫描。
      const cleaned = text.replaceAll(PASTE_END, "").replaceAll(PASTE_END, "");
      if (cleaned.includes(PASTE_END)) {
        this.#host.rejectPaste("unsafe-paste");
        return "unsafe-paste";
      }
      data = `\x1b[200~${cleaned}${PASTE_END}`;
    }
    this.#host.emitInput({ kind: "paste", data, pasteMode: mode });
    return "submitted";
  }

  focus(): void {
    if (this.#active) this.#backend.focus();
  }

  setEnabled(enabled: boolean): void {
    if (this.#enabled === enabled) return;
    this.#enabled = enabled;
    this.#syncAvailability();
  }

  setVisible(visible: boolean): void {
    if (this.#visible === visible) return;
    this.#visible = visible;
    this.#syncAvailability();
  }

  #syncAvailability(): void {
    const active = this.#active;
    if (!active) {
      this.#releasePressed();
      this.cancelComposition();
      this.blur();
    }
    this.#backend.element.inert = !active;
    if (active) this.#backend.element.removeAttribute("aria-hidden");
    else this.#backend.element.setAttribute("aria-hidden", "true");
  }

  blur(): void {
    this.#backend.blur();
  }

  hasFocus(): boolean {
    return this.#backend.hasFocus();
  }

  isComposing(): boolean {
    return this.#backend.isComposing();
  }

  resetKeyOwnership(): void {
    this.#pressed.clear();
    this.#optionPressed.clear();
    this.#optionBaselineKnown = false;
  }

  cancelComposition(): void {
    this.#backend.cancelComposition?.();
  }

  wheelArrow(code: "ArrowUp" | "ArrowDown"): void {
    if (!this.#visible) return;
    const base = { code, mods: 0 };
    if (this.#pressed.has(code)) {
      // 物理方向键已交给程序时，滚轮只连发，松开仍由物理按键负责。
      this.#host.emitInput({ kind: "wheel", data: "", key: { ...base, action: "repeat" } });
      return;
    }
    this.#host.emitInput({ kind: "wheel", data: "", key: { ...base, action: "press" } });
    this.#host.emitInput({ kind: "wheel", data: "", key: { ...base, action: "release" } });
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
    this.#releasePressed();
    this.#backend.element.ownerDocument.defaultView?.removeEventListener(
      "blur",
      this.#onWindowBlur,
    );
    this.#backend.element.removeEventListener("focus", this.#onFocusChange);
    this.#backend.element.removeEventListener("blur", this.#onFocusChange);
    this.#backend.element.removeEventListener("focus", this.#onFocusReport);
    this.#backend.element.removeEventListener("blur", this.#onFocusReport);
    this.#backend.dispose();
  }

  /** 异步剪贴板读取后，把原按键作为一次完整的按下与松开交给 Host。 */
  tapKey(event: KeyboardEvent): void {
    if (!this.#active || !this.hasFocus() || this.isComposing()) return;
    const key = keyEventOf(event, "press", true, false);
    if (!key) return;
    this.#host.emitInput({ kind: "key", data: "", key, at: event.timeStamp });
    this.#emitRelease(key, key.mods);
  }

  /** 按键（SIGO-186）：只说按了什么，`data` 是这次按键打出的字（供提示），字节由终端 Host 编码。 */
  #handleKey(event: KeyboardEvent): boolean {
    if (!this.#active) return false;
    const side = optionSide(event);
    this.#observeOptionBaseline(event);
    if (!event.repeat && side && event.altKey) this.#optionPressed.set(side, event.isTrusted);
    const owned = this.#pressed.get(event.code);
    if (event.repeat ? !owned : this.#host.shouldHandleKey?.(event) === false) return false;
    if (!event.repeat && isStandaloneModifier(event.code) && !this.#host.reportsAllKeys())
      return false;
    const traditional = this.#host.legacyEditingAvailable();
    const optionKey = event.repeat ? owned?.optionKey : this.#resolveOptionKey(event);
    const nativeOptionText =
      (event.repeat ? owned?.textChord === true : traditional && !optionKey) &&
      isNativeOptionText(event);
    const textChord = isTerminalTextChord(event) || nativeOptionText;
    const allowHostKey = event.repeat || this.#host.allowHostKey?.(event) === true;
    const current = keyEventOf(
      event,
      event.repeat ? "repeat" : "press",
      allowHostKey,
      textChord,
      optionKey,
    );
    const key =
      event.repeat && owned
        ? repeatOf(owned.key, current, terminalKeyMods(event, textChord))
        : current;
    if (!key) return false;
    const legacyEdit =
      traditional && canEditLine(event, side)
        ? event.repeat
          ? owned?.chordMods === shortcutMods(event)
            ? owned.key.legacyEdit
            : undefined
          : this.#host.legacyEdit?.(event)
        : undefined;
    this.#emitPress(event, legacyEdit ? { ...key, legacyEdit } : key, textChord, optionKey, owned);
    return true;
  }

  #observeOptionBaseline(event: KeyboardEvent) {
    if (event.altKey || event.getModifierState("AltGraph")) return;
    // 回焦时可能还有旧视图收到的 Option。等见到聚合 Alt 已松开，才确认两侧的起点。
    this.#optionPressed.clear();
    this.#optionBaselineKnown = true;
  }

  #resolveOptionKey(event: KeyboardEvent) {
    if (
      !event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.getModifierState("AltGraph") ||
      !navigator.platform.startsWith("Mac")
    )
      return;
    const mode = this.#host.optionMode?.();
    if (
      mode === "bothAlt" ||
      (this.#optionBaselineKnown &&
        this.#optionPressed.size === 1 &&
        ((mode === "leftAlt" && this.#optionPressed.has("left")) ||
          (mode === "rightAlt" && this.#optionPressed.has("right"))))
    )
      return this.#host.optionKey?.(event);
  }

  #emitPress(
    event: KeyboardEvent,
    key: TerminalKeyEvent,
    textChord: boolean,
    optionKey: TerminalOptionKey | undefined,
    owned: PressedKey | undefined,
  ) {
    if (key.action === "repeat" && owned) owned.latestMods = key.mods;
    else if (key.code !== "Unidentified") {
      this.#pressed.set(key.code, {
        key,
        textChord,
        optionKey,
        chordMods: shortcutMods(event),
        latestMods: key.mods,
      });
    }
    const legacyEdit = key.action === "repeat" ? owned?.key.legacyEdit : key.legacyEdit;
    const typed = !legacyEdit && (textChord || (!event.ctrlKey && !event.altKey && !event.metaKey));
    const data = typed ? (key.text ?? "") : "";
    this.#host.emitInput({ kind: "key", data, key, at: event.timeStamp });
  }

  /** 松开已发出 press 的按键：补一次 release（Host 只在程序要求报事件类型时编码出字节）。 */
  #handleKeyUp(event: KeyboardEvent) {
    const side = optionSide(event);
    if (side) {
      if (this.#optionPressed.get(side) && event.isTrusted) this.#host.optionSideObserved?.(side);
      this.#optionPressed.delete(side);
    }
    this.#observeOptionBaseline(event);
    const owned = this.#pressed.get(event.code);
    if (!owned) return;
    this.#pressed.delete(event.code);
    const textChord = owned.textChord && (isTerminalTextChord(event) || isNativeOptionText(event));
    this.#emitRelease(owned.key, terminalKeyMods(event, textChord));
  }

  #releasePressed = () => {
    // 失焦后物理松开可能不会再送达；结束当前视图已经发出的已知物理键。
    for (const { key, latestMods } of this.#pressed.values()) this.#emitRelease(key, latestMods);
    this.#pressed.clear();
    this.#optionPressed.clear();
    this.#optionBaselineKnown = false;
  };

  #emitRelease({ code, unshifted, legacyEdit }: TerminalKeyEvent, mods: number): void {
    this.#host.emitInput({
      kind: "key",
      data: "",
      key: {
        action: "release",
        code,
        mods,
        ...(unshifted !== undefined && { unshifted }),
        ...(legacyEdit !== undefined && { legacyEdit }),
      },
    });
  }

  #onWindowBlur = () => {
    this.#releasePressed();
    this.cancelComposition();
  };

  #compositionStart() {
    if (!this.#active) {
      this.cancelComposition();
      return;
    }
    // 在回看历史里开始组合：先回到底部，让候选框和预编辑串贴住真实光标，而不是视口里的旧位置。
    if (this.#host.scrolledBack()) this.#host.returnToBottom();
    this.#preedit = { text: "", selectionStart: 0, selectionEnd: 0 };
    this.#host.placeCaret();
  }

  #compositionUpdate(preedit: Preedit) {
    if (!this.#active) return;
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
    if (!focused) {
      this.#releasePressed();
      this.#backend.cancelComposition?.();
    }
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
