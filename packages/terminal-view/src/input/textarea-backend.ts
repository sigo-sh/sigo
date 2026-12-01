import type { CaretRect, CreateInputBackend, InputBackend } from "./backend.ts";
import { ScrollGuard } from "./scroll-guard.ts";

// 隐藏 textarea 后端：透明、不可见，但留在布局里并贴住光标格（宽高与格子一致、字号与终端一致），
// 这样系统输入法的候选框锚在光标格下沿。
//
// 组合处理参考了 xterm.js 的 CompositionHelper 与 Ovis 终端输入层（均为 MIT）的事件顺序分析，
// 代码为本仓库自写。与 xterm.js 不同：确认在 compositionend 里同步发出，不用 setTimeout 推迟。
//
// 各浏览器的事件顺序（选字回车）：
// - Chromium：keydown(229, isComposing) → compositionupdate → input(isComposing) → compositionend
// - Safari：compositionupdate → input(isComposing) → compositionend → keydown(229, isComposing=false)，
//   部分版本在 compositionend 之后再补一个 input(insertFromComposition, isComposing=false)
// 所以：keyCode 229 一律不编码；compositionend 之后补发的同一段文字吞掉，只发一次。

/** 最近一次 keydown 之后，非组合 input 事件该怎么处理。 */
type PendingKey =
  /** 没有未完成的按键：input 来自表情面板、听写等，按确认的文字发出。 */
  | "none"
  /** keydown 229：输入法不经组合直接插入（如 Safari 的谚文），同样按确认的文字发出。 */
  | "ime"
  /** 视图或宿主没处理的按键：它的默认插入不算终端输入，丢弃。 */
  | "unhandled";

