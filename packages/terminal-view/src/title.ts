// 从写入的字节里认出 OSC 0 / OSC 2 标题。字节按块到达，序列可能被切开，所以留一段未完成的尾巴。

// oxlint-disable-next-line eslint/no-control-regex -- 匹配 ESC 与 BEL 正是本函数的目的
const TITLE = /\x1b\]([02]);([^\x07\x1b]*)(?:\x07|\x1b\\)/g;
const MAX_PENDING = 4096;

export class TitleTracker {
  readonly #decoder = new TextDecoder();
  #pending = "";

  /** 喂入一块输出，返回本块里最后一次设置的标题（没有则 undefined）。 */
  feed(data: Uint8Array | string): string | undefined {
    const text =
      this.#pending +
      (typeof data === "string" ? data : this.#decoder.decode(data, { stream: true }));
    let title: string | undefined;
    let consumed = 0;
    for (const match of text.matchAll(TITLE)) {
      title = match[2];
      consumed = match.index + match[0].length;
    }
    const open = text.lastIndexOf("\x1b]");
    this.#pending = open >= consumed ? text.slice(open, open + MAX_PENDING) : "";
    return title;
  }
}
