import type { CaretRect, CreateInputBackend, InputBackend } from "./backend.ts";

/**
 * 隐藏 textarea 后端：透明、不可见，但留在布局里并跟随光标格，
 * 这样系统输入法的候选框锚在光标格下沿（组合处理在 SIGO-151 接入）。
 */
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

  const onKeyDown = (event: KeyboardEvent) => {
    // 组合中的按键（含 keyCode 229）属于输入法，SIGO-151 的组合层处理；这里不编码。
    if (event.isComposing || event.keyCode === 229) return;
    if (sink.key(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  };
  const onPaste = (event: ClipboardEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const text = event.clipboardData?.getData("text/plain");
    if (text) sink.paste(text);
  };
  // 非组合期间 textarea 不该攒字：按键已在 keydown 编码，残留文本只会干扰下一次组合。
  const onInput = (event: Event) => {
    if (!(event instanceof InputEvent) || !event.isComposing) textarea.value = "";
  };
  textarea.addEventListener("keydown", onKeyDown);
  textarea.addEventListener("paste", onPaste);
  textarea.addEventListener("input", onInput);

  const backend: InputBackend = {
    element: textarea,
    focus() {
      textarea.focus({ preventScroll: true });
    },
    blur() {
      textarea.blur();
    },
    hasFocus() {
      return textarea.ownerDocument.activeElement === textarea;
    },
    placeCaret(rect: CaretRect) {
      textarea.style.left = `${rect.left}px`;
      textarea.style.top = `${rect.top}px`;
      textarea.style.height = `${rect.height}px`;
    },
    dispose() {
      textarea.removeEventListener("keydown", onKeyDown);
      textarea.removeEventListener("paste", onPaste);
      textarea.removeEventListener("input", onInput);
      textarea.remove();
    },
  };
  return backend;
};