export const createTextareaBackend: CreateInputBackend = ({ parent, label, sink }) => {
  const textarea = document.createElement("textarea");
  textarea.setAttribute("aria-label", label);
  textarea.setAttribute("autocomplete", "off");
  textarea.setAttribute("autocorrect", "off");
  textarea.setAttribute("autocapitalize", "off");
  textarea.setAttribute("spellcheck", "false");
  textarea.tabIndex = 0;
  Object.assign(textarea.style, {
    position: "absolute",
    left: "0px",
    top: "0px",
    width: "1px",
    height: "1px",
    margin: "0",
    padding: "0",
    border: "0",
    boxSizing: "border-box",
    outline: "none",
    resize: "none",
    overflow: "hidden",
    whiteSpace: "nowrap",
    opacity: "0",
    color: "transparent",
    background: "transparent",
    caretColor: "transparent",
    pointerEvents: "none",
  } satisfies Partial<CSSStyleDeclaration>);
  parent.append(textarea);
  const scrollGuard = new ScrollGuard(textarea);

  let composing = false;
  let canceled = false;
  /** 组合开始时 textarea 里的插入点；预编辑串从这里起。 */
  let compositionOffset = 0;
  /** 刚确认的文字。浏览器在 compositionend 之后补发的同一段 input 据此吞掉，直到下一次按键或组合。 */
  let lastCommit: string | null = null;
  let pendingKey: PendingKey = "none";

  const reset = () => {
    textarea.value = "";
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (textarea.inert) return;
    // 组合中的按键（含 Esc、退格、回车）只作用于组合；keyCode 229 是输入法占用的按键，
    // Safari 选字回车的 keydown 晚于 compositionend 到达，isComposing 已是 false，也靠 229 认出。
    if (composing || event.isComposing || event.keyCode === 229 || event.key === "Dead") {
      pendingKey = "ime";
      return;
    }
    lastCommit = null;
    if (sink.key(event)) {
      pendingKey = "none";
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    pendingKey = "unhandled";
  };

  const onKeyUp = (event: KeyboardEvent) => {
    // 视图只补已转发按下的松开；物理键可能是在开始组字之前按住的。
    sink.keyUp?.(event);
  };

  const onPaste = (event: ClipboardEvent) => {
    if (textarea.inert) return;
    event.preventDefault();
    event.stopPropagation();
    sink.paste(event.clipboardData?.getData("text/plain") ?? "");
  };

  const onCompositionStart = () => {
    composing = true;
    canceled = false;
    lastCommit = null;
    compositionOffset = textarea.selectionStart;
    scrollGuard.lock();
    sink.compositionStart();
  };

  /** 预编辑串以事件数据为准；textarea 里同样的文字时，分节选中范围取自它的选区。 */
  const updatePreedit = (text: string) => {
    const inTextarea = textarea.value.slice(compositionOffset);
    const selected =
      inTextarea === text
        ? {
            selectionStart: clamp(textarea.selectionStart - compositionOffset, text.length),
            selectionEnd: clamp(textarea.selectionEnd - compositionOffset, text.length),
          }
        : { selectionStart: text.length, selectionEnd: text.length };
    sink.compositionUpdate({ text, ...selected });
  };

  let preeditText = "";
  const onCompositionUpdate = (event: CompositionEvent) => {
    if (canceled) return;
    if (!composing) onCompositionStart();
    preeditText = event.data;
    updatePreedit(preeditText);
  };

  const finishComposition = (committed: string) => {
    if (!composing) return;
    composing = false;
    preeditText = "";
    reset();
    scrollGuard.restore();
    scrollGuard.unlock();
    pendingKey = "none";
    sink.compositionEnd();
    if (committed) {
      lastCommit = committed;
      sink.text(committed);
    }
  };
  const onCompositionEnd = (event: CompositionEvent) => {
    if (canceled) lastCommit = event.data;
    else finishComposition(event.data);
  };

  const onInput = (event: Event) => {
    const input = event instanceof InputEvent ? event : null;
    if (composing || input?.isComposing) {
      // 组合中：等 textarea 更新后再取分节选区。
      scrollGuard.restore();
      if (composing && preeditText) updatePreedit(preeditText);
      return;
    }
    const data = input?.data ?? textarea.value;
    const inputType = input?.inputType ?? "insertText";
    reset();
    if (lastCommit !== null && (data === lastCommit || inputType === "deleteCompositionText")) {
      // compositionend 之后补发的确认文字（Safari 的 insertFromComposition 等），已经发过一次。
      if (data === lastCommit) lastCommit = null;
      return;
    }
    // 丢弃取消的组字事件；如果宿主在 compositionend 后用普通 insertText 补发同一串，
    // 上面的 lastCommit 负责消重。听写等独立插入不需要先发生 keydown。
    if (canceled && inputType.includes("Composition")) return;
    const fromKey = pendingKey;
    pendingKey = "none";
    if (fromKey === "unhandled" || !inputType.startsWith("insert") || !data) return;
    sink.text(data);
  };

  textarea.addEventListener("keydown", onKeyDown);
  textarea.addEventListener("keyup", onKeyUp);
  textarea.addEventListener("paste", onPaste);
  textarea.addEventListener("compositionstart", onCompositionStart);
  textarea.addEventListener("compositionupdate", onCompositionUpdate);
  textarea.addEventListener("compositionend", onCompositionEnd);
  textarea.addEventListener("input", onInput);

  const backend: InputBackend = {
    element: textarea,
    focus() {
      textarea.focus({ preventScroll: true });
    },
    blur() {
      textarea.blur();
    },
    cancelComposition() {
      if (composing) canceled = true;
      finishComposition("");
    },
    hasFocus() {
      return textarea.ownerDocument.activeElement === textarea;
    },
    isComposing() {
      return composing;
    },
    placeCaret(rect: CaretRect) {
      textarea.style.left = `${rect.left}px`;
      textarea.style.top = `${rect.top}px`;
      textarea.style.width = `${rect.width}px`;
      textarea.style.height = `${rect.height}px`;
      textarea.style.lineHeight = `${rect.height}px`;
    },
    setFont(fontFamily: string, fontSize: number) {
      textarea.style.fontFamily = fontFamily;
      textarea.style.fontSize = `${fontSize}px`;
    },
    dispose() {
      textarea.removeEventListener("keydown", onKeyDown);
      textarea.removeEventListener("keyup", onKeyUp);
      textarea.removeEventListener("paste", onPaste);
      textarea.removeEventListener("compositionstart", onCompositionStart);
      textarea.removeEventListener("compositionupdate", onCompositionUpdate);
      textarea.removeEventListener("compositionend", onCompositionEnd);
      textarea.removeEventListener("input", onInput);
      scrollGuard.unlock();
      textarea.remove();
    },
  };
  return backend;
};

function clamp(value: number, max: number) {
  return Math.max(0, Math.min(max, value));
}
