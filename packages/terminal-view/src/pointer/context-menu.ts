// 右键菜单：用浏览器原生菜单，不另造 DOM 菜单，也不新增第二个可聚焦元素。
// 右键按下时把唯一的隐藏输入框临时挪到鼠标下、放进选中文本并全选，浏览器据此给出可用的「复制 / 粘贴」；
// 菜单里的粘贴照常走输入框的 paste 处理。菜单关闭后的第一次按键、按下、粘贴、复制或失焦都会把输入框
// 还原到光标格并清空内容，焦点始终留在这一个输入框上（做法同 xterm.js 的 moveTextAreaUnderMouseCursor）。

export interface ContextMenuPrepOptions {
  root: HTMLElement;
  input: HTMLElement;
  restoreCaret: () => void;
}

const MENU_STYLE = ["left", "top", "width", "height", "zIndex", "pointerEvents"] as const;
type SavedStyle = Record<(typeof MENU_STYLE)[number], string>;

export class ContextMenuPrep {
  readonly #root: HTMLElement;
  readonly #input: HTMLElement;
  readonly #restoreCaret: () => void;
  #saved: SavedStyle | null = null;

  constructor({ root, input, restoreCaret }: ContextMenuPrepOptions) {
    this.#root = root;
    this.#input = input;
    this.#restoreCaret = restoreCaret;
  }

  get active(): boolean {
    return this.#saved !== null;
  }

  prepare(event: MouseEvent, selectedText: string): void {
    const input = this.#input;
    if (!(input instanceof HTMLTextAreaElement)) return;
    if (!this.#saved) {
      const style = input.style;
      this.#saved = {
        left: style.left,
        top: style.top,
        width: style.width,
        height: style.height,
        zIndex: style.zIndex,
        pointerEvents: style.pointerEvents,
      };
      this.#listen();
    }
    const rect = this.#root.getBoundingClientRect();
    // 输入框盖住鼠标所在点：之后的 contextmenu 命中它，浏览器才会给出可编辑元素的菜单。
    Object.assign(input.style, {
      left: `${event.clientX - rect.left - 10}px`,
      top: `${event.clientY - rect.top - 10}px`,
      width: "20px",
      height: "20px",
      zIndex: "1000",
      pointerEvents: "auto",
    } satisfies Partial<CSSStyleDeclaration>);
    input.value = selectedText;
    input.focus({ preventScroll: true });
    input.select();
  }

  /** 菜单已关闭（或被其他操作取代）：输入框回到光标格，内容清空，焦点不动。 */
  restore = (): void => {
    const saved = this.#saved;
    const input = this.#input;
    if (!saved || !(input instanceof HTMLTextAreaElement)) return;
    this.#saved = null;
    this.#unlisten();
    Object.assign(input.style, saved);
    input.value = "";
    this.#restoreCaret();
  };

  dispose(): void {
    this.restore();
  }

  #onDocumentMouseDown = (event: MouseEvent) => {
    // 又一次右键由 prepare 接着处理；其他按下表示菜单已关闭。
    if (event.button !== 2) this.restore();
  };

  // 粘贴、复制之后再还原：先让输入框上的处理读完当前内容。
  #restoreSoon = () => {
    queueMicrotask(this.restore);
  };

  #listen() {
    const doc = this.#root.ownerDocument;
    doc.addEventListener("mousedown", this.#onDocumentMouseDown, true);
    this.#input.addEventListener("keydown", this.restore);
    this.#input.addEventListener("blur", this.restore);
    this.#input.addEventListener("paste", this.#restoreSoon);
    this.#input.addEventListener("copy", this.#restoreSoon);
    this.#input.addEventListener("cut", this.#restoreSoon);
  }

  #unlisten() {
    const doc = this.#root.ownerDocument;
    doc.removeEventListener("mousedown", this.#onDocumentMouseDown, true);
    this.#input.removeEventListener("keydown", this.restore);
    this.#input.removeEventListener("blur", this.restore);
    this.#input.removeEventListener("paste", this.#restoreSoon);
    this.#input.removeEventListener("copy", this.#restoreSoon);
    this.#input.removeEventListener("cut", this.#restoreSoon);
  }
}
