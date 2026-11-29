// 程序经 OSC 52 写剪贴板（SIGO-193）的放行规则，React-free。Host 解析 OSC 52 后以剪贴板帧交过来（ADR-0017）；
// 这里决定写不写：只在用户正看着并聚焦这个终端（窗格输入框有焦点、窗口在前台、窗格可见）时写，后台窗格、
// 别的窗口里的程序写不进用户的剪贴板。超长内容整段不写（不截断成半截）。读取（OSC 52 `?`）从不放行：Host 不应答。

/** 单次写入的上限（字符）：与 Host 一侧 1 MiB 的字节上限同量级。 */
export const MAX_TERMINAL_CLIPBOARD_TEXT = 1_000_000;

export interface TerminalClipboardContext {
  /** 这个窗格的终端输入框有焦点。 */
  readonly paneFocused: boolean;
  /** 窗口在前台（`document.hasFocus()`）。 */
  readonly windowFocused: boolean;
  /** 窗格可见（不是后台保留的隐藏视图）。 */
  readonly visible: boolean;
}

/** 放行时返回要写的文字，否则 undefined。 */
export function terminalClipboardWrite(
  text: string,
  { paneFocused, windowFocused, visible }: TerminalClipboardContext,
): string | undefined {
  if (!paneFocused || !windowFocused || !visible) return undefined;
  if (!text || text.length > MAX_TERMINAL_CLIPBOARD_TEXT) return undefined;
  return text;
}
