// Spaces 何时该轮询（SIGO-195 review A9）：除 App 在前台外，停靠的 Spaces 还要真的展开；
// 手机宽窗口收起 Spaces 后不该继续每 5 秒重读布局。窄窗口仍以 Spaces 标签是否盖住终端为准。

export function spacesPollingActive({
  foreground,
  split,
  spacesOpen,
  tab,
  showHome,
}: {
  foreground: boolean;
  /** 宽窗口双栏（iPad）。 */
  split: boolean;
  /** 宽窗口下 Spaces 段是否展开。 */
  spacesOpen: boolean;
  tab: "inbox" | "spaces";
  /** 窄窗口：首页是否盖住终端。 */
  showHome: boolean;
}): boolean {
  const visible = split ? spacesOpen : tab === "spaces" && showHome;
  return foreground && visible;
}
